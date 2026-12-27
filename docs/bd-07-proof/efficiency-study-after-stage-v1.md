# BD-07E — Offline evidence-efficiency design, proposed only

Both the original 10,000-block proof and the fixed leading-prefix stage
remain **BLOCKED**. The [original admission result](run-52144713072-full-proof-diagnostic.md)
and [stage result](run-52148439486-stage-diagnostic.md) determine this
engineering study. Neither is a successful proof. No live RPC calls,
provider substitution, scope change, paid calls, collector implementation
or revised acceptance criterion is authorized by this document.

## 1. What the partial evidence actually tells us

The independently verified stage ZIP contains 445 primary-receipt-validated
V2 swap events from the first six pools, 360 distinct transactions across
146 blocks, 48 discovered pools in 47 creation blocks, and 182 distinct
creation/event blocks together. These are observed counts, not estimates
for the remaining 42 incompletely scanned pools, V3 events or the original
range. The admission receipt includes the seventh pool's queried but not
receipt-validated logs: 441 known tx identities and 186 observed blocks;
do not count those as accepted events.

Offline grouping of the 360 distinct accepted transactions by block
(from the exact archived checkpoint) yielded this distribution:

| Unique relevant transactions per block | Number of blocks |
|---:|---:|
| 1 | 75 |
| 2 | 31 |
| 3 | 18 |
| 4 | 11 |
| 5 | 3 |
| 7 | 1 |
| 9 | 1 |
| 10 | 2 |
| 13 | 1 |
| 15 | 1 |
| 18 | 1 |
| 28 | 1 |

Mean 2.47, median one, max 28; no representative sampling claim. Receipt
calls dominated the actual 371-call stage attempt (360/371). Optimizing
only two factory logs or individual pool queries cannot remove this
fundamental receipt cost.

## 2. Provider constraints and distinct accounting units

Official documentation checked 2026-12-27:

- [Infura Ethereum eth_getLogs](https://docs.infura.io/reference/ethereum/json-rpc-methods/eth_getlogs/)
  supports address lists; 255 credits per call, 5,000 filter parameters,
  10,000 results and 10-second query-duration constraint. These are
  documented limits, not verified capacity for our account or workload.
  [Infura Ethereum credit costs](https://docs.infura.io/get-started/pricing/credit-cost/)
  list eth_getTransactionReceipt=80, eth_getBlockByNumber=80,
  eth_getBlockReceipts=1,000. I could verify the Ethereum method price
  table, but not an accessible specific Infura Ethereum mainnet
  eth_getBlockReceipts endpoint page or actual free-tier availability.
  Do not infer from another chain's endpoint example.
- [Infura pricing](https://docs.infura.io/get-started/pricing/) lists
  3 million daily free credits and 500 credits/s. A 1,000-credit
  method exceeds the published one-second rate; a 2-second average
  spacing alone does not prove provider admission of an oversized
  individual call. A separate future capability check would be required
  before selecting this method. The existing full-proof cost ceiling
  510,000 and method allowlist cannot silently accommodate it.
- [Alchemy Ethereum eth_getBlockReceipts](https://www.alchemy.com/docs/chains/ethereum/ethereum-api-endpoints/eth-get-block-receipts)
  documents a block number/hash returning its receipt array; [CU costs](https://www.alchemy.com/docs/reference/compute-unit-costs)
  list 20 billed / 500 throughput CUs per block receipt request versus
  20 billed / 20 throughput per transaction receipt. The
  [free plan](https://www.alchemy.com/pricing) lists 30 million monthly
  CUs; [throughput](https://www.alchemy.com/docs/reference/throughput)
  at 300 CU/s over a 10s rolling window. Sustained 500-CU block calls
  every 1.5s require ~333 CU/s, over published free average. A conservative
  proposed ≥2s per block receipt start (≤250 average, 5 × 500 CUs per
  10s) and an account-wide weighted limiter with unused quota/headroom
  are necessary; not a guarantee. Existing 240-CU crosscheck-only cap
  and receipt-method allowlist would require a new explicit approved plan.
  Alchemy [eth_getLogs](https://www.alchemy.com/docs/chains/ethereum/ethereum-api-endpoints/eth-get-logs)
  free limit is ten Ethereum blocks; leave broad-range discovery/log
  collection with Infura in this design proposal.
- JSON-RPC HTTP batch is transport aggregation, **not fewer logical
  calls**. Infura [pricing](https://docs.infura.io/get-started/pricing/)
  counts every inner call and also the batch itself for credit usage;
  Alchemy [CU table](https://www.alchemy.com/docs/reference/compute-unit-costs)
  counts each method's weight and [batch guidance](https://www.alchemy.com/docs/reference/batch-requests)
  warns of reordered responses and partial JSON-RPC failures even with
  HTTP 200. Track logical issued method attempts, separate HTTP
  envelopes, per-provider weighted credits/CUs, throughput units,
  retries, errors and response bytes. An outer HTTP batch containing
  100 requests must debit at least 100 logical attempts before issue.
  Unknown/missing/duplicate response IDs or mixed failures cannot
  synthesize completed work. Avoid HTTP batching in the first milestone;
  one genuinely multi-address getLogs query or block-receipt RPC is one
  logical call, while batching multiple getLogs objects is not.

### Cost/request comparison on observed 360 transactions only

| Receipt strategy | logical receipt calls | estimated billing/load |
|---|---:|---:|
| Infura per transaction | 360 | 28,800 credits |
| Infura per block | 146 | 146,000 credits |
| Infura credit-minimizing hybrid (block only ≥13 tx/block) | 290 | 26,880 credits |
| Alchemy per transaction | 360 | 7,200 bill / 7,200 throughput CU |
| Alchemy per block | 146 | 2,920 bill / 73,000 throughput CU |

Infura cost break-even: 12.5 receipts per block, so only four observed
blocks have ≥13 relevant transactions. Hybrid saves 70 logical calls
and 1,920 estimated credits, but bulk-method availability/rate
admission is unknown. All-block Infura saves 214 calls but costs 5.07×
the credits. Alchemy block receipts save the same 214 calls and
4,280 billing CU relative to per-transaction, but cost >10× throughput
CU, so a load-aware design is essential. These are receipt-only
counterfactuals on actual partial density, not full-stage time/cost or
provider confirmations. Alchemy throughput weight is not billing cost.

## 3. Can the original independent live multi-replay contract fit 2,000?

The original scanner already proved at least P=605 discovered pools and
Hcreation=593 unique creation blocks in its fixed 10k range, failing at
3,614 lower bound before swaps. The stage observed 146 distinct
swap-bearing blocks with primary receipt-validated rows, all in that
same original range. If the historical evidence remains consistent
(same chain/factory registry and canonical historical blocks), these
blocks must be addressed in every complete original replay.

Even a hypothetical perfect batching query that covers every pool and
one block-receipt query per swap-bearing block needs separate canonical
header retrieval for at least the 593 creation blocks and receipt
retrieval for at least 146 observed swap blocks in each of three
complete scans. Receipt arrays do not supply the header's parent hash
or transaction list needed for independent header/receipt consistency.
Conservatively ignoring *all* pool-log queries, extra swap header blocks,
extra swaps, address/range splits, retries and interrupted overlap:
`20 + 3(593 + 146) = 2,237` logical calls. The 20 prior baseline is
eight factory, six chain/finality and six independent protocol receipt
calls. Even idealizing factory query merging and omitting this overhead
entirely, `3(593+146)=2,217 >2,000`. Thus broker/HTTP batching or bulk
receipts cannot rescue the original live triple replay within the same
ceiling while retaining distinct live canonical header/receipt evidence.
This conclusion is about the documented single-block methods and
observed consistent evidence; it is not a provider-capacity test or a
claim that all possible acquisition protocols are impossible. Do not
silently reclassify cached/offline replay as independent live reads.

The partial 1k stage alone has H=182/B=146 accepted-prefix observations.
With an optimistic two grouped pool-log requests per replay,
`20+3(2+182+146)=1,010`. This leaves mathematical headroom only for
the partial observations; 42 incomplete pools and V3 evidence remain
unobserved. It does not establish feasibility of a second 1k run.
The actual stage failure already used the preregistered budget formula
and remains BLOCKED. No new interval, post hoc event selection or rerun.

## 4. Recommended distinct architecture: capture once, replay offline

**New proposed evidence target, separate from BD-07 original acceptance.**
Capture immutable historical evidence once from Infura logs/headers and
an independently operated Alchemy receipt source. Then perform clean-1,
clean-2, deterministic interruption/resume and digest equality offline
on the same immutable content-addressed capture. This validates
deterministic extraction, replay and coverage bookkeeping, not
repeatability of fresh live provider reads. The original live
multi-replay, original full proof and stage remain BLOCKED even if this
new gate later passes. No generalized economic buyer classification,
outcomes or predictive performance is established.

### Candidate acquisition/coverage plan — offline design only

1. For the eventual original-range research target, preregister the full 20,000,000–20,009,999 chain 1 interval; the first separate offline proof preparation uses the same owner-approved leading 1,000-block stage, as documented in the [E0 contract](capture-replay-contract-v1.md),
   same factories, newly discovered pools only and exact versioned
   method/provider/cost rules, without choosing pools on outcomes.
   Count primary and independent chain/finality checks and factory
   discovery first. A later live run requires fresh owner approval,
   documented free-only quota headroom and a bounded capability check
   for the currently unverified Alchemy bulk-receipt and multi-address
   log methods; do not access new credentials or run these in this
   milestone.
2. Use deterministic protocol-specific address groups (illustrative
   group size 64, not a proven provider limit) and contiguous bounded
   block shards. For each pool, expected interval is
   max(rangeStart, creationBlock)–rangeEnd. Map every successful
   group/range shard to the intersection of each member interval.
   Address/topic/range are explicitly checked per log; no cross-topic
   or unknown-pool logs admitted, precreation event contradictions
   fail closed. Split address group or block range deterministically
   only on documented result/duration/range constraints; cap-sized
   responses conservatively split. Children must partition the parent's
   applicable coverage without gaps. A valid empty response receipts
   empty coverage for each applicable member; provider refusal,
   malformed envelope, timeout or missing shard remains UNKNOWN.
   Maintain exact stable event IDs chainId/txHash/logIndex; identical
   duplicate observations may deduplicate, conflicting duplicates fail.
   Never substitute a successful sibling for failed coverage.
3. For each distinct observed creation/event block, fetch primary
   canonical block header with ordered transaction hashes (false/full
   objects not needed). Validate number/hash, parent hash on adjacent
   observed blocks, stable hash against pool creation and every log,
   unique ordered transaction identities. Obtain complete block receipt
   array once for each swap-bearing block from Alchemy by explicit
   block identity. Require receipt count equal to header tx count,
   one exact transaction hash/index per header entry, consistent
   block number/hash, valid receipt status/type and logs array, unique
   log indexes with exact tx/index/block references. Every admitted
   swap log must match exact address/topics/data/logIndex in a successful
   receipt, and every matching in-scope receipt swap log in observed
   blocks must be represented, so missing/contradictory logs fail.
   Never silently accept null/partial receipt arrays. The existing
   checkpoint contains decoded rows and verification counters, not
   all original raw receipt bodies; it cannot be upgraded into this
   complete capture. Do not claim cryptographic receipt-root proof
   unless independently implemented/verified; range coverage remains
   dependent on valid range-log responses, and omitted entire blocks
   are not disproved by receipts for observed blocks.
4. Retain explicit independent corroboration: choose one V2 and one
   V3 canonical swap deterministically after validated capture and
   fetch individual receipt from Infura, compare to Alchemy bulk
   receipt and exact event; crosscheck the selected canonical block
   headers with Alchemy. This is a one-capture cross-provider check,
   not six new independent live checks across replays. A mismatch or
   missing protocol blocks new acceptance.
5. A conservative idealized acquisition floor with primary/secondary
   chain+finalized (4), factory queries (2), grouped pool-log shard
   calls Q, H primary observed headers, B Alchemy receipt blocks, two
   selected individual receipts, k distinct selected secondary headers
   (1 or 2) is `N_capture = 8+Q+H+B+k` before failures/splits.
   With original known H≥593/B≥146, Q≥2/k≥1, lower bound ≥750.
   This is not a full-range forecast; actual H/B/Q could exceed 2,000.
   Separate hard cumulative logical budget, HTTP envelope counter and
   conservative weighted provider budgets must be preregistered
   before live acquisition. Proposed first cap remains 2,000 only
   if owner agrees to this distinct evidence design. Admission must
   reserve minimum future necessary work after discovery and gradually
   update with actual observed counts, including attempts already
   consumed; fail closed if impossible, never lower range or gates.
   Do not reuse current 510,000/240 estimates with new methods without
   new owner-reviewed quotas/cost model. Estimate per-method worst
   case before issuing each request, don't trust provider dashboard
   quotas as billing receipts.
6. Store content-addressed, immutable sanitized evidence: exact method,
   public parameters, provider role, request/response ID, HTTP status,
   raw response bytes or losslessly preserved canonical form with
   explicit format+SHA, ordered transaction inventory, block headers,
   complete receipts, log shards, per-pool coverage, failures and
   durable logical/cost ledger. No credential URLs, secret values,
   raw exception text or untrusted artifact instructions. Append and
   fsync atomically; checkpoint binds scope, method cost revision,
   capture manifest hash and cursor. Never advance across unresolved
   shards. Sealed manifest must prove all required scopes complete
   before deterministic offline replay. Replays run with fetch
   forbidden, read same immutable capture independently, decode
   exact BigInts, compare canonical event/pool/coverage/header digests;
   intentional exit 10 + durable checkpoint/resume same capture hash.
   Separate status from original proof, e.g. CAPTURE_REPLAY_VERIFIED
   (originalFullProofAccepted:false), or BLOCKED. An incomplete
   capture is not offline replay acceptance.

## 5. One recommended next engineering milestone — offline ONLY

**BD-07E0: deterministic acquisition planner + immutable evidence
contract differential fixtures.** No network method activation, live
workflow registration, new provider amendment/credentials access or
collector rollout. The owner subsequently authorized the isolated
[offline E0 fixture contract](capture-replay-contract-v1.md);
this research study itself does not authorize any live implementation. After owner design
review, implementation should be separate from all existing immutable
proof entrypoints and use mock transports only.

Deliverables and exit criteria:

- Pure planner that builds protocol/address/range shards, conservatively
  accounts for per-pool creation boundaries, canonical coverage
  partition, request/cost/throughput ledger, hard cap, minimum future
  required work and deterministic split ordering. Report estimated
  logical and HTTP metrics separately.
- Independent single-address reference fixture scanner vs optimized
  grouped scanner using same supplied synthetic evidence (sparse,
  dense, mixed protocol, staggered creation, boundary blocks, empty
  valid responses, result cap). Identical exact event/pool/header and
  canonical per-pool coverage digests; no duplicates/gaps, no new
  fields generated from missing data.
- Mock canonical header/complete block-receipt adapter, exact
  receipt/log match in both directions, count/index/order/identity,
  status/quantity validation. Adversarial wrong hash/chain/index,
  missing/extra/duplicate receipt, malformed/non-object/partial
  response, contradictory payload or empty receipt list for nonempty
  block, omitted/malformed logs, precreation/cross-scope logs, reorg,
  duplicate conflicting ID and independent provider mismatch must
  block; 429/timeout never interpreted as zero.
- Immutable envelope/content digest and coverage receipts, invalid
  or tampered capture rejection, deterministic offline clean-1/2 and
  interruption=10/recovery equality with fetch hard-disabled.
  Tests must prove a batch of N objects spends N logical calls
  before transmission, reordered/partial batch cannot fabricate
  completion, restarts cannot reset budgets, 2,001st logical call
  rejected, weighted throughput and cost refusal. Do not use HTTP
  batching to hide cap consumption.
- Offline benchmark on the exact archived partial checkpoint row
  shapes and per-block grouping above: reproduce 360/146 counts,
  median=1, max=28, 28,800/146,000/26,880 Infura and 7,200/2,920
  Alchemy billing estimates, 7,200/73,000 throughput. These are
  archived-row planner checks, not independent receipt proof.
  Compare candidate logical costs to exact original lower bounds;
  document no full-range feasibility guarantee. Preserve all existing
  CI/offline fixtures, prior evidence and original scopes.
- Stop after reviewed diff, deterministic benchmark, genuine
  security/CI evidence. No paid APIs, no live request, no new scope,
  no merge/dispatch. Future bounded method-capability test and
  capture preregistration require separate owner approval; no automatic
  retry or interval selection if evidence remains insufficient.
