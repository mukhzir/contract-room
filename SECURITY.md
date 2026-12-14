# Security policy

Use synthetic contracts in public reports. For a sensitive defect, use GitHub private vulnerability reporting when enabled or contact the maintainer privately to arrange a reporting channel. Never paste credentials or confidential API documents into a public issue.

This is a private, single-host tool. Use separate generated role keys, restrict the database and its backups to the service account, and terminate TLS before any shared network. Revoke compromised keys by replacing them and restarting the service. The local demo permits both roles on loopback. Do not forward that port. See [operational boundaries](docs/operations.md).

The checker reads local schema components only. It never executes an uploaded specification or calls the described API. The offline inspector uses embedded code, keeps data in page memory and makes no outbound API calls. Keep input size, schema depth, expansion and report limits in place when extending the comparator.
