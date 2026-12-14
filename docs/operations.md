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

## Operating boundaries

This release targets a private single-host service. Keep public network access disabled. A shared installation needs a TLS reverse proxy with request throttling, an access policy, and local disk with restricted permissions. Role keys do not identify individual people. Use organizational identity before extending access beyond a trusted team. Never publish the persistent API as a static site.

Monitor /healthz, authenticated /api/metrics, disk usage and structured log status codes. Metrics reset at process restart. A surge of 412s signals stale clients. For repeated 503s check competing SQLite writers and disk health. The service does not log raw contracts, bearer values or notes. Do not add request-body logging in a reverse proxy.

## Recovery and delivery

1. Stop writers and close the service before copying the entire data directory, including any WAL sidecars, into a restricted backup. Keep a record of the image digest or Git commit.
2. Restore to a separate directory. Start the matching service version against that copy. Check health, latest revision, decision, digest and a historical report before switching traffic. Invalidate open client sessions after any restore. Reusing an older database can also reuse old tags.
3. For rotation replace both keys atomically and restart the service. Reopen sessions using the new credentials. The schema is initialized with user_version 1. Unknown database versions fail closed.
4. The verify job builds and restarts a disposable Compose service. Only a version tag matching v* triggers image publication to GitHub Container Registry after verification. Review the tagged source, select a new version and pin the resulting image by digest. The publish job rebuilds the image, so verify the released digest before rollout.
5. To deploy the static example choose GitHub Actions as the Pages source and dispatch **Verify and deliver** on main with **publish_demo** enabled. Only the generated site/index.html is uploaded. Verify the live URL by switching from the breaking sample to the compatible one. Roll back through a reviewed revert and dispatch again.

No external database, cloud account, hosted AI model or production credential is required for the example.
