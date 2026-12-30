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
3. Completed the [public coverage audit](docs/openapi-audit.md). The initial sample had 88 blocked operations.
4. Completed [explicit JSON 201 comparisons](docs/architecture.md#why-compare-responses-separately) with status-specific checks and an updated audit.
5. Completed [required string query checks](docs/architecture.md#how-does-the-engine-prove-a-query-break) with encoded requests and independent replay across 729 contract pairs. The public sample still has 66 operations with unsupported declarations.
6. Completed the [full review benchmark](docs/review-reads.md) and bounded response reuse. An independent SQLite writer can invalidate a cached decision without changing the revision number.
7. Completed [bounded SQLite lock acquisition](docs/sqlite-locks.md) with a second writer, conditional updates and explicit recovery after contention.
8. Completed [draft recovery](https://github.com/mukhzir/contract-room/issues/16) with explicit reuse and event checks after a lost response.
9. Completed [strict UTF-8 file decoding](https://github.com/mukhzir/contract-room/issues/18) across both CLIs, initial room seed and browser file picker.
10. Completed [bodyless HTTP 204 comparison](https://github.com/mukhzir/contract-room/issues/20) with a DELETE example, independent replay and persisted review checks.
11. Completed the [Kubernetes version replay](docs/openapi-audit.md#replay-the-kubernetes-version-operation) for description-only errors and required string defaults.
12. Completed the [security inventory](docs/openapi-audit.md#which-operations-use-a-security-scheme) and standalone audit. Four of ten definitions are unreferenced. All comparison gates remain in place.
13. Completed [unused header key support](docs/api.md#unused-api-keys) and a [real upgrade and rollback](docs/openapi-audit.md#compare-two-kubernetes-releases). The complete Kubernetes version file passes. Explicit security rules stay blocked.
14. Measure how often alternate media types share a schema with JSON. Start with Kubernetes discovery and keep unsupported representations outside the approval path.

## Later release decisions

- Add per-person authentication and role audit only with a real identity provider and a multi-user deployment target.
- Benchmark the single-host limit before a PostgreSQL migration. Require the two-writer race suite to pass against both stores during migration.
- Introduce versioned external interfaces and machine-readable rule metadata before promising stable third-party integrations.
