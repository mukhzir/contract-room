# Which contracts can enter a review?

The offline audit checks whether Contract Room can compile a document and counts features that prevent comparison. Use it to plan an integration before uploading a contract or setting up a review room. The audit has no database connection and cannot grant approval.

## Check a local file

Run from the repository root with Node 24.14+ in the 24.x line.

```sh
node src/audit.js examples/baseline.json examples/proposal.json
node src/audit.js --details examples/baseline.json
```

Both sample documents compile even though comparing them reveals breaking changes. Use [the comparison CLI](../README.md#use-in-a-build) to test compatibility. To try a blocked document, add a response range to one operation in a local copy.

```sh
sample=$(mktemp)
node --input-type=module -e '
  import doc from "./examples/baseline.json" with {type:"json"};
  doc.paths["/tracking"].get.responses["4XX"] = {description:"Client error"};
  console.log(JSON.stringify(doc));
' > "$sample"
node src/audit.js --details "$sample"
```

Expect exit 1 and the pointer `/paths/~1tracking/get` with both `unsupportedResponseStatus` and `response.errorStatus`. The other two operations still compile in isolation.

| Exit | Meaning |
| --- | --- |
| 0 | All full documents compiled |
| 1 | Audit completed and at least one full document failed compilation |
| 2 | Input, read or audit error. No partial report |

Supply 1–32 regular UTF-8 JSON files up to 1 MiB each. The parser rejects duplicate keys and nesting deeper than 60. The audit requires an OpenAPI 3.0.x envelope, title, version and 1–1,000 explicit operations. A malformed envelope stops the batch. A malformed schema inside an operation can instead appear as a compiler rejection. This is a subset check, so it cannot establish OpenAPI conformance.

Results follow argument order. Each file includes the SHA-256 of its original bytes. The default output omits file paths, API routes, examples and field names. Use `--details` locally to include escaped JSON pointers for blocked operations in `locations` and for all inspected operations in `securityLocations`. Keep detailed output private if route names are sensitive. References cannot trigger network requests or reads of other files.

## How to interpret the counts

- **compiledDocuments** counts unchanged inputs accepted by the [production compiler](../src/core/input.js). Only this result determines whether the document fits the supported subset.
- **supportedInIsolation** counts operations that compile alone with their path-level fields, API version, info and component schemas. Other operations and document-wide features such as security declarations are omitted for this diagnostic. A positive count does not authorize importing a partial contract.
- **documentFeatures** counts each observed feature once per file. **operationBlockers** counts each category once per rejected operation. Categories overlap. A single GET with three documented error bodies and an unsupported query parameter counts once each toward error content and parameters. **responseStatuses** includes declared codes across all explicit operations.
- The denominator includes GET, PUT, POST, DELETE, PATCH, HEAD, OPTIONS and TRACE entries under paths. Empty path items and vendor extension entries contribute no operations. The diagnostic walker follows named local schema references through properties and arrays in JSON request bodies and JSON 200 and 201 responses. It checks the fields of 204 and explicit error declarations without walking their content. It skips unused definitions, examples, other response bodies and alternatives inside unsupported compositions. It stops after 5,000 visits per operation or depth 16. A compiler rejection without a recognized feature receives `otherCompilerRejection`.
- The inventory identifies overlapping obstacles. It cannot predict how many operations will compile after adding one feature. The comparison CLI, service and browser never use the diagnostic projections to make decisions.

## Which operations use a security scheme?

Run the [three-route example](../examples/security.json) with the CLI.

```sh
node src/audit.js --details examples/security.json
```

Expect exit 1. The compiler blocks explicit security requirements during comparison. The separate audit can still explain each operation, even when it compiles in isolation.

| Operation | Source | Effective rule |
| --- | --- | --- |
| DELETE /reminders | Inherited | Requires the document’s session scheme |
| GET /health | Override | An empty list clears the default |
| GET /calendar | Override | An empty object offers anonymous access alongside the session alternative |

The audit observes declarations in this file. It cannot establish what a running service enforces. See the OpenAPI 3.0 [component definitions](https://spec.openapis.org/oas/v3.0.4.html#components-object), [operation overrides](https://spec.openapis.org/oas/v3.0.4.html#operation-object) and [security requirements](https://spec.openapis.org/oas/v3.0.4.html#security-requirement-object).

### Read the security counts

Each file and the batch summary include a `security` object. Each count refers to a different unit. A missing category has count zero.

| Group | Unit | Interpretation |
| --- | --- | --- |
| `schemes` | Named entries per file | `defined` counts all entries. `unreferenced` counts entries never named in a root or operation requirement. `selected` counts distinct entries in interpretable requirements used by at least one operation, including optional alternatives. An overridden root can reference a scheme that no operation selects. |
| `root` | Documents | Classifies the top-level declaration once, including when every operation overrides it. |
| `sources` | Operations | `inherited` uses the root. `override` replaces it. `local` declares a rule with no root. `absent` has neither. |
| `effective` | Operations | `required` has only named alternatives. `optional` mixes named and anonymous alternatives. `anonymous` has only empty objects. `empty` means an explicit empty list. `absent` leaves the rule unspecified. `unknown` flags a problem. The root uses the same categories. |
| `problems` | Declarations | Each issue counts once where it is declared. A missing name at the root counts once even if a thousand operations inherit it. A malformed definitions map is counted once per file. |

The auditor checks scheme names, basic scheme shapes, requirement objects and scope arrays. OAuth and OpenID Connect accept string scope lists. HTTP and API key schemes require empty lists. An invalid choice makes the entire declaration unknown even if another choice is anonymous. Scheme entries with invalid shapes or unresolved references also contribute to `schemes.invalid` or `schemes.unresolved`. The audit never follows scheme references, checks endpoint availability or validates OAuth flows. It counts only explicit operations under `paths`.

### Security results on the pinned sample

| Provider | Definitions | Unreferenced | Local operations | Overrides | No declaration |
| --- | ---: | ---: | ---: | ---: | ---: |
| Kubernetes | 4 | 4 | 0 | 0 | 29 |
| PayPal | 3 | 0 | 21 | 0 | 1 |
| Twilio | 3 | 0 | 0 | 37 | 0 |
| Total | 10 | 4 | 21 | 37 | 30 |

All 37 Twilio operations explicitly repeat the root requirement. They count as overrides because the presence of the operation field determines the source. Across the sample, 58 operations require a named scheme, 30 have no declaration and none inherit a root.

## Public sample · Replayed December 30, 2026

**1 of 10 complete documents and 1 of 88 isolated operations compiled.** Compared with the [previous report](https://github.com/mukhzir/contract-room/blob/e2c06682deec510c7d3238df18f7cb480beec9d7/bench/openapi-results.json), only the Kubernetes version file switched to supported and the complete-document count rose from zero to one. All hashes and other counts stayed the same.

All ten files still have `security` in `documentFeatures`. That records the presence of a definition or root rule. In the version file, `BearerToken` is an [unused header key](api.md#unused-api-keys). The other three Kubernetes documents also have unused definitions, but other features block them. For example, `GET /api/` declares several response media types and uses schema extensions.

| Source | Files | Operations | Unsupported statuses | Unsupported parameters | Extensions | Declares 201 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [Kubernetes](https://github.com/kubernetes/kubernetes/tree/b63bb470f728d1215ebf2aa9c11c91ca3cdcd210/api/openapi-spec/v3) | 4 | 29 | 4 | 25 | 28 | 8 |
| [PayPal](https://github.com/paypal/paypal-rest-api-specifications/tree/1d6f9b9ef2c04cac3e06762addbcb02c5cf93a01/openapi) | 3 | 22 | 22 | 16 | 5 | 3 |
| [Twilio](https://github.com/twilio/twilio-oai/tree/67eef840d6932e4cb5f6f43db59cda2bbfcd82bf/spec/json) | 3 | 37 | 0 | 25 | 33 | 7 |
| Total | 10 | 88 | 26 | 66 | 66 | 18 |

We chose first-party JSON files with stable Git revisions and published licenses, small enough to process without splitting or conversion. The sample covers discovery, version information, autoscaling, events, product catalogs, webhooks, transaction reporting, accounts, lookups and monitoring. We excluded YAML, Swagger 2, OpenAPI 3.1, oversized files and training examples. The sample is deliberately small. Repeated conventions within each provider influence the totals. These rates apply only to these files.

The [manifest](../bench/openapi-sources.json) records revisions, paths, hashes and license metadata. Repository licenses are [Kubernetes Apache 2.0](https://github.com/kubernetes/kubernetes/blob/b63bb470f728d1215ebf2aa9c11c91ca3cdcd210/LICENSE), [PayPal Apache 2.0](https://github.com/paypal/paypal-rest-api-specifications/blob/1d6f9b9ef2c04cac3e06762addbcb02c5cf93a01/LICENSE) and [Twilio MIT](https://github.com/twilio/twilio-oai/blob/67eef840d6932e4cb5f6f43db59cda2bbfcd82bf/LICENSE). The three Twilio files also declare Apache 2.0 under info.license. Only measurements and source metadata are checked in.

## Reproduce the measurements

The optional download step needs Bash, curl and network access. It saves public files in a new temporary directory. Alternatively, copy the original files there from the pinned Git revisions using their base filenames.

```bash
set -eo pipefail
corpus=$(mktemp -d)
node bench/corpus.js --urls | while IFS= read -r url; do
  curl -fsSL --max-time 20 "$url" -o "$corpus/${url##*/}" || exit 1
done
node bench/corpus.js "$corpus"
```

The last command runs entirely offline. Exit 0 means all hashes and the full [saved report](../bench/openapi-results.json) match, including unsupported results. A mismatch exits 2. CI verifies the report against its manifest and synthetic cases without downloading public documents.

## Replay the Kubernetes version operation

After downloading the sample, run the [version replay](../bench/version.js) in the same shell.

```sh
node bench/version.js "$corpus"
```

The command verifies the SHA-256 of the pinned [Kubernetes version document](https://github.com/kubernetes/kubernetes/blob/b63bb470f728d1215ebf2aa9c11c91ca3cdcd210/api/openapi-spec/v3/version_openapi.json) and compares the complete document with itself. It expects a clear verdict. Adding a requirement for the existing key at the root or on the GET operation must return `unknown` with the corresponding pointer. All edits use separate in-memory copies. The replay writes no room data and makes no network requests.

Two further synthetic edits exercise the response rules. Start from a copy without the 401 and compare it with the original. The new status must trigger a break with no field failure. Then remove `gitVersion` from both the required list and the 200 schema’s properties. The generated JSON must omit the field and fail the reader’s string check. Both reverse comparisons must pass. The replay exits 2 on a changed input hash or unexpected outcome.

### Compare two Kubernetes releases

This separate experiment uses the complete version documents from [v1.32.0](https://github.com/kubernetes/kubernetes/blob/70d3cc986aa8221cd1dfb1121852688902d3bf53/api/openapi-spec/v3/version_openapi.json) and [v1.33.0](https://github.com/kubernetes/kubernetes/blob/60a317eadfcb839692a68eab88b2096f4d708f4f/api/openapi-spec/v3/version_openapi.json). The latter is byte-identical to the version file in the ten-document sample. To run just this experiment and the version checks, use a fresh directory.

```bash
pair=$(mktemp -d)
base=https://raw.githubusercontent.com/kubernetes/kubernetes
file=api/openapi-spec/v3/version_openapi.json
curl -fsSL --max-time 20 "$base/70d3cc986aa8221cd1dfb1121852688902d3bf53/$file" -o "$pair/older.json"
curl -fsSL --max-time 20 "$base/60a317eadfcb839692a68eab88b2096f4d708f4f/$file" -o "$pair/version_openapi.json"
node bench/version.js "$pair" "$pair/older.json"
```

The replay checks both hashes before comparing the releases. To inspect the actual rollback examples, run `node src/cli.js "$pair/version_openapi.json" "$pair/older.json" examples/version-clients.json` in the same shell. Expect exit 1.

| Direction for GET /version/ | Verdict | Evidence |
| --- | --- | --- |
| v1.32.0 → v1.33.0 | Clear | The older response schema permits additional properties. The newer schema constrains four of them to strings when present. |
| v1.33.0 → v1.32.0 | Breaking | The older schema permits any value for `emulationMajor`, `emulationMinor`, `minCompatibilityMajor` and `minCompatibilityMinor`. |

Each rollback example assigns `null` to one of those four fields. Omitting the optional field would satisfy both versions. Every example still contains a string `gitVersion`. The finding concerns values allowed by the schema. The replay neither queries a cluster nor shows that a real server returned those values.

### What changed in the audit?

Compared with the [204 report](https://github.com/mukhzir/contract-room/blob/0bad7be000631e4b1022b22dfd6e8d51dd217e7a/bench/openapi-results.json), the same ten files produce these changes.

| Operation count | Before | After | Reason |
| --- | ---: | ---: | --- |
| `unsupportedResponseStatus` | 60 | 26 | Twenty-five Kubernetes and nine Twilio operations clear the code check. Other declarations can still block comparison. |
| `response.errorStatus` | 43 | 0 | The sample uses individual error codes. Ranges remain unsupported. |
| `response.errorContent` | 0 | 14 | Five PayPal and nine Twilio operations document error bodies. |
| `response.headers` | 2 | 8 | Eight Twilio operations declare error headers. Two already had headers on 204. |
| `schema.default` | 32 | 24 | Eight Kubernetes operations clear this check with typed defaults on required response strings. |
| `supportedInIsolation` | 0 | 1 | Only the version operation clears every operation check. |

Twenty-nine Kubernetes operations declare 401 with only a description. Four still have an unsupported success status. The new diagnostics separate status recognition from body and header support. All remaining counts and file hashes are unchanged.

## Effect of supporting HTTP 201

The [original audit](https://github.com/mukhzir/contract-room/blob/2bd12314a8b5898d72b3186cc6e5683555a64ea2/bench/openapi-results.json) counted 70 operations with a response beyond HTTP 200. After adding HTTP 201, 64 still had unsupported status codes, ranges or a default response. The six operations that cleared this particular hurdle all have other blockers. Examining 201 bodies also reveals additional schema constraints. For example, the count of operations with schema formats rose from 42 to 46.

The diagnostic names changed from `non200Responses` and `missing200` to `unsupportedResponseStatus` and `missingSupportedStatus`. Status frequencies still include all explicit responses.

## Effect of supporting string queries

The [previous report](https://github.com/mukhzir/contract-room/blob/f5f5eefd2b8dac70e21bbfbb30a7214b69c3f4ba/bench/openapi-results.json) marked every parameter list as a blocker. Running the same ten files with the [query rules](api.md#query-parameters) changes that count from 67 to 66. The only difference is an empty list on Twilio Lookups `POST /v2/batch/query`. That route still declares security, extensions and unsupported body constraints.

Every nonempty parameter set in the sample still has at least one unsupported declaration. These include path parameters, parameter references, constrained strings and non-string query values. The audit counts a mixed list once even if it also contains a supported key. A document-level `components.parameters` collection remains a separate blocker. No additional public operation compiled. The [order search](../examples/orders.json) is a separate synthetic positive control.

## Effect of supporting HTTP 204

The [previous report](https://github.com/mukhzir/contract-room/blob/378d96e7d94276053767f4e647212b78badea551/bench/openapi-results.json) and the replay cover identical bytes. Nine operations declare 204. All nine lose `missingSupportedStatus` (11 → 2) and `response.otherSuccess` (15 → 6). Two Twilio Lookups operations now report `response.headers` (0 → 2). The audit checks for a recognized status separately from the supported shape of its declaration.

Only four operations lose `unsupportedResponseStatus` (64 → 60). They are the Twilio Accounts DELETE operations for AWS credentials, public keys, safe list numbers and secondary auth tokens. The other five operations still declare an error status or a default response. No other diagnostic counts change. No additional operation or document compiles.
