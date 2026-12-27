# BD-07E0 — fixed-prefix capture/replay offline fixture contract

**Status: proposed, fixture-only implementation.** Owner authorized
offline preparation of a distinct capture/replay design, not live
acquisition, a method capability probe, new provider spending, deployment,
or revised BD-07 acceptance. Original full and leading-prefix stage proof
both remain BLOCKED, with exact artifacts in their evidence folders.

## Fixed plan

The first hypothetical capture uses the already approved deterministic
leading prefix, chain 1, blocks **20,000,000–20,000,999 inclusive**,
V2/V3 factories and newly discovered pools only. No adaptive scope shrink,
pool selection, event sampling or outcome selection. The original range
and the current stage configuration remain byte-identical.
`capture-replay-plan-v1.json` is separately versioned, SHA-256
`5bad111a2e5b0f77a0cb77ed95d42af13845fd687d0f8a1523d0d23ee7c64720`;
the module checks exact bytes plus original config, stage config and both
failed ZIP hashes before use. The long-term objective may still be a 10k
capture, but the first proof preparation is this same fixed 1k prefix.

The plan is **not a live driver**: no endpoint strings, secret reads, fetch,
RPC entrypoints or Actions workflow. `capture-replay-v1.js` accepts only a
sealed `fixtureOnly:true` pack. A pack cannot self-label as live. The
fixture manifest digest recursively hashes canonical JSON including every
sanitized request/response envelope and its fixed sequence; unknown fields,
response mismatches and unaccounted extra requests fail closed. This is
not signed provider attestation. A future actual capture must have separate
approved provenance and live artifact authority, not set a boolean in this
fixture format.

### Proposed limits (not live authorization)

- Hard logical 2,000 attempts; no paid budget. Count each method attempt
  before issue; separately account HTTP envelopes, cost and throughput.
  Pure budget tool demonstrates a batch of 100 consumes 100 logical calls,
  and explicitly flags unknown Infura batch-envelope credit. Actual fixture
  capture format accepts only individual request records, no HTTP batch.
- Infura proposed primary: chainId, header, grouped getLogs, selected
  individual receipt. Maximum accounted 510,000 credits (=2,000×255).
- Alchemy proposed independent: chainId, header, complete block receipts.
  Maximum accounted 40,000 billing and 1,000,000 throughput CUs (=2,000×
  maximum method weights). Published free limits and method costs are
  detailed in the [efficiency study](efficiency-study-after-stage-v1.md);
  capability of grouped log/bulk receipt methods and actual quota are
  unverified. New live cost/method envelope requires separate owner review.
- Proposed minimum primary 1,500ms and independent 2,000ms from prior
  completed response, fixture-monotonic times and weighted rolling windows
  (primary 500 credits/1s; Alchemy 3,000 CU/10s). Timings are **synthetic
  fixture evidence**, not a tested live limiter or actual provider billing.
  No rate-limit retry, batch, fallback, paid method or scope adjustment in E0.

## Implemented offline checks

1. Pure deterministic V2/V3 protocol grouping, max 64 sorted addresses
   and fixed contiguous 250-block windows. Each pool's coverage starts
   exactly at its creation block and intersects each required shard.
   Missing/overlapping coverage, precreation/mismatched topic/address,
   out-of-scope logs, duplicate event IDs, any non-200/error/malformed
   envelope and ambiguous cap-sized log response fail closed. Grouping
   limits are not proven provider capacity. Adaptive documented-range
   subdivision and retries are deliberately **not implemented** here;
   E0 blocks such an incomplete fixture rather than claiming coverage.
2. Require exact chain ID and finalized head evidence for both provider
   roles, distinct observed header number/hash/parent and ordered unique
   transaction hashes; factory and swap log block/tx identity must match
   the header. Primary header continuity checked for adjacent observed
   blocks. Strict ABI decode uses BigInt and signed V3 values; original
   decoder differential test compares exact same normalized fixture rows.
3. Require Alchemy full block receipt fixture array for every observed
   swap block. Cardinality equals primary header transaction count;
   receipts match unique exact transaction index/hash and block number/hash,
   valid status and exact log identities, sorted log index set contiguous
   for the entire block. Failed receipts cannot contain logs. Verify
   in-scope swap logs **in both directions**, and factory logs for
   receipt-observed blocks, against capture. Missing, extra, altered or
   contradictory receipt/log fails. Independently select the first
   canonical V2 and V3 swap, compare the entire normalized selected
   primary transaction receipt against the independent block receipt,
   and independently corroborate selected block headers. No absent V2/V3
   or insufficient real interruption fixture can pass. This proves mock
   consistency, not receipt trie cryptographic root verification or
   completeness against an omitted whole log-bearing block.
4. Once observed log inventory is known, reserve every remaining needed
   primary header, independent bulk receipt, two primary corroborating
   receipts and distinct independent selected headers in a pure prospective
   ledger. Reconcile with actual fixture request records and the exact
   idealized formula `8+Q+H+B+k` (Q grouped shards, H observed headers,
   B swap-bearing blocks, k distinct selected secondary headers).
   A live driver must do this before issue and retain failed attempts;
   E0 verifies the fully supplied fixture offline only.
5. Sealed fixture read afresh by each CLI mode, deterministic clean-1 and
   clean-2, actual interrupted CLI exit **10**, fsync/atomic rename durable
   checkpoint and resume bound to capture hash, plan hash, deterministic
   cursor and exact validated row prefix. Finalize independently derives
   expected digests and requires each saved clean/resumed result to match.
   Fixtures run with network forbidden. Event/pool/coverage/header digest
   equality and result counts are explicit. Final fixture result always
   says `fixtureOnly:true`, `liveCalls:0`,
   `independentLiveMultiReplayVerified:false`,
   `liveCaptureAccepted:false`, `originalFullProofAccepted:false`,
   `originalStageAccepted:false`. Offline deterministic replays of one
   sealed capture do not represent three new independent live collections.

## Verification and limits

`test/unit/bd-07-capture-replay-v1.test.js` contains 27 offline tests:
grouped vs single-address differential coverage and canonical evidence,
exact original decoder parity, immutable digest tamper and no live
relabel, receipt cardinality/block/transaction/log identity and set
mismatch, nonempty both protocols, request sequence/ID, timing and
weighted cap, logical count of 100 inner batch methods, request 2001
refusal, real offline process exit10 and durable resume/finalize, and
read-only reproduction of archived 360/146 density/cost histogram.
The archived ZIP contains partial decoded rows, not full raw receipt
evidence; use it only as planner benchmark, never as a complete capture.
All successful acquisition/receipt responses used for proof simulation
are synthetic fixtures, not real data obtained during this milestone.

**Next gate, separate owner approval:** review this contract/fixtures;
if accepted, preregister and capability-test the actual grouped-log and
Alchemy block-receipt methods using a tiny separate budget. Only then
prepare a new live capture driver that persists exact sanitized responses,
durable cumulative attempts including failure/credit headroom, verified
free-only auth, weighted pacing, coverage and immutable run provenance.
Do not dispatch the fixture CLI as a live proof. If actual capture
preflight cannot meet 2,000 or other gates, preserve BLOCKED; no new
narrower interval or acceptance weakening. No economic buyer attribution,
predictive model or production collector is authorized.
