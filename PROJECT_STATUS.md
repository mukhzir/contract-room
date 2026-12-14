# Engineering record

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

**Before wider deployment** measure event-loop delay under competing reads and comparisons and add admission control. The first deployment is single-host. There is no tenant isolation, individual audit identity, automatic pruning or multi-region recovery. The comparator excludes many production OpenAPI features. When extending it, prove a witness is valid under one schema and invalid under the other before enabling approval.

### Continuity

Use the [roadmap](ROADMAP.md), [PR history](https://github.com/mukhzir/contract-room/pulls?q=is%3Apr) and [open issues](https://github.com/mukhzir/contract-room/issues) to select the next change. Update this record after material behavior, verification or deployment changes. The initial implementation, tests, documentation and automation were produced with OpenAI Codex. Personal implementation work should be attributed only when supported by the change history.
