# Can reviewers still poll during a comparison?

**Decision, December 14, 2026.** Use one persistent worker per active room. A reviewer can read the last committed state or request changes during a large comparison. The cost in these trials was about 33–36 MiB of additional peak process memory and slightly higher proposal latency. There is no queue. Two submissions against the same version cannot both win, so a second comparison would often be wasted.

## Reproduce

Run `npm run bench:mixed` from the checkout with Node 24. The [driver](../bench/mixed.js) starts four separate loopback servers in order, each with temporary role keys, a fresh SQLite file and request logging disabled. The inline control invokes the same parser and comparison function on the server thread. Both paths check the version before comparison and again under the write lock. The only change between trials is where the comparison runs.

Each round sends one authenticated PUT with 1,000 operations and one changed response type at the last route. Four clients issue conditional GETs using the pre-write tag at nominal offsets of 2, 5, 8 and 11 ms. Up to five requests overlap. The next round waits for all five responses and uses the committed tag. Client timers run outside the server process. Each trial warms up for 10 rounds, then measures 60 rounds. The driver checks every status, conditional read tag behavior, revision number and finding. Any unexpected status or transport failure aborts the run.

## Results

Linux x64, AMD EPYC 9V74, nine available logical CPUs reported by Node 24.24.0. [Machine-readable results](../bench/mixed.json) include status counts and elapsed time. Request percentiles use nearest rank from fetch start through body receipt. The event loop histogram uses 1 ms resolution. Peak RSS includes warmup and all server threads.

| Trial | GET p50 / p95 ms | PUT p50 / p95 ms | Loop p99 ms | Peak RSS MiB | GET 304 / 240 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Inline 1 | 24.35 / 35.16 | 23.28 / 39.87 | 31.00 | 140.8 | 19 |
| Worker 1 | 0.61 / 1.06 | 25.85 / 46.90 | 7.01 | 173.7 | 240 |
| Worker 2 | 0.61 / 1.20 | 25.76 / 41.86 | 7.61 | 174.1 | 240 |
| Inline 2 | 29.21 / 55.79 | 25.10 / 39.50 | 38.27 | 137.6 | 0 |

All 960 measured reads and 240 writes succeeded. The workload deliberately measures polling during a write. With the worker, all polls arrived before commit and correctly returned 304. Most inline polls waited until after commit and transferred a full 200 response. That difference contributes to the latency gap. A tab may need its next poll to see the new version. These figures do not predict full-document read latency, maximum throughput, cold starts or production performance.

## What if a decision arrives first?

In [the HTTP race test](../tests/http.test.js), a gate pauses the comparison worker. A competing publisher receives 503, a conditional read returns 304 and the reviewer requests changes. Releasing the gate makes the original proposal fail with 412 because its tag predates the decision. The next submission with the new tag creates revision 2. The test controls ordering explicitly, so timing noise cannot make a stale write appear safe.
