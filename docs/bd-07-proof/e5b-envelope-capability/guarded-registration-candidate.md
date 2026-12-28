# E5b future guarded capability registration candidate (not active)

The original offline E5b plan, two selected transaction identities,
anchor report and original scoped E4/E5a evidence stay byte-identical.
Proposed source wrapper supports only the four E5b requests under a
separate manual-only workflow, **not approved or dispatched here**.
No existing workflow trigger is modified. No existing test or flag
is weakened. All fixtures use injected mock HTTP; no provider calls.

## GitHub archive prerequisite (before any provider secret)

The [exact E4c run](https://github.com/ibis01/weaver/actions/runs/52180011204)
and [artifact 18006627103](https://github.com/ibis01/weaver/actions/runs/52180011204/artifacts/18006627103)
public metadata were checked read-only. Run 52180011204: first attempt,
workflow_dispatch, completed success, exact E4 source
`9da0ff915ccfc8b57fb00abe57f783294f93e592`, original workflow path
`.github/workflows/bd-07-capture-framed-v1.yml`. Artifact:
`bd-07-e4c-framed-capture-v1-evidence-52180011204-1`, not expired at
review, listed expiration 2027-01-26T23:14:10Z, exact 38,479,287 bytes,
SHA256 `a2888f4f8ed01fcc3fe9a41024b288c0657a79ee52ad390c4ce0585f35ef7580`.
The separate owner-retained archive is unchanged. No private Library
reference, signed storage URL or credential is committed or needed.

GitHub [artifact download REST endpoint](https://docs.github.com/en/rest/actions/artifacts#download-an-artifact)
requires read permission for Actions and returns an archive redirect.
GitHub's [hosted-runner artifact domains](https://docs.github.com/en/actions/reference/runners/github-hosted-runners#communication-requirements-for-github-hosted-runners)
list Azure Blob and GitHub results receiver hosts. The future workflow
may use its own read-only `github.token`, passed only to the archive
prerequisite step. `e5b-archive-gate-v1.py download` refuses absent
manual authorization and checks exact successful run, repo, branch,
source SHA, artifact ID/name/size/digest and non-expired status. No
automatic authenticated redirect: first fetch GitHub API, require its
302 redirect to documented HTTPS artifact host, then fetch with **no
Authorization header**, no additional redirect, bounded exact byte
stream and SHA256. Never print the signed redirect or provider URL.
Unknown host, expiry, unavailable archive, changed metadata/bytes or any
retrieval failure blocks before provider secrets. Authenticated retrieval
itself was not executed during offline preparation; documented endpoint
and public metadata are verified, redirect guard tested with mocks.

The separate local extraction command checks ZIP size and hash before
opening, exact 1,768-file inventory (1,756 framed payloads plus 12
metadata files), bounded expanded archive bytes and per-member limits,
no traversal/duplicate/symlink, CRC through complete reads, exact outer
manifest SHA
`ed3790cdbcee45b1f273c466e4a0aef41bdc5ab70e5a89cf2201abbbb1de483d`
and each of its 1,767 file hashes. Then the existing E5b no-fetch
anchor verifier rereads **all 1,756 frames** and recomputes both selected
anchors from original source. Its exact output must equal the reviewed
anchor re-verification report. Actual local test on the original ZIP
passed unchanged. The future provider step rechecks the ZIP size/hash
and all prerequisite receipts before endpoint validation. Archive
metadata or fixture success cannot substitute for this prerequisite.

## Separate four-request candidate

`buyer-envelope-guarded-v1.js` accepts only the evidence branch
manual dispatch, first run, matching approved exact SHA, version v1
and explicit free-only unused-quota/no-paid-overage attestation.
No credential exposure before archive prerequisite. Existing HTTPS
allowlisted Infura/Alchemy endpoints; no alternate provider, redirect,
fallback, retry, batch, trace, debug or extra RPC. Exactly planned
E5b V2 primary/independent then V3 primary/independent
`eth_getTransactionByHash` only, up to four logical and HTTP attempts,
160 Infura / 40 Alchemy billing / 40 throughput estimated cap,
$0 paid. 512KiB streamed response, 128KiB calldata, bounded monotonic
pacing 1,500/2,000ms after previous response, 30s request, 180s capture
wall. Reserve/issue counters and durable sanitized journal are separate;
failed attempt consumes budget. Refuse 429/payment/auth/invalid JSON/
pending/missing fields/oversize/independent discrepancy before further
issuance. No automatic retry even with Retry-After. Journal has only
fixed fields and exact sanitized envelope evidence; raw input is compared
byte-exact after normalization, retained as SHA256/length/four-byte
selector, never raw calldata or arbitrary provider metadata.

Success requires four actual issued HTTP envelopes and two identical
normalized protocol sample pairs anchored to exact mined block/tx/index
and preexisting matched headers/receipts. This is transaction envelope
availability and agreement only. Output is review-required, all original
and scoped live capability/buyer acceptance flags remain false,
`economicBuyerClass:UNRESOLVED`, null buyer, unresolved outcome.
No new wallet ownership, buyer, predictive or return claim. Provider
billing remains independently unverified; actual free quota and owner
permission are a separate pre-dispatch gate. Alchemy's official
Debug/Trace API is not a Free-plan method; not used or proposed as
an automatic fallback.

Local offline validation: the exact original ZIP extraction checked
all 1,767 outer hashes, then immutable anchor replay with a fetch-denial
shim matched the reviewed report byte-for-byte (SHA256
`e8427fbd76826c708245710949b2527d90f516ad5474b7c657d2dc44c77e05b3`).
21 guard fixture tests; 445 combined BD-07 standalone fixtures passed. Tests
exercise the archive metadata/redirect/inventory/hash gate and only
mocked HTTP, explicit manual/branch/SHA/version/first-run/free and
archive prerequisites, four attempts and 160/40/40 caps, red-first
mismatches, wrong endpoint, missing/null/unsupported/oversize responses,
429/payment/auth, timing, network or journal failure; provider token
not forwarded to any other host. The source is ready for separate
registration-only review, not a live result. Additional owner approval
is required before any registration merge and once again before a
single future live sample.
