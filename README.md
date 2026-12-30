# Contract Room

**[Try the live comparison](https://mukhzir.github.io/contract-room/)** · Choose **Compare contracts → Load compatible example → Compare** to see the same checks pass. Your documents stay in the browser. Run the private server below for shared reviews.

[![Verify and deliver](https://github.com/mukhzir/contract-room/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/mukhzir/contract-room/actions/workflows/verify.yml)

**Which client breaks if a tracking ID changes from a string to an integer?** Contract Room compares two JSON API contracts, generates an example that exposes the difference and tests it against declared client requirements.

In the Parcel API sample, two clients use `GET /tracking`. The support desk expects a string ID. The iOS tracker expects an arrival time. Change the ID type and make the arrival time optional. The review shows a different failed check for each change.

![Review of the tracking ID type change with the generated response and failed Support desk assertion](docs/review-1360.png)

[Mobile screenshot](docs/review-390.png) · [HTTP contract](docs/api.md) · [Architecture](docs/architecture.md) · [Operations](docs/operations.md) · [Evidence](PROJECT_STATUS.md)

## Try the review

Install Node.js 24.14 or newer in the 24.x line. The server and CLI have zero third-party runtime dependencies. Node may display a warning for its built-in SQLite module.

```sh
git clone https://github.com/mukhzir/contract-room.git
cd contract-room
npm run demo
```

Open [127.0.0.1:4173](http://127.0.0.1:4173). Demo mode uses a temporary database and combines both roles on loopback. Stop it with Ctrl+C to discard the session.

1. Click **/delivery/eta**. The example contains a delivery city and no ETA. Read the failed iOS assertion.
2. Select **Request**. The existing shipment request omits the newly required region.
3. Request changes and add a note. Open **Activity** to inspect the original revision.
4. Choose **New revision → Load compatible example → Submit revision**. Review the documents and approve. The original decision remains on revision 1.
5. To try [draft recovery](docs/draft-recovery.png), open the submitted revision in two tabs before deciding. Start a change request in one tab and submit a different revision in the other. Confirm the stale note and choose **Load latest and keep draft**. Compare the revisions in **Activity**, then copy, discard or reuse the note. Reuse opens an editor and requires a new confirmation.

Drafts live in the current tab. Reloading the page or signing out clears them. If a reply is lost, [check the recorded event](docs/architecture.md#recovering-a-draft) before sending another request.

For a comparison without a server, run `npm run offline` and open `Contract-Room.html`. Paste both contracts and a client list or use `[]`. The offline version uses the same engine, runs in memory and has no shared approval history.

## Use in a build

Save each input as UTF-8 JSON up to 1 MiB. Invalid bytes stop comparison with exit 2. Check the exit code before using the output as a build gate.

```sh
node src/cli.js examples/baseline.json examples/compatible.json examples/consumers.json
node src/cli.js examples/baseline.json examples/proposal.json examples/consumers.json
```

The first command exits 0. The second intentionally exits 1 and prints three findings. Exit 2 blocks unsupported or invalid inputs. Client checks are optional. A missing declaration never suppresses a contract break.

### Can the same JSON break a client?

```sh
node src/cli.js examples/receipt.json examples/receipt-created.json
node src/cli.js examples/receipt-created.json examples/receipt.json
```

The first comparison exits 1. The new API can return HTTP 201 with the same receipt ID, but the original contract promised HTTP 200 only. Reversing the comparison exits 0 because the remaining response was already allowed. In the offline inspector, select **Compare contracts → Load HTTP 201 example → Compare**.

### What if a successful DELETE stops returning JSON?

A sign-out client reads `{"deleted":true}` after `DELETE /session`. The proposed API returns HTTP 204. Calling `response.json()` would fail because the response has no body. Try **Compare contracts → Load HTTP 204 example → Compare** in the offline inspector.

```sh
node src/cli.js examples/delete.json examples/delete-204.json
node src/cli.js examples/delete-204.json examples/delete.json
```

Both commands exit 1. The first flags a new 204 and shows no body. The second flags a new 200 and supplies the JSON. If the baseline already allows both responses, keeping either one is safe within the comparison model.

### What if a filter becomes mandatory?

An order search requires a team ID. Clients can choose whether to send a region. The proposal requires both, so an old request such as `GET /orders?team+id=example` would fail even though the response schema is unchanged.

```sh
node src/cli.js examples/orders.json examples/orders-regional.json
node src/cli.js examples/orders-regional.json examples/orders.json
```

The first command exits 1 and names the missing `region`. The reverse comparison exits 0. In the [live inspector](https://mukhzir.github.io/contract-room/), choose **Compare contracts → Load query example → Compare**. Remove the region declaration from both scopes in the proposal and compare again. The result is now unverified because the server might reject an old client that still sends the filter.

## Check whether your API fits

Run `node src/audit.js --details examples/baseline.json` or supply your own local OpenAPI 3.0 JSON files. The audit lists unsupported features together and shows which operations they affect. It reads files offline and leaves review decisions untouched.

The complete Kubernetes **`GET /version/`** document now passes the compiler unchanged. It defines a header API key without applying it. The nine other files in the [ten-document sample](docs/openapi-audit.md) still contain unsupported features. One of 88 operations passes in isolation.

In a [two-release replay](docs/openapi-audit.md#compare-two-kubernetes-releases), upgrading this endpoint from Kubernetes v1.32.0 to v1.33.0 passed. Reversing the comparison exposed four optional fields that lost their string constraints. The monitor's required `gitVersion` check still passed.

### Which routes inherit a sign-in requirement?

Run `npm run audit:page` and open `Contract-Room-Audit.html` in a browser. Switch **Default requirement** to **Sign-in optional**. The reminders route follows the change. Health and calendar keep their own rules. Select a route to see why.

Choose **Open JSON** to inspect an OpenAPI 3.0 file locally. Imported paths start hidden. **Save summary JSON** omits paths, scheme names and scope values, even after you reveal paths. The audit describes the file and cannot grant approval. The [CLI example and measured counts](docs/openapi-audit.md#which-operations-use-a-security-scheme) explain how 10 definitions translate to requirements on 58 of 88 operations.

### Does a new error status break a field check?

Try **Compare contracts → Load version example → Compare** in the offline inspector. The synthetic Build API changes two things. Its 200 response can omit `gitVersion`, which fails the build monitor’s check. The new 401 needs separate handling. Select **Next finding** to see why the checker reports the status without inventing an error body.

```sh
node src/cli.js examples/version.json examples/version-changed.json examples/version-clients.json
```

The command exits 1 with two findings and one failed field check.

Both files define an unused `BuildKey`. In the proposal editor, add `"security": [{"BuildKey": []}],` just before `"responses"` and compare again. The result changes to **Unverified contract**. Any explicit security rule blocks approval, including an empty override.

## How it works

```mermaid
flowchart TD
  A["CLI or offline inspector"] --> C["Directional schema comparison"]
  B["Publisher and reviewer"] --> H["Node HTTP service"]
  H --> C
  C --> W["Example requests, responses and client checks"]
  W --> A
  W --> D["Revision and decision transaction"]
  H --> D
  D --> S[("SQLite WAL")]
```

An existing client must still be able to send its old requests. It must also be able to read responses allowed by the new contract. The engine reverses the direction of comparison for responses. A decision requires a matching version inside the database transaction, so a late reviewer cannot approve a different revision.

The supported scope is intentionally narrow. Use OpenAPI 3.0 JSON documents with literal paths, [simple string query parameters](docs/api.md#query-parameters), required JSON request bodies where present and one or more explicit responses (JSON 200 or 201, or bodyless 204). Explicit 400–599 errors may also appear with only a description. The engine handles nested objects, arrays, required fields, primitive types, open or closed objects and local schema references. Unsupported comparison features block approval. This is a compatibility checker for that subset, not an OpenAPI conformance validator. See [limits and examples](docs/api.md).

## Verify and operate

```sh
npm run lint
npm test
npm run coverage
npm run bench
npm run bench -- --query
npm run bench:mixed
npm run bench:reads
npm run bench:locks
```

During [two synthetic HTTP trials](docs/mixed-workload.md), conditional reads at the 95th percentile took 1.06–1.20 ms with a comparison worker and 35.16–55.79 ms with inline comparison. The worker answered polls before commit, so they returned 304. Peak memory and proposal latency rose. The server admits one comparison at a time and rechecks the review tag before saving.

In a [separate full-read benchmark](docs/review-reads.md), three reviewers fetched a 1,000-operation review during each submission. Reusing one encoded response reduced median full GET time from 57–65 ms to 15–28 ms across two trials per implementation. Median PUT times rose in both pairs. Each read still checks the latest SQLite event.

When a second process held the SQLite write lock for 2.3 seconds, [median review latency](docs/sqlite-locks.md) fell from 2,013 ms to 10 ms across ten samples per implementation. Approvals during that hold returned a retryable 503. All approvals during 400 ms holds succeeded, with a higher median wait.

On a Ryzen 7 8840U under Windows with Node 24.14.1, the 1,000-operation case had a median of **29.25 ms** and p95 of **39.44 ms** over 50 measured runs. This includes parsing both strings and finding a single change at the end. It excludes network and database time. [Raw samples](bench/local.json) · [Workload generator](bench/run.js)

The [query benchmark](bench/query.json) gives every operation two inherited keys and makes one key mandatory on the last route. On Linux x64 with Node 24.24.0, the 1,000-operation median was **54.59 ms** and p95 was **205.72 ms** across 50 comparisons. Machines and workloads differ across these runs. The timings include strict parsing, compilation and comparison.

For persistent operation, generate separate role keys with `node tools/init-env.js` and run `node --env-file=.env src/main.js` or `docker compose up --build`. Protect the keys and keep the server private. Read the [deployment guide](docs/operations.md) before using real contracts.

[Browser verification](CONTRIBUTING.md) · [Roadmap](ROADMAP.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)

OpenAI Codex assisted with implementation, tests and documentation. The sample clients and payloads are synthetic.
