# HTTP and file contracts

One server hosts one review room. The API is pre-1.0. Pin a commit when integrating. The examples under [examples](../examples) are valid inputs. All service paths are relative to the same origin.

## Service

Except for health and static assets, send `Authorization: Bearer <role key>` in persistent mode. Only the local demo combines both roles. A GET of the review returns a strong ETag including quotation marks. Preserve those quotes when passing the value unchanged to If-Match. Mutations accept application/json and return the complete updated state and a new ETag.

| Method | Path | Contract |
| --- | --- | --- |
| GET | /healthz | Checks SQLite access and returns {"ok":true} |
| GET | /api/session | Effective role |
| GET | /api/review | Title, baseline version, clients, current revision, latest 30 events in descending order, decision. An exact If-None-Match returns 304 while current |
| GET | /api/revisions/1 | Immutable id, parent, digest, spec and report for a numbered revision |
| GET | /api/baseline | Original OpenAPI document |
| GET | /api/metrics | Process start time and totals for requests, errors, conflicts and unavailable comparisons (comparisonUnavailable), plus databaseBusy and reviewCache counters |
| GET | /api/compatible | Local demo example only |
| PUT | /api/review | Publisher supplies {"spec":document} with If-Match |
| POST | /api/review | Reviewer supplies {"kind":"approved","note":""} or {"kind":"changes_requested","note":"Retain ETA"} with If-Match |

The authenticated metrics response includes `reviewCache`. The fields `hits` and `misses` count full review GETs that reused or rebuilt the response. HTTP 304 responses count toward neither. The `oversized` counter includes GET and write responses too large to retain. The `bytes` gauge reports the retained UTF-8 body size, up to 1,048,576 bytes. Metrics are local to the process and reset on restart.

A revision starts submitted. Either terminal decision closes it. Requesting changes requires a nonblank note. A new submission starts a new review against the original baseline. Broken and unknown reports cannot be approved. The application supports one exact current tag, without wildcard or multi-tag preconditions.

```js
// Save as a local .mjs file and run with Node in persistent mode.
const review = 'http://127.0.0.1:4173/api/review';
const headers = {Authorization: 'Bearer ' + process.env.REVIEWER_KEY};
const response = await fetch(review, {headers});
if (!response.ok) throw new Error('Review unavailable');
const snapshot = await response.json();
console.log(response.headers.get('etag'), snapshot.current.report);
```

Errors return an error string. Expect 401 for missing credentials, 403 for a different role, 404 for a missing resource, 405 for unsupported methods on the review, 409 for a blocked or duplicate decision or unchanged proposal, 412 for a stale tag, 413 for a large payload, 415 for media type, 422 for invalid inputs and 428 for an absent condition. A busy database can return 503.

Only one PUT comparison can run per room process. A second current submission, worker failure or 10-second comparison timeout returns 503 with `Retry-After: 1` and increments `comparisonUnavailable`. These failures write no revision. Wait at least one second, refresh the review and reconcile changes before resubmitting. Reads and decisions remain available during comparison. If the tag changes before commit, the original submission returns 412. Reread before retrying an uncertain write. Use X-Request-Id to correlate logs.

## Recovering a save

A 412 rejects the original condition. A busy PUT or POST that the service rejected returns 503 with `writeRejected: true`. Treat a lost response, timeout or an intermediary 503 without that field as an unknown outcome. Use a full GET of the review before another write. See [draft recovery](architecture.md#recovering-a-draft) for the event check. A shared role cannot establish authorship.

## SQLite contention

One writer per room process can wait for SQLite. During contention a competing mutation can receive 503 without queuing. If the write lock stays held through the bounded retries, the waiting mutation also receives 503. These responses include `Retry-After: 1` and increment `databaseBusy`. The counter also includes other SQLite busy responses. Comparison worker failures have a separate `comparisonUnavailable` counter.

After 503 wait at least one second, reload the review and reconcile its tag, decision and history before attempting a new write. If a competing writer committed, the original tag will fail with 412. Do not automatically apply a previous approval to the new version. If a response was lost, check whether the change committed first. The server retries only acquisition of the writer lock. See the [contention tests](sqlite-locks.md).

## Offline security diagnostics

The [audit report](openapi-audit.md#read-the-security-counts) adds a `security` object to each file and the batch summary. With `--details`, `securityLocations` covers every explicit operation, including inherited rules on operations that compile in isolation. The HTTP review API and its approval checks are unchanged. The offline browser export contains the same counts for one document without the CLI batch wrapper, input hash or locations.

## Input subset and bounds

- OpenAPI 3.0.x JSON with a title and version. Literal paths only, using GET, POST, PUT, PATCH or DELETE. Each operation must declare at least one supported success. Use JSON for 200 and 201, and a description alone for 204. You can also declare individual 400–599 responses with only a string description. Codes outside this set, ranges, default responses, headers and alternate media types remain unsupported. Request bodies, if present, must be required JSON. A removed request body has unspecified acceptance and blocks a clear result.
- Objects with named properties, declared required fields and boolean additionalProperties, arrays with one item schema, string, integer, number and boolean. Local component schema references resolve without fetching URLs. Recursive references, unions, enums, nullability and unrecognized comparison keywords block a clear result. Titles, descriptions, examples and unused schema definitions are outside the wire comparison.
- The only supported security definitions are [unused inline header API keys](#unused-api-keys). Every root or operation `security` field blocks comparison.
- Unsupported baseline features prevent initialization. An unsupported candidate gives an unknown report or an input error. An unknown report may stop at the first unsupported feature. A clear report covers the stated wire subset only. It cannot predict business logic, actual server behavior or hidden client assumptions.
- Use regular UTF-8 JSON files for CLI inputs and room seeds. The browser file picker also checks UTF-8 before replacing editor text. A single leading UTF-8 BOM is accepted. A literal U+FFFD is valid. Invalid byte sequences stop decoding, even inside a JSON string.
- Maximum 1 MiB per file (including any BOM) or HTTP request including its wrapper. JSON nesting 60, schema depth 16, 5,000 expanded schema nodes per document and 1,000 operations. Reports stop after 40 findings or 500,000 serialized JavaScript string units across findings. A single finding above 250,000 units is rejected. Truncation preserves the blocking verdict.
- Up to 100 clients, each with a unique name, 1–100 baseline operations in uses and up to 20 optional response checks. Each check names an operation, an escaped JSON pointer through required object keys and the baseline primitive type. The optional numeric responseStatus selects one declared baseline status and defaults to 200. The engine checks matching pointers or descendants only on that status. A client with no failing check may still be affected.
- A finding reports operation, side, rule, pointer relative to the example body, before and after, example, route consumers and failedChecks. An empty pointer denotes the root. The example is null when a body is absent or undocumented. Array examples use index zero. The examples are synthetic and may demonstrate several changes at once.

## Unused API keys

`components.securitySchemes` may be an empty object or a map of inline [OpenAPI 3.0 schemes](https://spec.openapis.org/oas/v3.0.4.html#security-scheme-object). Each identifier must match `^[a-zA-Z0-9._-]+$`. Each entry must have `type: "apiKey"`, `in: "header"` and a nonempty [HTTP field name](https://www.rfc-editor.org/rfc/rfc9110.html#section-5.1). Only a string `description` is optional. A scheme reference, another location, an extra field or one invalid entry blocks the whole document. A separate `schemas` map is optional here.

Any explicit `security` field blocks comparison, even `[]`, `[{}]` or a root rule overridden on every operation. The absence of a requirement leaves actual access unspecified. Review history retains the submitted definitions. Existing reports keep their original verdict when the service restarts. Submit a distinct revision to request a fresh comparison.

## Query parameters

The model covers inline OpenAPI 3.0 parameters with `in: "query"`, `schema: {"type":"string"}` and form style. The request may include each declared key at most once. Values are nonempty strings. Omitted keys are absent. Empty values, bare keys, repeated keys and names outside the sender's declaration are outside this model. The tool compares declarations and generates examples. It does not parse live traffic.

- Keys are case-sensitive. Each name must be 1–100 UTF-16 units without control characters or unpaired surrogates. Each list and the effective set have a limit of 100 keys. Duplicate declarations in the same scope are invalid (HTTP 422). An operation can replace an inherited parameter. Omitting `required` on a replacement makes it optional. An empty list leaves inherited declarations intact.
- Omit `style` or set it to `form`. Either boolean `explode` setting has the same scalar representation. Both `allowEmptyValue` and `allowReserved` must be absent or false. Arrays, coercions, constraints, parameter references, referenced query schemas, other locations and other serialization styles block a clear result. The compiler validates both scopes before applying overrides.
- A newly mandatory key yields `side: "request"`, `rule: "queryRequired"`, the raw name in `parameter`, and an empty body pointer. The `before` state is `optional` or `undeclared`. The example contains the old required JSON body or null if absent. Request and removal findings on operations with query declarations include `requestLine`, a method and encoded target without the HTTP version. Response checks remain independent.
- The examples use UTF-8 form encoding through `URLSearchParams`. A space becomes `+`, a literal plus becomes `%2B`, and `&` becomes `%26`. Required keys carry the value `example`. An empty query has no trailing question mark.
- Making a key optional or adding an optional key preserves old requests. Removing a declaration leaves acceptance of the old key unspecified. That blocks approval with `unknown` unless another demonstrated break already warrants `breaking`. The first ambiguity is retained in `reason` and `at`.

Try the [order search example](../README.md#what-if-a-filter-becomes-mandatory). The [OpenAPI parameter rules](https://spec.openapis.org/oas/v3.0.3.html#parameter-object) define a broader vocabulary than this subset.

## How response codes affect review

Each response finding includes a numeric `responseStatus` and an `example`. The `status` field on the report still describes the comparison verdict. A new response code produces rule `status`, an empty pointer, the baseline and proposed status lists as strings, and an example from the new schema when the response carries JSON. Requests have no response status. Historical response findings without this field describe HTTP 200. Opening an old room preserves its original reports, including earlier unknown verdicts.

Declare 204 as `"204": {"description":"Signed out"}`. A missing or non-string description is invalid. Any extra field, even empty `content` or `headers`, blocks verification. A 204 finding uses `example: null` to signal that there are no bytes to parse. It carries no failed field checks. A check targeting 204 is invalid even if the status exists. See [HTTP semantics §15.3.5](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.3.5).

A description-only error such as `"401": {"description":"Unauthorized"}` declares a possible status. A new 401 produces a status finding with `example: null`. Here the body is undocumented. No claim is made about bytes sent by a real server, headers, authentication or how a client handles the error. A field check cannot select the error. A shared error passes the status check. Removing an alternative narrows the set. Declaring only errors, adding error content or headers, or using a range like `4XX` prevents a clear result.

A string default is supported on a required string property of a JSON response. The property must still be present with a string value. The checker never fills in defaults. The same schema used for an optional field, an array item, a request or a root default remains unsupported. Type mismatches also block verification. The [OpenAPI schema definitions](https://spec.openapis.org/oas/v3.0.3.html#schema-object) describe the wider vocabulary.

A check applies to exactly one response. For an operation with two JSON success codes, use two checks when the client relies on the same field in both. A 201-only baseline requires an explicit 201 for each check. Omit checks if only route usage is known. An unexpected status blocks approval independently of client field checks.

```json
[
  {
    "name": "Register",
    "uses": ["POST /receipts"],
    "checks": [
      {"operation":"POST /receipts","pointer":"/id","type":"string"},
      {"operation":"POST /receipts","responseStatus":201,"pointer":"/id","type":"string"}
    ]
  }
]
```

Use [the two-status receipt contract](../examples/receipt-created.json) as the baseline for these checks. Unknown or string-valued status selectors are invalid.

See [the sample consumer declarations](../examples/consumers.json). The CLI prints a JSON report and exits 0 for clear, 1 for breaking, and 2 for unknown or invalid. Invalid inputs can instead produce a diagnostic on stderr.
