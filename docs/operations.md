# Run and recover a review room

## Local persistence

Use Node.js 24.14+ in the 24.x release line. Run from the project root.

```sh
node tools/init-env.js
node --env-file=.env src/main.js
```

The initializer generates two independent random keys and refuses to overwrite an existing file. Keep the file private. Sign into [the local room](http://127.0.0.1:4173) with one value from that file. Use a separate window for the second role. The browser keeps the key in memory and discards it on refresh. Only the publisher can submit revisions. Only the reviewer can decide. Both can read all stored contracts.

For a container, prepare the same file, then run `docker compose up --build --wait`. The service publishes on host loopback and writes to a named volume. Run `docker compose logs room` for structured request events. Use `docker compose down` to stop while retaining data. Avoid the volume-removal option on a room you care about.

| Setting | Behavior |
| --- | --- |
| PUBLISHER_KEY, REVIEWER_KEY | Distinct URL-safe secrets of 32–128 characters. Prefer generated random keys |
| PUBLISHER_KEY_FILE, REVIEWER_KEY_FILE | Optional mounted secret paths, taking precedence over inline values |
| HOST, PORT | Default 127.0.0.1 and 4173. Docker listens inside the container on all interfaces, forwarded only to local host |
| DATABASE | Defaults to data/room.sqlite or /data/room.sqlite in Docker |
| SEED_DIR | Directory with baseline.json, proposal.json and consumers.json at first start. Defaults to examples |

Keep HOST, PORT and DATABASE at their image defaults inside Compose. To use a different seed in Docker, bind a directory containing the three validated JSON files read-only at /app/examples on first start. Existing databases retain their baseline. A new baseline requires a fresh database and retention of the previous one. Do not store secrets in either specification. Use synthetic examples when sharing a review.

### If a seed fails to load

Check each of `baseline.json`, `proposal.json` and `consumers.json` for valid UTF-8 JSON and the 1 MiB file limit. Two distinct malformed byte sequences can otherwise decode to the same field name. A failed first seed rolls back initialization. Correct the file and restart against the same database. A room that is already initialized keeps its stored documents. This update cannot recover bytes previously replaced during import.

## Operating boundaries

This release targets a private single-host service. Keep public network access disabled. A shared installation needs a TLS reverse proxy with request throttling, an access policy, and local disk with restricted permissions. Role keys do not identify individual people. Use organizational identity before extending access beyond a trusted team. Never publish the persistent API as a static site.

Monitor /healthz, authenticated /api/metrics, disk usage and structured log status codes. Metrics reset at process restart. A surge of 412s signals stale clients. For repeated 503s check the comparisonUnavailable counter. An increase means a busy or interrupted comparison. Check overlapping publishers, worker startup and CPU or memory pressure. An increase in `databaseBusy` indicates SQLite contention or another request already waiting for the writer lock. Check for long transactions, maintenance jobs, excessive write concurrency and disk latency. Keep a single serving process when practical. After a 503 follow the [recovery protocol](api.md#sqlite-contention). Startup can still wait up to two seconds per busy SQLite call before serving traffic. The [load test](mixed-workload.md) measures memory and response time for one active publisher. The service does not log raw contracts, bearer values or notes. Do not add request-body logging in a reverse proxy.

## Offline recovery drill

**Use the restore command for every rollback.** Starting the server directly on a copied database reuses the old identity. A tab with the same event number could then submit a decision without seeing the restored state. Normal restarts keep the identity.

1. Record the head event number, revision digest, decision, an earlier report and the running commit. Block traffic, stop all writers and close the service. Keep the former working directory for rollback. Take a restricted copy of the entire offline data directory, including any matching WAL sidecars. Never copy files independently from a live room.
2. Choose a trusted snapshot and an unused destination under a private parent. The example assumes a backup in `backup` and a new directory named `recovered`. Run the command from a checkout that supports the snapshot's schema version.

```sh
node src/restore.js backup/room.sqlite recovered
```

The command opens only a staging copy. It replays any adjacent WAL, checks schema version 1, SQLite integrity, foreign keys, revision digests and submission history, then rotates the room UUID and checkpoints the changes. On success it publishes `recovered/room.sqlite` and prints the revision count and last event number. These checks cannot detect an omitted WAL or authenticate a backup. Compare the output with your saved records. Never start the service on a failed or interrupted restore. A missing database would initialize an empty installation from the seed.

3. Confirm the file exists. With traffic still blocked, set `DATABASE` to the recovered file and start the service. For PowerShell, use `$env:DATABASE = (Resolve-Path recovered/room.sqlite).Path` followed by `node --env-file=.env src/main.js`. In Compose, mount the recovered directory at `/data` with write access for the container user. Verify health, the current digest, decision and earlier report. Reopen client sessions. A pre-restore tag must produce a full read on GET and 412 on a conditional write. Run `node --test tests/restore.test.js` to exercise this on disposable data.
4. Resume traffic only after verification. For rollback, stop the recovered service, save its directory separately, and run the same command on the former offline copy into another new destination. Verify again. Reconcile any intervening decisions manually before reopening writes. Restoration cannot merge diverging histories.

## Rotation and delivery

1. For key rotation replace both keys atomically and restart the service. Reopen sessions using the new credentials. Restoring a snapshot changes review tags independently of these credentials.
2. The verify job builds and restarts a disposable Compose service. Only a version tag matching v* triggers image publication to GitHub Container Registry after verification. Review the tagged source, select a new version and pin the resulting image by digest. The publish job rebuilds the image, so verify the released digest before rollout.
3. With GitHub Actions as the Pages source, verified pushes to main publish the offline inspector. Pull requests and tag pushes cannot publish Pages. To republish the current build manually, dispatch **Verify and deliver** on main with **publish_demo** enabled. The Pages artifact contains only the generated site/index.html and its embedded synthetic examples. Keep private data outside the repository. Verify the live URL by loading the query example and checking for `GET /orders?team+id=example`. Then load the compatible example and verify a clear report. Roll back through a reviewed revert on main.

No external database, cloud account, hosted AI model or production credential is required for the example.
