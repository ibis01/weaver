# BD-07E1: proposed one-block method-capability probe (not a collection proof)

This isolated branch registers and implements a manual-only probe. No live
request was performed during engineering. Registration/merge is separate from
one exact-SHA owner-authorized dispatch with free-tier and unused-quota
attestation. Main and ordinary pushes cannot execute the probe. Existing BD-07
proofs, staged evidence, E0 fixtures and the frozen PEPE lineage are untouched.
Review PR #83 independently; this probe cannot pass its data gates.

## Fixed sample and success contract

Ethereum chain 1, block 20,000,000 (hex 0x1312d00), the same historically
corroborated block used by the prior capability v2 run 52140439811. Fix the
ordered WETH and USDC contract addresses plus ERC-20 Transfer topic in source.
WETH was known nonempty (36; digest
67db9827116f95b7fc90d2967be1f0254a2da4714bef73ca49ed1511d95a15ca).
USDC is a predetermined independent second widely used contract, not an observed
result. If either address is empty, stop; do not alter the sample after results.

The historical block hash, parent and timestamp are pinned to the independently
matched v2 receipt (archive SHA256
099f76af9194000faf9b262dee0ceb4166f1782f8274d18f146a88f4a665359d;
JSON SHA256 9ce6a4bf14ff06093e2046ab3cde0019625156a7971f181706b29b81e423c1ab).
The two providers must agree on exact ordered header transaction IDs and receipt
root identifier. Recompute the prior WETH digest using the same field order.
Compare the full normalized and sorted grouped Transfer log set against the
union of both individual filters. Reject duplicates, out-of-filter data,
mismatched block/transaction identity, invalid ABI, or 10,000-result cap.

Then Alchemy's single historical block-receipts response must include exactly
one valid receipt for every transaction enumerated in the shared header, no
duplicate/missing/extra receipts, valid success/failure status, all log
identities, no logs on failed receipts, contiguous global indexes in transaction
order, and precisely the same two-address Transfer log set as Infura. This
detects missing or inconsistent target logs, not cryptographic receipt-root
verification or proof of unrelated log contents. No full-range coverage,
factory discovery, swap economic attribution, buyer prediction, capture/replay
acceptance or live multi-replay is claimed. A pass demonstrates these two
methods only on the fixed sample and configured free endpoints.

## Preregistered request budget

Exactly eight logical single-request HTTP JSON-RPC envelopes:

| # | Provider | Method/params | Estimated charge |
|---|---|---|---|
|1|Infura|eth_chainId|5 credits|
|2|Alchemy|eth_chainId|0 billing, 5 throughput CU|
|3|Infura|eth_getBlockByNumber (fixed block, tx IDs)|80 credits|
|4|Alchemy|eth_getBlockByNumber (same)|20 billing, 20 throughput CU|
|5|Infura|eth_getLogs WETH transfer only|255 credits|
|6|Infura|eth_getLogs USDC transfer only|255 credits|
|7|Infura|eth_getLogs grouped addresses|255 credits|
|8|Alchemy|eth_getBlockReceipts (fixed block)|20 billing, 500 throughput CU|

Hard ceilings: 8 requests, 850 estimated Infura credits, 40 Alchemy billing CUs,
525 throughput CUs, $0 paid. Count attempted logical calls before issuing them.
No batch, retry, fallback, credential access outside workflow execution, alternate
endpoint, or request expansion. Serial response-anchored monotonic >=2.5s
spacing; stalled/backwards clock stops. At most 525 total Alchemy throughput
CUs are issued, below a single documented 3,000 CU/10s free rolling window.
Infura calls are individually <=255 and separated >1s. Shared account usage
is outside the probe's control. Confirm free plans/no paid overages and ample
unused quota before dispatch; estimated charges are not independent billing
verification. HTTP 429, unsupported method, 402/403, malformed responses,
timeout, response >16 MiB, or any disagreement stops immediately and preserves
a sanitized failure receipt. URL/credential/raw response/error text is never
included in output; only fixed identities/scope, method names, numeric
telemetry, counts and SHA256 digests.

## Official provider documentation (checked 2026-12-27)

- [Infura getLogs](https://docs.infura.io/reference/ethereum/json-rpc-methods/eth_getlogs/) explicitly accepts address arrays, charges 255 credits, documents resource constraints. A one-block probe does not demonstrate the 64-address/250-block E0 plan is admissible.
- [Infura credit schedule](https://docs.infura.io/get-started/pricing/credit-cost/) and [pricing](https://docs.infura.io/get-started/pricing/) specify 3M credits/day and 500 credits/s for free, archive credits same as current data, and separate inner-call counting for batches.
- [Alchemy block receipts](https://www.alchemy.com/docs/chains/ethereum/ethereum-api-endpoints/eth-get-block-receipts) lists Ethereum method support and 20 billing/500 throughput CU.
- [Alchemy compute costs](https://www.alchemy.com/docs/reference/compute-unit-costs), [free tier](https://support.alchemy.com/articles/5827006872-what-is-included-in-the-free-tier), [throughput](https://www.alchemy.com/docs/reference/throughput) document 30M monthly free CUs and 300 throughput CU/s rolling ten-second window. A documented method does not establish entitlement on the owner's account.

If passed, the next offline step is review of the preregistered E0 capture
planner, not live collection. A full capture plan still requires explicit
approval, adaptive resource handling, and admission against actual discovered
pool/block cardinality. Do not shrink again or relabel previous blocked proofs.
