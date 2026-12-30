# Changelog

## Unreleased

- Compare complete documents with [unused inline header API keys](docs/api.md#unused-api-keys). Explicit requirements and scheme references still block approval. The [Kubernetes replay](docs/openapi-audit.md#compare-two-kubernetes-releases) checks a real upgrade and rollback alongside synthetic changes.

- Show defined, inherited and overridden security requirements in the [offline audit](docs/openapi-audit.md#which-operations-use-a-security-scheme). The new [browser example](README.md#which-routes-inherit-a-sign-in-requirement) supports local JSON and path-free exports. Comparison and approval behavior are unchanged.

- Keep the selected finding visible when paging on small screens and retain keyboard focus at both ends of the list.

- Compare description-only 400–599 errors and accept string defaults on required string response properties. Try the [version example](README.md#does-a-new-error-status-break-a-field-check). The [replay](docs/openapi-audit.md#replay-the-kubernetes-version-operation) verifies an isolated Kubernetes operation and distinguishes unsupported error bodies from unsupported codes.

- Compare explicit, description-only HTTP 204 responses. Try the [DELETE example](README.md#what-if-a-successful-delete-stops-returning-json). The [public audit](docs/openapi-audit.md#effect-of-supporting-http-204) now distinguishes unsupported 204 headers from unsupported statuses.

- Reject malformed UTF-8 before comparing contracts, seeding a database or replacing a draft from a file. Both CLIs and room initialization now use the same bounded file reader.

- Keep review notes and proposals in the tab while loading the latest review. Check uncertain saves against activity, block duplicate retries after a match and require fresh approval for a different revision. A service rejection on a busy write now includes `writeRejected: true` in the 503 body.

- Keep review reads and health probes responsive during [SQLite write contention](docs/sqlite-locks.md). Add bounded lock retries, a databaseBusy counter and retry guidance. Store callers must now await decisions.
- Reuse one authenticated review response of up to 1 MiB after checking the current SQLite event. Add cache metrics and [full-read measurements](docs/review-reads.md) with overlapping submissions.
- Detect newly required string query parameters and show an encoded old request in the CLI, shared review and offline inspector. [Try the order search](README.md#what-if-a-filter-becomes-mandatory). A removed declaration still blocks approval.
- Count only unsupported parameter lists in the operation audit. The [sample replay](docs/openapi-audit.md#effect-of-supporting-string-queries) corrects one empty list.

- Compare explicit JSON 200 and 201 responses separately. Display the response status with each example and scope client checks to one status. Try the [receipt example](README.md#can-the-same-json-break-a-client).
- Update the [offline audit](docs/openapi-audit.md#effect-of-supporting-http-201) to inspect both bodies and rename two status diagnostics.

- Audit local OpenAPI documents for multiple unsupported features at once. [Reproduce the public sample](docs/openapi-audit.md) using pinned files and SHA-256 checks.

- Run proposal parsing and comparison in a bounded worker. Keep reads and decisions available, reject excess submissions with 503 and recheck the review tag at commit. Add a [mixed HTTP benchmark](docs/mixed-workload.md).

- Restore an offline SQLite snapshot into a fresh directory with new review tags. Keep the backup, review history and revision digests intact.

## 0.1.0 release candidate · 2026-12-14

- Compare supported OpenAPI 3.0 JSON contracts through a CLI, offline inspector and private HTTP service.
- Generate request and response examples with operation-level attribution and failed client checks.
- Preserve an immutable SQLite review trail and reject stale writes.
- Add a browser demonstration, measured comparison workload and CI verification of container persistence.
