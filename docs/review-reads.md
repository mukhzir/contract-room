# How quickly can a reviewer open a large revision?

**December 14, 2026.** Three reviewers requested full copies of a 1,000-operation review while a publisher submitted its next version. Median read latency fell from 57–65 ms to 15–28 ms in two trials per implementation. Median submission latency increased in both pairs. Keep one encoded review in memory for this read-heavy workload and monitor write latency.

The [earlier polling experiment](mixed-workload.md) mostly returned HTTP 304. A new tab needs the full response. Even a tab with a recent tag needs the updated report after a decision.

## What changed

Without reuse, every full GET reads recent events, retrieves the revision, parses its JSON and serializes the response. In each large control trial, the 160 calls to load full snapshots spent a combined 1.70–2.03 seconds in the store alone. These calls exclude serialization and the snapshot constructed inside each write transaction.

After warmup, all 160 full GETs in each optimized trial reused response bytes. Each still checked the latest committed event in SQLite. Local writes populated the cache with the response they already had to return. A second writer would cause misses. The maximum retained body is 1 MiB per server. [Cache semantics](architecture.md#how-can-a-review-be-reused-safely) explain the concurrent case.

## Measurements

[Recorded results](../bench/reads.json) from Node 24.24.0, Linux x64, AMD EPYC 9V74, nine available logical CPUs. Client times are p50 / p95 in milliseconds, using nearest rank from fetch start through body receipt. RSS is peak server process memory in MiB including warmup and the comparison worker. Trial order was baseline A, cache A, cache B, baseline B. Each trial used a separate server per size.

| Operations | Trial | Full GET | Unchanged GET | Refresh GET | PUT | Peak RSS |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1,000 | Baseline A | 65.16 / 142.74 | 5.66 / 18.14 | 20.32 / 60.61 | 159.75 / 351.72 | 279.9 |
| 1,000 | Cache A | 28.03 / 118.25 | 7.29 / 26.24 | 12.62 / 37.80 | 214.91 / 367.17 | 264.8 |
| 1,000 | Cache B | 15.19 / 53.84 | 5.76 / 14.79 | 5.20 / 26.42 | 160.83 / 308.81 | 286.0 |
| 1,000 | Baseline B | 56.61 / 148.03 | 3.67 / 16.06 | 15.20 / 39.24 | 144.10 / 287.93 | 282.6 |
| 10 | Baseline A | 13.79 / 40.99 | 5.23 / 17.30 | 5.14 / 18.38 | 21.29 / 63.53 | 68.4 |
| 10 | Cache A | 8.32 / 29.96 | 3.33 / 9.64 | 3.44 / 18.13 | 13.10 / 43.26 | 68.9 |
| 10 | Cache B | 13.83 / 44.21 | 4.18 / 19.12 | 7.58 / 23.91 | 22.59 / 78.19 | 66.3 |
| 10 | Baseline B | 15.96 / 50.93 | 5.80 / 14.97 | 6.66 / 17.10 | 28.00 / 66.39 | 69.4 |

All 1,920 measured requests returned the expected status. There were 1,280 full or refreshed GETs, 320 unchanged GETs and 320 PUTs. No mismatched bodies or tags were observed. Full response sizes ranged from 5,412 to 8,091 bytes for the small control and from 423,108 to 425,787 bytes for the large workload.

Large server-side GET medians, measured from request handling through the response finish event, fell from 16.89–21.51 ms to 0.49–1.07 ms. Client timings also include scheduling and transport. Host load varied considerably. The results give no consistent advantage for memory use or unchanged polls. The experiment cannot isolate the cause of slower writes or establish production capacity. [Lock contention](https://github.com/mukhzir/contract-room/issues/14) needs its own controlled experiment.

## Reproduce

Run `npm run bench:reads` in a checkout with Node 24. To compare with the original implementation, use Bash and a Git checkout containing the baseline commit. The following commands copy the same driver into a disposable baseline tree and leave four JSON reports in a new temporary directory.

```bash
set -eo pipefail
out=$(mktemp -d)
echo "$out"
mkdir "$out/base"
git archive 5557e3b765729abdcaa10cb351d5b646c25d62d5 | tar -x -C "$out/base"
cp bench/reads.js "$out/base/bench/"
node "$out/base/bench/reads.js" > "$out/uncached-a.json"
node bench/reads.js > "$out/cached-a.json"
node bench/reads.js > "$out/cached-b.json"
node "$out/base/bench/reads.js" > "$out/uncached-b.json"
```

The [driver](../bench/reads.js) uses random role credentials, a disposable SQLite file and a loopback server in a separate process. It performs five warmup rounds and 40 measured rounds per size. Each round checks an unchanged tag, starts a PUT, launches three unconditional GETs after a nominal 2 ms delay, waits for all four requests and then refreshes with the previous tag. A fast commit can precede the racing GETs. The recorded previousTagReads count shows how often they observed the previous review.

Each proposal increments the version and alternates the last response field between integer and boolean. The driver verifies the tag sequence, event, decision, revision, SHA-256 digest and finding for every new snapshot. Each overlapping GET must match the entire previous or new response byte for byte according to its tag. Each refresh must match the just-committed PUT. An unexpected result stops the run. [Deterministic HTTP tests](../tests/http.test.js) separately exercise competing decisions and cross-connection invalidation without depending on timing percentiles.
