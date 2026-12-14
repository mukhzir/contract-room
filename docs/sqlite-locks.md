# Can reviewers read while another process holds the write lock?

**December 14, 2026.** In the 2.3-second lock test, median review latency dropped from 2,013 ms to 10 ms. The service returned a retryable 503 for every approval during that long hold. All ten approvals during 400 ms holds succeeded. The trade-off was higher median approval latency for short holds and for the uncontended control.

## Why the old server stalled

One HTTP process served all the requests. An external SQLite writer held a transaction open. The server's synchronous call to acquire a writer lock could wait up to two seconds inside SQLite. Until that call returned, the HTTP event loop could not serve even a cached review or a health probe.

The store still allows a two-second SQLite busy timeout during startup, before accepting traffic. Once initialized, it disables SQLite's built-in wait. A failed `BEGIN IMMEDIATE` with the [SQLite busy result code](https://www.sqlite.org/rescode.html#busy) can now yield to the event loop. Up to ten retries use delays of 10, 20, 40, 80 and six times 100 ms. The nominal delay budget is 750 ms. Timer scheduling, comparison, disk I/O and response delivery add time.

Only one writer per store can wait. Extra writes can receive 503 immediately. A prepared proposal stays in memory during backoff, avoiding a second comparison. Other processes have independent limits. There is no cross-process fairness guarantee. SQLite still serializes commits and slow synchronous disk operations can still delay reads.

After acquiring the lock, the transaction checks the original tag again and either commits synchronously or rolls back. No timer runs inside the transaction. A competing decision makes the waiting request stale. A failed write or commit is never replayed by this loop. See the [recovery protocol](api.md#sqlite-contention) and [transaction design](architecture.md#consistency-boundary).

## Measurements

Two runs per implementation, five rounds each. The values below are medians in milliseconds over ten samples per row. Each client timer runs from fetch start through body receipt. A long hold intentionally exercises failure and recovery.

| Nominal lock hold | Implementation | Approval | Review GET | Health GET | Approval status |
| ---: | --- | ---: | ---: | ---: | ---: |
| 0 ms | Baseline | 11.9 | 11.1 | 10.7 | 200 |
| 0 ms | Async wait | 33.3 | 10.6 | 14.1 | 200 |
| 400 ms | Baseline | 447.2 | 405.1 | 398.4 | 200 |
| 400 ms | Async wait | 479.2 | 8.0 | 8.2 | 200 |
| 2,300 ms | Baseline | 2,064.3 | 2,013.4 | 2,013.4 | 503 |
| 2,300 ms | Async wait | 783.4 | 10.3 | 9.8 | 503 |

In the short-hold case, all ten new reads returned the last committed submission while the approval was pending. All ten baseline reads observed the later approval. This change in ordering is expected. The driver matched each body to its tag. Every 503 preserved the original submission. One explicit retry after release produced exactly one decision. The longest observed review GET during a long hold fell from 2,394.9 to 47.6 ms.

[Raw samples](../bench/locks.json) include actual release times, signal delays and observed ordering. The four completed trials ran in baseline, modified, modified, baseline order on a shared Linux x64 host with Node 24.24.0 and an AMD EPYC 9V74. One additional baseline run aborted because its start signal arrived too late to schedule the probes. It produced no usable report and was repeated. The small samples and variable host load limit conclusions about overhead. The [earlier full-read workload](review-reads.md) had no external writer, so this experiment cannot explain its submission timings.

## Reproduce

Run `npm run bench:locks` from the checkout. The [driver](../bench/locks.js) starts a separate loopback HTTP process, generates temporary credentials and uses a disposable WAL database. Each round submits a new compatible revision for each lock duration. The driver receives a signal immediately before the server calls the decision method. It schedules a review and health request 50 ms after that signal's timestamp and releases its independent lock at the target time. It rejects a late signal, inconsistent review, unexpected status or failed recovery.

For paired runs use Bash with the baseline commit available locally. The driver is identical for both versions.

```bash
set -eo pipefail
out=$(mktemp -d)
echo "$out"
mkdir "$out/base"
git archive b39578d926d53a982d8de0e0e745f61c6c4ba1a4 | tar -x -C "$out/base"
cp bench/locks.js "$out/base/bench/"
node "$out/base/bench/locks.js" > "$out/control-a.json"
node bench/locks.js > "$out/fixed-a.json"
node bench/locks.js > "$out/fixed-b.json"
node "$out/base/bench/locks.js" > "$out/control-b.json"
```

CI uses [deterministic HTTP tests](../tests/http.test.js) with a real second writer and a controlled timer. They prove progress during the wait, reject stale submissions and decisions after another writer commits, and exercise exhausted retries without a latency threshold.
