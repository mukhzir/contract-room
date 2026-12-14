# Roadmap

## 0.1 · Review a contract safely

- [x] Validate a bounded JSON subset and produce executable examples.
- [x] Separate route-level exposure from a demonstrated failed client check.
- [x] Serialize competing decisions, preserve history and reject stale edits.
- [x] Exercise a real CLI, authenticated browser sessions and a container restart.
- [x] Offer a separate offline build that performs local comparisons.

## 0.2 · Operate with competing users

1. [Measure and bound contention](https://github.com/mukhzir/contract-room/issues/1). Retain the guarantee that a stale proposal cannot commit while a worker computes.
2. Rehearse restore from an older snapshot and invalidate all pre-restore validators. Add a test demonstrating rejection even if the old event sequence is reused.
3. Exercise a representative collection of public specifications. Rank unsupported features by frequency. Extend one feature at a time with negative cases, independent validation and example replay.

## Later release decisions

- Add per-person authentication and role audit only with a real identity provider and a multi-user deployment target.
- Benchmark the single-host limit before a PostgreSQL migration. Require the two-writer race suite to pass against both stores during migration.
- Introduce versioned external interfaces and machine-readable rule metadata before promising stable third-party integrations.
