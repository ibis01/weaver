# E5h — prior-block state and trace plan (offline source review only)

Separately authorized E5g owner acceptance is immutable, limited to the
one historically pinned transaction envelope. The same selected V3
transaction (block 20,000,138, index 3, log 23; no replacement) has
a prior-existing pool because its factory creation is in block 20,000,137.
All 1,756 E4 frames were reverified; the parent block's primary and independent
headers match, complete independent receipt evidence shows the last pool
swap in that block (transaction index 3, log 24). Its post-swap
sqrtPriceX96 = 13424297254079117066061372, tick = -173670. The selected
block's first three transactions emitted no logs from that pool.
That observed event provides a diagnostic expected slot0 crosscheck,
not historical storage proof. Earlier block state is not a trace.

The successful selected receipt shows target Transfer log20 to the
corroborated envelope originator, WETH Deposit log21 and equal WETH
Transfer log22 from the destination contract to the pool. The outer
transaction value is 0.5 ETH, pool WETH input 0.497512437810945273.
Observed output is 16577648071758960443424528 raw target units.
Using only the archived last-parent Swap price produces an approximate
0.4759341505 WETH expected quote, about 4.53% pool-input or 5.06% outer-value
difference. This is strictly diagnostic; the actual net economic funding,
internal call subtree, returned native amount, historical account state
and target decimals remain unknown. The method selector 0x6e20b107 is
outside the frozen DIRECT_ORIGINATOR set. Neither this sample nor earlier
samples are labeled economic buyers. The frozen rule still requires
same-call subtree, positive actual quote outflow, previous-block reserve/
price and decimal reconciliation within 10%, and single-signer or
unambiguous terminal beneficiary evidence; no reinterpretation or
generalized PEPE applicability.

## Exact proposed state capability

Only the selected parent-block canonical hash from the plan may be used.
For each provider in primary/independent pair order:

1. eth_call slot0() at the exact recognized pool, selector 0x3850c7bd.
   Require all seven ABI words, valid signed tick, nonzero price, proper
   cardinality and unlocked state; compare full normalized responses and
   compare price/tick to the anchored last-parent Swap.
2. eth_call decimals() at exact historical target contract, selector
   0x313ce567. Require one canonical uint8 ABI word and equal providers.
   Canonical mainnet WETH has 18 decimals; no extra token lookup. Preserve
   exact BigInt ratio; normalized WETH/target price includes decimals,
   while raw quote formula cancels both scale factors.
3. eth_getCode at the exact corroborated envelope originator. Compare
   exact internal bytes, retain only length/hash and empty/nonempty code
   observation. An empty code response at a parent block does not prove
   economic ownership or reconstruct a signature; nonempty remains
   evidence only, no contract or buyer classification.

All methods require EIP-1898 object {blockHash, requireCanonical: true};
no latest, block-number/tag or permissive fallback. Provider documentation
confirms archive access for these standard methods, not the exact historical
hash-object behavior of both endpoints. Unsupported/hash/pruned/reverted
or invalid ABI, independent disagreement, or any transport error must fail
closed (reserve unavailable/unknown); no retries, fallback or candidate
replacement. Exact method costs estimated:
- Infura: 80 credits each, total 240, three logical calls.
- Alchemy: 26+26+20 = 72 billing CU and 72 throughput CU estimated,
  three logical calls. Archive access on free plan, trace/debug not free.
- Hard total six logical calls/six HTTP envelopes; $0 approved paid
  budget only after separate explicit free-only attestation, no paid
  overage; billing independently unverified. 30s per request, 210s wall,
  role-based response-anchored 1500/2000ms pacing.
- Standard known methods only. Actual historical endpoint and free quota
  remaining not yet tested. No hidden network or actual provider requests.

Official references:
https://eips.ethereum.org/EIPS/eip-1898
https://docs.infura.io/concepts/archive-data/
https://docs.infura.io/get-started/pricing/credit-cost/
https://www.alchemy.com/docs/reference/pricing-plans
https://www.alchemy.com/docs/reference/compute-unit-costs
https://github.com/Uniswap/v3-core/blob/5ea68a77cb541c6b3812df783be71ba8c081e25f/contracts/interfaces/pool/IUniswapV3PoolState.sol
https://github.com/gnosis/canonical-weth/blob/0dd1ea3e295eef916d0c6223ec63141137d22d67/contracts/WETH9.sol

This source is offline fixture-only, no credentials, capture command,
transport, workflow registration or dispatch. Future guarded transport
must independently verify exact E4 ZIP and accepted E5g sanitized ZIP,
rederive immutable anchors before provider credentials become available,
and require separate reviewed registration and exact SHA approval.

## Separate BigQuery trace plan (validator only, not executed)

The pinned plan contains complete date-bound SQL for only the selected tx
on 2024-06-01 23:04:35 UTC, block 20,000,138, using Google's public
Ethereum mainnet traces in US. Use the no-billing sandbox, verify schema
and query-validator estimate first, maximum bytes billed 10 GiB
(10737418240); stop if estimate exceeds cap or billing is enabled. No
LIMIT, preserve complete trace tree, exact decimal-string wei, raw input,
output and error; add explicit success/status if the actual documented
schema offers it. An omitted error consistent with null is not independent
proof of committed native transfers. Any actual query needs separate owner
authorization; no trace query ran here. The trace will be a single external
source and must reconcile exact root identity/call data hash/status/logs;
cannot by itself establish signer ownership, independent trace agreement
or population generalization.

Official references:
https://docs.cloud.google.com/blockchain-analytics/docs/schema
https://docs.cloud.google.com/bigquery/docs/sandbox
https://docs.cloud.google.com/bigquery/docs/best-practices-costs

## Guarded transport source (offline review)

Separate guarded transport and dual-archive gate are now prepared, still
not registered or run. The new version retrieves only exact archived E4
run/artifact and accepted E5g run/artifact with GitHub read access; verifies
both ZIP sizes and SHA-256, E4 1,767 outer hashes, E5g all seven member
hashes and six inner manifest hashes, exact acceptance/envelope outcome;
rederives E4 anchors before a dedicated provider-secret step. Provider
endpoint URLs never enter logs/evidence. The run requires manual event,
exact reviewed SHA/workflow identity, evidence branch, first attempt and
free-only confirmation. It reserves limited requests before every issue
and fsyncs the durable sanitized attempt journal; stops on the first
unavailable or mismatched response, without fallback or retry. Three
matching state observations would remain state evidence only, with every
economic/predictive/original proof acceptance flag false. Mock tests
exercise both immutable archive domains, wrong branch/workflow or SHA,
tampering, unsupported or pruned historical state, malformed ABI, endpoint
refusal, cap accounting, pacing, journal faults, and mismatch including
late code result. No provider or BigQuery call performed.

### Correction: verified nested BigQuery schema
Use [trace-validator-only.sql](trace-validator-only.sql), not the
nonexecuted flat-column trace query embedded in the immutable E5h state
plan. The prior successful owner-mediated export used the nested
action/result fields with explicit lossless wei aliases and the
create/refund/self-destruct fields. This correction preserves those
exact aliases and replaces only the selected hash and block/time
predicates. The earlier two-transaction validator estimate was 6.23 GB;
the estimate for this new one-transaction predicate is **not verified**.
Use the query validator in the existing billing-disabled US sandbox;
set maximum bytes billed to 10 GiB, do not execute before separate
approval, and stop if the validator estimate exceeds the cap or fails.
No state plan, source, selected sample, acceptance, or runtime request
hash changed; no trace query was executed.
