# BD-07E3 guarded single capture candidate — offline test only

## New verified method capability and preserved evidence

[Run 52160821880](https://github.com/ibis01/weaver/actions/runs/52160821880),
reviewed head `0dafa51debe7bde3f0b93f209afb3c100d3a2945`, artifact
17996102054, SHA256 ZIP
`c5e53858b1e50a9eb41a781a4fd8c937633d2f707634eaae721973e9b813339c`
and unmodified receipt JSON
`68d7ec4b8c529c0c65686690daa98fbf9550b1542c0f6a73089940c319f6733b`
are retained under `group-width-evidence/run-52160821880/`.
All four calls verified HTTP200, no retries, 2,502–2,503ms pacing,
770 estimated Infura credits, owner-confirmed free plan; no independent
billing verification. Ethereum chain1, exact 44 V2 addresses in fixed
20,000,750–20,000,999. Group 1,914 = halves 1,766 + 148 = union 1,914,
identical digest
`e153d2af8a8d41290e46717e59c74bda8d109213e22c44d3bbe2ad8bb0187c92`.
240 distinct swap blocks and 1,805 distinct transactions in this
single final quarter. This confirms representative Infura query
breadth, **not full-range capture or independent coverage**. Earlier
E1 independently matched 134 receipts/39 logs in one block. Neither
capability is a historical capture proof.

The original 10,000 block full proof and repeated-live 1,000 block
stage remain BLOCKED; E0 fixture contract and E2 offline acquisition
tests remain separate. E3 candidate creates one immutable capture
if separately approved later and validates deterministic replay of
that one capture, not repeated independent live collection. The
product data collector, research and PEPE freeze are untouched.

## Preregistered plan and stronger known-work admission

`capture-live-plan-v1.json` SHA256
`bbdf40e87ebdb20cb59f015f1a2dda8c1d5941c2f812c8bc81d11985b40b4154`
pins E0, group-width sample and exact archived receipt hashes.
Fixed 1,000 leading blocks 20,000,000–20,000,999, chain1, existing
V2/V3 factory discovery and E0 64-address / 250-block root shards.
No scope changes or cherry-picking. The existing stage archive's
48 discovered pools are normalized under E0's canonical field schema,
sorted creationBlock/logIndex/poolAddress; digest
`e434760ab3f669b0173da86aa12d8985c9c879eb9861d185dadfc696e3399098`.
The earlier stage checkpoint has 144 verified swap blocks and 171
creation-or-swap blocks **outside** the final quarter. The new group
receipt has 240 distinct swap blocks **inside** that disjoint quarter.
Thus the known lower bound B≥384 independent swap-block receipts and
H≥411 primary headers, 10 root log queries (2 factory + 8 pool), both
protocol sample receipt checks and 1–2 independent selected headers.
At least 812 calls; conservative reservation uses 813 at bootstrap,
leaving 1,187 logical calls against 2,000. Nominal lower-bound
estimates at k=2: Infura 35,675 credits, Alchemy 7,740 billing and
192,065 throughput CU. Unobserved parts of the data may exceed the
remaining cap; no guarantee. Dense 1,000-header + 1,000-receipt
scenario requires 2,018 calls even before extra splits.

Before any further pool work, validate newly discovered exact full
registry digest against prior archive. Before any header/receipt
collection, validate actual final-quarter V2 aggregate matches exact
group-width count/digest/240 blocks and that observed inventory
meets the known floors. A mismatch is an integrity refusal, not
permission to try another range. The group-width result is checked
as an aggregate of validated deterministic leaves, not an assumption
that all later provider reads will be available.

Mandatory known floors are reserved from the very first call and
updated with larger actual cardinalities as each leaf arrives.
E2 adaptive time-then-address splitting only recognizes a specific
Infura HTTP200 JSON-RPC -32005 query-duration/result-limit or a
capped log result. Every split attempt / parent / child charged,
both child requests reserved, no hidden retry, provider fallback,
batch envelope or implied empty interval. Unknown response, 429,
payment/auth or unsplittable coverage blocks. No scope reduction.
All new work is admitted before issuing calls. Once exact log
inventory is known, reserve every required primary header, all
independent complete block receipts, both deterministic protocol
sample receipt checks and selected independent headers.
Hard 2,000 attempted logical requests, 510,000 estimated Infura
credits, 40,000 estimated Alchemy billing and 1,000,000 throughput CU,
$0 paid. Explicit primary 1,500ms and independent 2,000ms minimum
response-anchored spacing plus rolling 500-credit/1s and 3,000-CU/10s
limits. Transport preflight can refuse before issuance; separate
actual HTTP issuance telemetry distinguishes that from reserved
logical attempts. Account-wide concurrent use remains unverified;
owner confirms free plans and unused quota/no paid overages before
separate authorization.

## Guarded real transport candidate

`scripts/bd-07-proof/capture-live-v1.js` is implemented but **no
workflow has been registered for it**. All engineering tests used
injected mock HTTP responses; no provider calls, credentials read
or deployment. Actual entrypoint permits no arguments for scope or
provider overrides. It checks GitHub Actions, workflow_dispatch,
fixed reviewed branch, exact owner-approved SHA, version v1 and
free-tier confirmation. Only the two existing endpoint secrets are
authorized, using the previously reviewed strict HTTPS host/path
validation. No network path on ordinary pushes. A future separate
registration PR and owner live-run approval are required.

RPC transport checks exact allowlisted role/method/parameters;
scope-only Ethereum block tags, allowed factory/Swap topic filters,
ordered unique <=64 pool addresses and <=250-block pool window.
JSON-RPC IDs/envelopes bind responses. Serialize only whitelisted
public hash/quantity/header/receipt/log fields with strict schema,
no arbitrary response extras, URLs, keys or provider error message
text. Only known range-limit messages become sanitized fixed
classifications; unknown errors never split or retry. Stream cap
16 MiB before parsing each response; 128 MiB total captured sanitized
result bytes enforced in acquisition core, with separate projection
copy in the artifact. 30-second per-request deadline; 100-minute
capture wall bound (not counting subsequent offline artifact review).
The plan may fail from actual response volume or wall time; no
independent claim that the whole capture fits. A future registered
workflow must give capture and offline verification sufficient time
without weakening either cap. A process termination can leave no
final artifact; that is failure/unknown, never a reason for an
automatic live retry or resume.

## Immutable evidence and replay

For a complete capture, E2's shared core produces a distinct
guarded transport transcript with every classified RPC attempt,
sanitized response, split partition, reservation, elapsed time,
logical/credit ledger and canonical SHA. This is not a live assertion
in itself. The outer E3 manifest explicitly labels mock transport
or guarded network, binds source SHA and E3 plan, and records actual
HTTP issuance telemetry; actual capture is not accepted merely by
a successful acquisition. On ordinary caught provider/admission
failure, preserve the sanitized partial manifest, no completed claim.
Do not use or mutate partial capture as a resumed live collection.

E0's derived projection remains **fixtureOnly** and solely verifies
semantic normalization and canonical coverage of the proven terminal
leaf unions. Its synthetic timing is not the actual transport ledger.
E3 replays exact immutable transcript against deterministic acquisition
schedule (including observed timer overshoot), verifies actual attempt
counts/costs and prior sample, validates all header/log identities,
independent full block receipts for each observed swap-bearing block,
receipt status, transaction completeness and ordered contiguous
logs. Independent selected full sanitized headers include timestamp
and receipts root **identifier** in the match, not cryptographic
receipt-root verification. Selected primary receipt matches the
independent complete block receipt. Whole omitted log block
detection remains limited outside the pinned prior final quarter;
no claim of globally independent full log coverage. E0 currently
fails closed if selected first V2/V3 events share the same tx;
no post-result change of selection authorized.

Actual offline CLI reads the exact immutable capture and produces
clean-1, clean-2, interrupted (exit10, atomic fsync checkpoint),
resume, finalize outputs in separate processes. All three canonical
event/pool/coverage digests and full summaries must agree. A mock
can never become a live receipt: mock envelope is expressly
fixtureOnly/liveCalls=0, and actual manifest requires exact hosted
run/branch association independently reviewed. Finalize records
offlineReplayFromSingleCapture=true, independentLiveMultiReplayVerified=false,
originalFullProofAccepted=false, originalStageAccepted=false,
liveCaptureAccepted=false and reviewRequired=true. Acceptance requires
review of actual artifacts and provenance. No buyer classification,
prediction, automated trade or production collector change.

## Offline verification

The E3 actual transport code is exercised via explicit mock request
function, including exact authorization refusal before fetch, method
allowlist/outside scope, secret-safe response sanitization, 429/payment/
auth, malformed envelope, 16 MiB stream, network failure, wall bound,
true deterministic splitting, receipt count and selected root mismatch,
prior registry derivation and floor reservation; immutable artifact
tampering and process-level offline clean/exit10/resume/finalize. No
additional method probes are planned; only genuinely observed new
blockers could justify a separately approved future action.
