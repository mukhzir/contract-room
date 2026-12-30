# Design and tradeoffs

## What counts as a break?

For a request, find one value in the baseline schema that the proposal rejects. For a response, find one value in the proposal that the baseline rejects. A concrete witness is enough to disprove inclusion. The engine walks structure recursively and lifts each local example through its parent objects and arrays. A report can show multiple failures in the same response.

For example, changing a response from number to integer narrows the range to a subset already accepted by the client. Changing a request from number to integer rejects 1.5. An optional property on an open object is subtle. The absence of a declared property does not forbid it. When a formerly unconstrained property becomes typed, null is a useful counterexample in this non-nullable subset.

The tests check 40 × 40 schema pairs against a separate finite value interpreter. Every generated example in that experiment must be accepted by the source and rejected by the target. Every observed violation must lead to a blocking report. This is a regression technique with a finite domain, not a general proof.

### How does the engine prove a query break?

Suppose a client always sends a team ID and sometimes sends a region. A server that starts requiring a region rejects the request with just the team ID. For an unconstrained string, the value cannot change this outcome. One request containing exactly the old mandatory keys demonstrates every newly mandatory key that was previously optional or absent. The engine constructs the encoded request only when it emits a finding. It never takes sample values from the supplied documents.

The compiler validates each list before merging by name. Only query parameters are admitted, so the location part of the [OpenAPI identity](https://spec.openapis.org/oas/v3.0.3.html#path-item-object) is constant. An operation override copies the path map and replaces the matching entry. Comparing two effective maps takes a linear number of lookups. If a name disappears, there is no declared policy for extra keys. Reporting uncertainty avoids guessing how a server treats them.

The [query replay test](../tests/query.test.js) independently builds all eight subsets of three keys. It derives the allowed sends for each of 27 contracts and compares all 729 ordered pairs, then decodes each generated request without the production serializer. Every example must be valid for the old contract and omit the specific newly required key. The [HTTP test](../tests/http.test.js) verifies the decision rules across the worker and database boundary.

### Why compare responses separately?

A response consists of a status and, when defined, a JSON value. For each proposed status, look it up in the baseline map. An absent key returns `undefined` and proves a new outcome. A declared 204 or description-only error maps to `null`, so shared declarations need no schema traversal. The status distinguishes a bodyless success from an error with no documented payload. At least one success must remain. For shared JSON statuses, search for a proposed body the original schema would reject. A removed alternative only narrows the possible responses. A client check binds to one status so a valid 201 body cannot trigger an unrelated 200 check. The analysis says nothing about how often a particular outcome occurs.

The [independent interpreter](../tests/core.test.js) assigns either no schema or one of six schemas to each of 200 and 201, independently includes or omits 204 and 401 and requires a success. It compares all 194 × 194 ordered pairs using sample bodies and independently replays the code and body of every generated counterexample. The [persistence tests](../tests/responses.test.js) exercise approved, breaking and unverified revisions in a 201-only room.

### Why track where a schema is used?

A default on a required string response property cannot change which payloads are valid. The sender must supply the field. Optional and request defaults could affect how a consumer interprets omissions, so they remain outside the model. The compiler passes direction and field requirements through local references. The diagnostic walker records visited components separately for request, required response and other response uses. Otherwise the first accepted use of a reference could mask an unsupported second use in the audit.

### Why inspect security before compiling an isolated operation?

Isolation removes document-level declarations. An operation can therefore compile alone while inheriting a requirement. The [security inventory](../src/audit/security.js) observes each explicit operation before the isolation check. It parses the root once, records overrides independently and counts referenced and selected definitions in separate sets. Inherited operations reuse the root classification. No diagnostic reaches the decision path. [Tests](../tests/security.test.js) submit a claimed clear report alongside a blocked contract and verify the service recomputes the verdict.

The standalone audit bundles the same compiler and inventory. It reads one local file at a time and discards superseded reads. Only the on-screen operation list receives route pointers. The summary download excludes both location arrays. A restrictive content policy disables network requests and the page has no review credentials or database adapter.

### When can a definition be ignored during wire comparison?

[OpenAPI components](https://spec.openapis.org/oas/v3.0.4.html#components-object) acquire meaning when used outside the component collection. The compiler validates every [inline header key](api.md#unused-api-keys). Its separate root and operation allowlists reject every `security` field. Schema references can reach only `components.schemas`. Together those checks exclude every way the supported subset could apply a key. Expanding either allowlist requires revisiting this assumption.

The compiler builds its operation map directly from the original document. It leaves scheme definitions in the room's baseline and every submitted revision. The [tests](../tests/unused-keys.test.js) exercise a second operation that activates a key and a root overridden everywhere. Even zero selected schemes in the audit cannot authorize either document.

## Boundaries

| Module | Responsibility |
| --- | --- |
| src/files.js | Read a bounded regular file through one descriptor, strictly decode UTF-8 and retain the exact bytes for audit hashing |
| src/core/input.js | Detect duplicate JSON members, validate the supported subset, resolve local references and verify client declarations |
| src/core/compare.js | Compare schemas, construct witnesses, evaluate client assertions and bound reports |
| src/proposal.js, comparator.js, compare-worker.js | Parse a proposal, run the comparison in one reusable worker and return the serialized document and report together |
| src/audit.js, audit/ | Measure whole-document and isolated operation support offline, with independent diagnostics for overlapping blockers |
| src/cli.js | Read bounded files and convey build outcomes using stdout and exit codes |
| src/db/schema.sql, store.js | Initialize version 1, serialize writes and preserve original evidence |
| src/http.js, main.js | Authenticate roles, enforce transport limits, serve assets, manage lifecycle and log request outcomes |
| web/app.js, recovery.js, findings.js | Coordinate browser state, display client evidence and preserve drafts on conflict |
| web/offline.html, offline.js, tools/offline.js | Package the same comparator and findings view for an offline local document |

## Recovering a draft

An editor pins the original revision, event sequence and tag. The browser freezes the submitted text while saving. Escape keeps the draft in the tab when no request is pending. The recovery panel lets the user inspect the current review, documents and activity alongside the original text. An unsuccessful refresh keeps the draft available. No mutation is sent by refresh or reuse.

A timeout can happen after commit. Since a write must match the head inside its transaction, only the event immediately following the original sequence could represent that save. The browser checks that event in the most recent 30. A decision must match revision, kind and trimmed note. A proposal must match the next revision, parent and serialized JSON after parsing. For an older submission, the browser fetches that immutable revision. A match suppresses reuse. Multiple people can share the same role, so it cannot identify who wrote it.

An unchanged tag can still have a request in flight. An intentional retry uses the same condition so only one write can win. If activity has rolled out of the window the result stays uncertain and the user can only copy or discard the text. A restored database requires a reload. A changed tag invalidates approval consent, even when the new report is clear. A request for changes may reuse its note on an open revision. Reusing a full proposal never merges another publisher's edits.

[Browser tests](../tests/recovery.cjs) interrupt replies after the server commits, then check the activity through a separate HTTP read. [SQLite tests](../tests/recovery.test.js) cover competing events and missing history.

## Consistency boundary

```mermaid
sequenceDiagram
  participant R as Reviewer
  participant H as Service
  participant D as SQLite
  participant P as Publisher
  R->>H: Read current review
  H-->>R: Revision 1 and tag A
  P->>H: Submit proposal with tag A
  H->>D: Lock, compare A, insert revision and event
  D-->>H: Commit tag B
  H-->>P: Revision 2 and tag B
  R->>H: Approve with tag A
  H->>D: Lock and read latest event
  D-->>H: Latest tag is B
  H-->>R: 412, no decision written
```

Every mutation changes the event sequence, including a decision about the same revision. A random database identity keeps tags from colliding after a fresh initialization. Read the event list in one query and resolve its newest immutable revision. Comparison runs before the write lock because the baseline never changes. The store compares the tag again under BEGIN IMMEDIATE. Only one competing request can win. A timeout after commit is ambiguous. Fetch state before deciding whether to retry.

At runtime the store makes a nonblocking attempt to begin a write transaction. If another process holds the lock, one caller can wait between attempts using asynchronous timers. Both `submit` and `decide` return promises. An available lock leads directly into synchronous validation and commit. The comparison worker and lock waiter have separate admission checks. A pending comparison can still lose to a decision. See [SQLite contention](sqlite-locks.md) for the measured trade-offs.

| Table | Key and relationships | Reason |
| --- | --- | --- |
| room | One row, unique identity, baseline and clients as JSON | Fix the evidence context for a single API |
| revisions | Integer ID, unique parent referencing the preceding revision, digest, document and report | Historical review reproduces the stored result |
| events | Sequence key, revision foreign key, actor role, kind, note and UTC time | An ordered audit trail without mutable approval flags |

Partial unique indexes permit one submission and at most one terminal decision per revision. Append-only triggers protect history against accidental edits through SQLite. They cannot protect against a database administrator. The history query scans the primary key backwards and returns 30 rows. Document digests use SHA-256 of the parsed, reserialized representation with member order preserved. They are neither digital signatures nor canonical semantic hashes.

## How can a review be reused safely?

The HTTP server retains at most one UTF-8 buffer for the current review, capped at 1 MiB. A successful GET or a committed write can populate it. Larger bodies evict the old entry and are sent normally. This bounds retained response data. Active sockets, temporary serialization buffers and SQLite have separate costs.

Authentication runs first. Both roles currently receive identical review data. Every reuse checks the database identity and latest committed event sequence through the room's ETag. An approval changes that sequence without changing the revision ID. A lookup that matches the cached tag can serve a coherent snapshot as of that lookup, even if a writer commits immediately afterward. An exact client tag returns 304. On a miss the server uses the tag from the newly loaded history, since a writer may have committed between the check and reload.

Each request gets its own headers and request ID. Clients still receive `Cache-Control: no-store`. Writes recheck their precondition in SQLite and never consult cached bytes to authorize a decision. A future role-specific view would require separate entries or disabling reuse. See the [workload and trade-offs](review-reads.md).

## Why a single service?

ES modules share the same business logic between a CLI, Node and a browser. SQLite on local disk avoids another service and supports independent writers through a short critical section. Fixed-interval conditional reads simplify reconnects and preserve the user's view. They still cost a request every 2.5 seconds per visible tab. The [mixed workload](mixed-workload.md) justified a single worker. The service checks the role and tag before sending the decoded PUT body to the worker. Its context contains the frozen baseline and consumers. SQLite stays on the main thread. A failed or timed-out worker rejects its job and a later request recreates it after exit. No job is retried automatically. Large responses and synchronous SQLite calls can still delay other requests. Multi-host writers would justify PostgreSQL and new isolation tests.

## References and related tools

- [OpenAPI 3.0.3](https://spec.openapis.org/oas/v3.0.3.html) defines the input vocabulary. [RFC 9110, section 13.1.1](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.1) explains conditional writes.
- [oasdiff](https://www.oasdiff.com/) already reviews changes in pull requests. [Pact](https://docs.pact.io/) provides a larger contract testing ecosystem. This project explores how a small, local checker can turn schema differences into reproducible examples for declared clients. It does not implement Pact verification or the breadth of oasdiff rules.
