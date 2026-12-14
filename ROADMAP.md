# Roadmap

## 0.1 · Review a contract safely

- [x] Validate a bounded JSON subset and produce executable examples.
- [x] Separate route-level exposure from a demonstrated failed client check.
- [x] Serialize competing decisions, preserve history and reject stale edits.
- [x] Exercise a real CLI, authenticated browser sessions and a container restart.
- [x] Offer a separate offline build that performs local comparisons.

## 0.2 · Operate with competing users

1. Completed [mixed-load measurements and admission control](docs/mixed-workload.md). The decision race rejects a stale proposal after worker completion.
2. Completed [offline recovery](docs/operations.md#offline-recovery-drill). A restored room has a fresh identity even when the event sequence is reused.
3. Completed the [public coverage audit](docs/openapi-audit.md). All 88 sampled operations still have at least one blocker.
4. [Compare explicit JSON 201 responses](https://github.com/mukhzir/contract-room/issues/8). Exercise the status and body together with an independent interpreter, example replay and negative cases. Repeat the audit after each extension.

## Later release decisions

- Add per-person authentication and role audit only with a real identity provider and a multi-user deployment target.
- Benchmark the single-host limit before a PostgreSQL migration. Require the two-writer race suite to pass against both stores during migration.
- Introduce versioned external interfaces and machine-readable rule metadata before promising stable third-party integrations.
