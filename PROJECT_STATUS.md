# Engineering record

## 0.2 in progress · Complete Kubernetes version document · December 30, 2026

[Issue 27](https://github.com/mukhzir/contract-room/issues/27) adds [unused header API key support](docs/api.md#unused-api-keys). The original Kubernetes version file now compiles with its definition intact. The [ten-file replay](docs/openapi-audit.md) improved from zero to one complete document. Isolated operation support stayed at 1 of 88. All ten source hashes matched.

The [release replay](docs/openapi-audit.md#compare-two-kubernetes-releases) passed from v1.32.0 to v1.33.0 and identified four lost string constraints in reverse. The CLI and mobile offline inspector agreed. An upgrade from e2c0668 preserved a stored unknown report and review tag. A new compatible revision could be approved. Activating its key blocked approval. A separate SQLite run kept all four revisions of the pinned example after reopening.

Node 24.24.0 passed 99 tests with 98.61% line and 95.85% branch coverage across instrumented source. Lint, the benchmark, both offline builds and Chromium 158 passed. Browser exports matched all ten CLI reports without external requests. OpenAI Codex implemented, tested and documented this change.

Next, measure which of the 39 operations with alternate media types reuse the JSON schema. The Kubernetes discovery route offers four representations. A shared reference alone cannot establish their wire compatibility.

## 0.2 in progress · Security diagnostics · December 28, 2026

[Issue 25](https://github.com/mukhzir/contract-room/issues/25) adds a read-only security inventory to the CLI and a [standalone browser audit](README.md#which-routes-inherit-a-sign-in-requirement). The [ten-file replay](docs/openapi-audit.md#security-results-on-the-pinned-sample) found four unreferenced definitions, 21 local rules, 37 overrides and 30 operations without a declaration. Every previous counter and the Kubernetes version replay stayed unchanged. One of 88 operations compiles in isolation. All ten complete documents remain blocked.

Node 24.24.0 passed 92 tests, including 64 combinations of document and operation rules. Coverage across instrumented source was 98.59% of lines and 95.74% of branches. Lint, both offline builds and Chromium 158 passed. A separate local browser run imported all ten pinned files, revealed the paths and exported summaries matching the CLI counts without external requests. OpenAI Codex implemented, tested and documented this change.

Next, evaluate unreferenced local scheme definitions separately from applied requirements. Any comparison change needs full-document and approval tests, including an operation that adds a security requirement.

## 0.2 in progress · Kubernetes version operation · December 26, 2026

[Issue 23](https://github.com/mukhzir/contract-room/issues/23) adds explicit error outcomes and typed string defaults on required response properties. The [replay](docs/openapi-audit.md#replay-the-kubernetes-version-operation) verifies the original pinned version file and tests two synthetic changes. A missing `gitVersion` fails a client assertion. A new 401 produces a separate status finding without field evidence. The isolated operation now compiles (1 of 88). All ten complete documents still have unsupported features.

Node 24.24.0 passed 83 tests locally with 98.45% line and 95.09% branch coverage across instrumented source. The independent interpreter checked 37,636 ordered pairs. Lint, the offline build, Chromium 158, all ten file hashes and the version replay passed. Existing reports stay immutable. OpenAI Codex implemented, tested and documented this change.

Chromium at 390 px reproduced a 74 px clip on the second version finding and lost keyboard focus at the end of the list. The browser suite now checks selection visibility and keyboard navigation in both directions. The repeated measurement showed zero clipped pixels.

Next, distinguish unused security scheme definitions from active requirements in the audit. The version document has a scheme definition and no explicit security requirement. The compiler still blocks the whole document.

## 0.2 in progress · HTTP 204 · December 26, 2026

[Issue 20](https://github.com/mukhzir/contract-room/issues/20) adds a [DELETE comparison](README.md#what-if-a-successful-delete-stops-returning-json) to the CLI, review room and offline inspector. New statuses block approval. A shared 204 needs no body comparison. The [public sample](docs/openapi-audit.md#effect-of-supporting-http-204) has 60 operations with unsupported statuses, down from 64. All 88 still have blockers.

Node 24.24.0 passed 78 tests locally with 98.42% line and 94.95% branch coverage across instrumented source. The independent interpreter checked 9,409 ordered response sets. Lint, the offline build, Chromium 158 and replay of all ten pinned files passed. A local upgrade from 378d96e preserved the original unknown verdict and review tag. A new revision with the same 204 response received a breaking verdict. No database migration is required. OpenAI Codex implemented, tested and documented this change.

Next, test the Kubernetes version operation against a description-only 401 and required string fields with defaults. Document-level security declarations remain outside this comparison.

## 0.2 in progress · Strict file decoding · December 14, 2026

[Issue 18](https://github.com/mukhzir/contract-room/issues/18) reproduced a false clear verdict by replacing the first byte of each trackingId name with 0xfe in one copy of the baseline and 0xff in another. The CLI now exits 2 with no report. The shared file reader uses the audit's bounded read and fatal UTF-8 decoder. A rejected file import leaves the editor unchanged. Invalid first seeds roll back, and corrected inputs can initialize the same database. Existing stored documents are unchanged.

Node 24.24.0 passed 74 tests locally with 98.23% line and 94.68% branch coverage in src. Lint, the offline build, Chromium 149 and replay of the ten pinned files passed. OpenAI Codex reproduced the defect, wrote the fix and tests and updated these records.

Next, [support explicit no-content responses](https://github.com/mukhzir/contract-room/issues/20). The sample has nine 204 declarations. Seven have only a description, while two also declare headers. Other blockers remain.

## 0.2 in progress · Draft recovery · December 14, 2026

[Issue 16](https://github.com/mukhzir/contract-room/issues/16) adds tab-local draft recovery, explicit reuse and a [check against recent activity](docs/architecture.md#recovering-a-draft). Busy write rejections carry an explicit marker. No database migration or new runtime dependency is required. Shared roles and the 30-event window limit what can be inferred after a lost response. Recovery belongs to the private service and local demo.

Node 24.24.0 passed 71 tests with 97.65% line and 93.50% branch coverage for src. Lint and the offline build passed. Local Chromium 149 exercised independent roles, keyboard recovery, responsive widths, a rejected write, an interrupted read, a lost PUT response and an intermediary 503 after a committed POST. Activity showed one decision. OpenAI Codex implemented and tested these changes, captured the recovery screenshot and wrote the documentation.

Next, [fix inconsistent decoding](https://github.com/mukhzir/contract-room/issues/18). Two differently malformed inputs produced a clear CLI result while the audit rejected them.

## 0.2 in progress · SQLite write contention · December 14, 2026

[Issue 14](https://github.com/mukhzir/contract-room/issues/14) replaces synchronous lock waits during requests with up to ten asynchronous retries of BEGIN IMMEDIATE. One local caller may wait. Other writes can receive 503 with Retry-After. Once acquired, the transaction still checks the original review tag. A competing decision invalidates the stale write. The internal decision method now returns a promise. There is no schema change or static inspector update.

On Node 24.24.0, Linux x64, 65 local tests passed with 97.65% line and 93.50% branch coverage across instrumented source. The offline build passed. [Four completed trials](docs/sqlite-locks.md) measured 60 approval attempts across the baseline and updated server. Long holds preserved the prior review until retry. Median short-hold approval time rose from 447 to 479 ms. Synchronous disk work and startup lock waits remain. OpenAI Codex implemented and tested the change and prepared the measurements and documentation.

Next, [retain browser drafts when refreshing a stale or uncertain save](https://github.com/mukhzir/contract-room/issues/16). Closing and reopening the editor currently resets the draft.

## 0.2 in progress · Concurrent review reads · December 14, 2026

[Issue 12](https://github.com/mukhzir/contract-room/issues/12) adds [single-response reuse](docs/architecture.md#how-can-a-review-be-reused-safely) and authenticated cache metrics. A second connection can approve a revision during an in-flight comparison. The approval invalidates the previous bytes, the stale submission returns 412 and subsequent reads preserve the winning decision. No database migration or static inspector change is required.

All 59 local tests passed on Node 24.24.0, Linux x64. Coverage across instrumented source files was 97.50% of lines and 92.72% of branches. Lint and the offline build passed. [Four benchmark trials](docs/review-reads.md) verified 1,920 requests across two sizes. Large full GET medians fell in both pairs while PUT medians rose. The 1 MiB limit applies to retained response bytes only. OpenAI Codex implemented and tested the change and prepared the measurements and documentation.

Next, [isolate SQLite lock waits](https://github.com/mukhzir/contract-room/issues/14) using a separate writer and an uncontended control. The existing benchmark does not establish why PUT times varied.

## 0.2 in progress · String query parameters · December 14, 2026

[Issue 10](https://github.com/mukhzir/contract-room/issues/10) adds [query comparison](docs/api.md#query-parameters) to the core, CLI, review room and offline inspector. The [order search](README.md#what-if-a-filter-becomes-mandatory) demonstrates a new requirement against an inherited parameter. An uncertain removal blocks approval. The SQLite schema stays at version 1 and existing reports remain immutable.

Local Linux x64 with Node 24.24.0. All 54 tests passed. Coverage across instrumented source files measured 97.43% of lines and 92.55% of branches. Independent replay checked 729 ordered query contract pairs. The HTTP test exercised malformed submissions, disputed approvals and recovery. The offline build succeeded. The browser and container checks run in CI. OpenAI Codex implemented and tested this change and wrote the documentation. No personal implementation is attributed to the maintainer.

The [public audit](docs/openapi-audit.md#effect-of-supporting-string-queries) still finds 0 of 88 isolated operations supported. A corrected empty list explains the entire drop from 67 to 66 parameter blockers. There is no measured gain in full public operation coverage.

### Query performance

Run `node bench/run.js --query`. The [raw samples](bench/query.json) include 10 warmups followed by 50 measured comparisons at each size. Each route inherits a required team ID and an optional region. The final GET overrides the region to make it mandatory. Each timed call parses two in-memory documents, compiles both and compares them. The benchmark verifies the encoded request after stopping the timer.

| Operations | Median ms | p95 ms |
| ---: | ---: | ---: |
| 10 | 1.17 | 7.45 |
| 100 | 13.42 | 34.17 |
| 1,000 | 54.59 | 205.72 |

The wide spread on this shared host limits comparisons. These measurements exclude HTTP, disk, authentication and scheduling a worker. Next, [measure full review reads under concurrent submissions](https://github.com/mukhzir/contract-room/issues/12). The earlier workload mostly returned 304 to polling clients.

## 0.2 in progress · HTTP 201 responses · December 14, 2026

[Issue 8](https://github.com/mukhzir/contract-room/issues/8) adds a response schema per status, status-specific field checks and a [receipt example](README.md#can-the-same-json-break-a-client). The default check still targets 200. Existing reports remain immutable. A local upgrade check reopened a database created by 2bd1231, preserved the original tag and decision, then approved a second revision without rewriting the first.

Local Linux x64 with Node 24.24.0. Lint and 45 tests passed. Coverage measured 97.43% lines and 92.23% branches in the instrumented source files. The independent model checked 2,304 ordered response-set pairs. The [audit replay](docs/openapi-audit.md) reduced unsupported status counts from 70 to 64 of 88 operations. None compiled in full. Browser sessions and Docker persistence are checked in CI. OpenAI Codex implemented the changes, tests and local verification.

Next, [compare required string query parameters](https://github.com/mukhzir/contract-room/issues/10). Parameters remain a blocker in 67 sampled operations.

## 0.2 in progress · OpenAPI coverage · December 14, 2026

[Issue 6](https://github.com/mukhzir/contract-room/issues/6) added an offline audit with per-operation diagnostics. The [sample and reproduction steps](docs/openapi-audit.md) cover ten versioned public documents from three providers. All ten failed compilation. None of the 88 operations compiled in isolation. Multiple response statuses or a response other than 200 affected 70 operations. Parameters affected 67. The audit leaves the production compiler and approval policy unchanged.

Node 24.24.0 on Linux x64. All 38 tests passed, including 11 audit tests. Local coverage reported 97.38% of lines and 91.98% of branches across instrumented source files. The offline build succeeded. Files read from Git and a separate download of the ten pinned URLs produced byte-identical JSON reports. OpenAI Codex implemented the audit, tests, measurements and documentation. No deployment or database change was required.

## 0.2 in progress · Concurrent reviews · December 14, 2026

[Issue 1](https://github.com/mukhzir/contract-room/issues/1) measured authenticated polling during 1,000-operation proposals. The [comparison worker and benchmark](docs/mixed-workload.md) kept conditional GET p95 below 1.21 ms in both worker trials, with higher peak memory and PUT p95. A deterministic race verifies that a decision made during comparison survives and a stale proposal cannot append an event. Busy or failed comparisons return 503. No schema migration or change to the static demo is required.

Local Linux x64, Node 24.24.0. Lint and 27 tests passed. The coverage run reported 96.38% lines and 89.54% branches for instrumented source files. The mixed benchmark completed 1,200 measured requests with zero failures. Browser and Compose verification run separately in GitHub Actions. OpenAI Codex implemented this increment and ran the local measurements.

## 0.2 in progress · Offline recovery

Reproduced [issue 3](https://github.com/mukhzir/contract-room/issues/3) by submitting a decision with the original tag against a plain file copy. The copy accepted it. The [recovery command](docs/operations.md#offline-recovery-drill) now changes the identity in a new destination. The HTTP regression test restores event 3, rejects stale writes by both roles with 412, compares the full history with the snapshot, then approves with a refreshed tag at event 4. Separate fixtures cover committed WAL frames, repeated recovery and invalid backups. Normal restarts preserve the new tag.

## 0.1 release candidate · December 14, 2026

Contract Room is a working single-room service with a CLI and a standalone browser inspector. A publisher submits an OpenAPI proposal. A reviewer can inspect counterexamples and approve only a clear, current revision. The shared baseline and consumer list are fixed at initialization.

### Verification

- [Deployment run 4](https://github.com/mukhzir/contract-room/actions/runs/49219136618) published the [client-side inspector](https://mukhzir.github.io/contract-room/) from merged commit 10dfb30. A live Edge check reproduced three findings, confirmed the missing arrival-time assertion, switched to zero findings for the compatible example and reset the sample. The authenticated API is self-hosted.
- Node.js 24.14.1 on Windows. 18 tests passed. The independent finite-domain check compares 1,600 schema pairs. The SQLite race uses two worker threads with independent database connections, then reopens the file and checks the event count.
- Node's coverage report for the five reported modules (CLI, input, comparison, HTTP and store) showed 95.68% line and 92.13% branch coverage. It excluded the server entry point, browser scripts, test code and tooling. Run `npm run coverage` to see the included files.
- Chrome 158 through Playwright. Tested the local demo, five widths from 320 through 1,360 px, two isolated roles, stale rejection with draft retention, history, approval and the offline build. Screenshots came from that run.
- Compose configuration validated locally. The local Docker engine was unavailable. [GitHub Actions run 1](https://github.com/mukhzir/contract-room/actions/runs/49218341674) passed the browser and container persistence checks. Pages and versioned image publishing were skipped in that PR run. Consult [deployments](https://github.com/mukhzir/contract-room/deployments) for subsequent status.

### Performance

The synthetic benchmark times parsing, compiling and comparing two in-memory JSON strings with one changed type on the last route. Each case uses 10 warmups, 50 recorded iterations and nearest-rank percentiles. Hardware was an AMD Ryzen 7 8840U. Raw values and input hashes are in [the sample record](bench/local.json).

| GET operations | Median ms | p95 ms |
| ---: | ---: | ---: |
| 10 | 0.658 | 1.474 |
| 100 | 2.823 | 5.692 |
| 1,000 | 29.248 | 39.437 |

The current path recomputes the baseline for each proposal. These numbers exclude I/O, scheduling under load, authentication and storage. A workload with many differences or deeply nested schemas will have different costs.

### Engineering review

**Ready for a local demonstration and private evaluation.** Strongest evidence is that the implementation tests the generated examples independently and forces competing writers to serialize. Two clients can share an operation while only one has an assertion that fails. The screen now distinguishes those facts.

**Before wider deployment** measure full-document reads, SQLite lock waits and contention across processes. The 0.2 comparison limit applies to one process. The first deployment is single-host. There is no tenant isolation, individual audit identity, automatic pruning or multi-region recovery. The comparator excludes many production OpenAPI features. When extending it, prove a witness is valid under one schema and invalid under the other before enabling approval.

### Continuity

Use the [roadmap](ROADMAP.md), [PR history](https://github.com/mukhzir/contract-room/pulls?q=is%3Apr) and [open issues](https://github.com/mukhzir/contract-room/issues) to select the next change. Update this record after material behavior, verification or deployment changes. The initial implementation, tests, documentation and automation were produced with OpenAI Codex. Personal implementation work should be attributed only when supported by the change history.
