# Proposed full-proof provider amendment v1: Infura + Alchemy

## Capability lineage — passed, not full proof

The owner-authorized [capability run 52140439811](https://github.com/ibis01/weaver/actions/runs/52140439811)
at exact source `4b8c62af07bab863280ade06d704ccd8a625c1ec` passed all ten
HTTP 200 calls, five per provider, with 1501–1503ms measured spacing.
The [unaltered sanitized receipt](capability-evidence/run-52140439811-provider-capability-v2.json)
is copied byte-for-byte from artifact 17988715584. ZIP SHA-256
`099f76af9194000faf9b262dee0ceb4166f1782f8274d18f146a88f4a665359d`;
JSON SHA-256 `9ce6a4bf14ff06093e2046ab3cde0019625156a7971f181706b29b81e423c1ab`.
Both providers agreed on chain ID 1, finalized/historical headers and
36 WETH logs from block 20,000,000 (digest
`67db9827116f95b7fc90d2967be1f0254a2da4714bef73ca49ed1511d95a15ca`);
both selected transaction receipts passed. Estimated credits: 500
Infura; 120 billed/125 throughput Alchemy CUs. Free-plan owner confirmed,
$0 paid budget, billing independently unverified. The receipt explicitly
has `fullProofAccepted: false`. V1 PublicNode and prior failed proof
receipts remain preserved. No other live calls have followed.

## Original proof and explicit provider substitution

This separate amendment preserves the frozen original config bytes,
Ethereum block range 20,000,000–20,009,999 inclusive, V2 and V3 factories,
newly discovered pool scope, receipt validation, exact decoded rows,
coverage gap refusal, two independent clean replays, deterministic
interruption exit 10, durable recovery and event/pool/coverage/header
digest equality. The original Cloudflare/PublicNode proof remains
blocked and is not overwritten. Proposed substitution: Infura primary,
Alchemy independent crosscheck for one actual V2 and one actual V3 swap
receipt **per completed replay**. It does not assert independent
full-log coverage. Original proof workflow remains separate.

## Feasibility and admission

The existing scanner uses primary only for both factory queries and every
new pool's swap query, each distinct swap transaction receipt (cached
within a process), and each distinct observed block header. Alchemy is
used only for the two independent selected receipts per completed replay.
Alchemy's free Ethereum eth_getLogs 10-block limit therefore does not
limit this existing receipt-only corroboration. If Alchemy were used
for both full-range factory discoveries, its 1,000 ten-block windows
per factory would cost 2,000 requests for one discovery alone, before
any swaps, receipts, headers or replay. That is not this amendment.

The original scanner performs four factory discoveries (clean-1,
clean-2, interrupted, resume) and three complete scans (clean-1,
clean-2, interrupted/resumed together). With P unique discovered pools,
T distinct swap transactions and H unique blocks containing any pool
creation or swap, the optimistic cumulative lower bound is:

```
8 factory getLogs + 6 chain/finalized calls + 6 independent receipts
+ 3P pool queries + 3T primary receipts + 3H primary historical headers
= 20 + 3(P + T + H)
```

Consequently P+T+H must not exceed 660. This bound assumes all ranges fit
one query, no retries and no receipt repeated across the interruption
boundary. Actual requests may be greater, never less. The live values
are not known. The prior capability WETH log count cannot estimate
newly discovered V2/V3 pool counts or swaps; no fabricated volume
estimate is used. Admission checks exact known P, and the observed
lower bounds on T/H, after complete factory discovery and progressively
after successful pool-log queries before fetching receipts. A lower bound
above 2,000 records explicit UNKNOWN budget admission failure and stops.
The actual hard cumulative cap remains 2,000 across modes, all issued
attempts, failures and resumed checkpoint. Missing, inconsistent or
tampered cumulative budget state is refused; no second clean initialization
over an existing cumulative state. Exceeding the bound or runtime budget
is BLOCKED, not a partial success.

## Provider constraints and cost ceilings

Checked official docs 2026-12-27:

- Infura [pricing](https://docs.infura.io/get-started/pricing/): 3,000,000
  daily free credits, 500 credits/s; [method weights](https://docs.infura.io/get-started/pricing/credit-cost/):
  chain ID 5, header 80, log query 255, transaction receipt 80. [eth_getLogs](https://docs.infura.io/reference/ethereum/json-rpc-methods/eth_getlogs/)
  documents 10,000 results, 5,000 filter parameters and 10s query
  duration. The exact documented -32005 query duration message is
  recognized only by the amended Infura path for adaptive splitting;
  generic HTTP, transport, rate and malformed errors do not cause
  recursive splits. [Quota and rate limit guide](https://docs.infura.io/how-to/avoid-rate-limiting/).
- Alchemy [receipt costs](https://www.alchemy.com/docs/reference/compute-unit-costs)
  are 20 billed/throughput CUs per receipt, and [free pricing](https://www.alchemy.com/pricing)
  allocates 30M CUs/month; [throughput](https://www.alchemy.com/docs/reference/throughput)
  300 CU/s rolling. [eth_getLogs limits](https://www.alchemy.com/docs/chains/ethereum/ethereum-api-endpoints/eth-get-logs)
  apply to logs, not receipts.

Hard estimated ceilings are 510,000 Infura credits (2,000 × maximum
255) and 240 Alchemy billing/throughput CUs (six required receipts, at
most one retry each). Charges are conservatively counted per issued
attempt; this is not an account billing receipt. Sequential response-anchored
minimum 1,500ms spacing including first call in every process, bounded
monotonic timer, no redirects or alternate hosts. Existing max-one
retry, Retry-After and circuit behavior remains; provider refusal,
budget exhaustion or gaps fail closed. At ceiling, pacing alone needs
at least 50 minutes; runner timeout is 120 minutes, not a guarantee of
completion. The owner must confirm both endpoints free-only, unused
quota sufficient and no paid overages. No paid provider or other
account action is authorized.

## Next authorization and stop rule

The separately registered manual-only workflow uses exact SHA, proof
branch, explicit full-proof version and free-plan approval; primary and
Alchemy secrets only, authenticated HTTPS endpoints allowlisted. Public
manifest stores host labels, never actual credential URLs. All artifacts
write to a versioned directory; frozen original results cannot be
overwritten by this workflow. The successful capability JSON and its
hash are validated before issuing any request. Neither this document
nor green offline CI constitutes authorization.

If actual evidence exceeds the original 2,000 cap, preserve the blocked
run and propose a new separately preregistered fixed subinterval or a
staged complete-coverage plan, with owner-approved scope and acceptance
criteria before any additional calls. Do not shrink the original
interval or relax the two-protocol corroboration to obtain a pass.
