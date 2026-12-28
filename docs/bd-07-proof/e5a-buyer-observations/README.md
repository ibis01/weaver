# E5a: offline transfer-observation and buyer-attribution readiness

This is a distinct offline milestone after the owner-accepted E4c
bounded capture/replay. It is **not** an economic-buyer dataset,
research gate or predictive validation. E4's exact source/archive and
owner acceptance receipt are immutable; original full/staged/repeated
live proof and frozen PEPE artifacts remain unchanged. No RPC, provider
credentials, new capture, scope change, production wiring or PR merge.

## What E4 actually retained

- Chain 1, leading blocks 20,000,000–20,000,999. 48 pools **created in
  this interval**; 7,636 independently receipt-matched Swap events in
  7,035 transactions and 868 observed swap-containing blocks. The exact
  fixed scope is not all pools, all transactions or all buys.
- Receipt shape: transaction hash/index, block number/hash, success
  status and sanitized logs. Primary headers retain number/hash,
  parent hash, timestamp, receipt root and transaction **hashes only**.
  No transaction `from`, `to`, input/calldata, value, native ETH
  transfers, execution call tree, internal account movement,
  historical code/account type, actual token balance changes, account
  control/beneficial ownership or independent address labeling.
- V2/V3 Swap `sender` and `to/recipient` are protocol-event roles.
  They are not the transaction originator or ultimate buyer; router,
  callback, smart-wallet, aggregator, vault, custody, account
  abstraction, flash swap, multi-hop and searcher activity can differ.
- A Transfer-shaped log is a log observation, not proof of actual
  fungible-token balance or ownership; the same signature can be used
  by NFT or nonstandard contracts. No token symbol/name, human address
  inference, coin decimals or quote-token preference is invented.

## Executed observational audit

`scripts/bd-07-proof/buyer-transfer-observation-v1.js` opens only the
exact E4 completed guarded archive bound to owner receipt SHA256
`512682fd0a33c844a1701b71fdc85078516ff54bedbaa80559d9291aaa0af9c9`.
It reads all 1,756 bounded immutable frames, revalidates hashes and
receipt/header identity, re-decodes factory and swap logs using exact
V2/V3 semantics, requires the exact target-event/transaction/block
denominators and refuses unknown archives or output overwrite. Header
transaction index has a 200,000 hash limit; unique pool/event/tx/header/
bulk bounds equal accepted capture counts. One bounded block receipt
frame at a time. Row limit 128 KiB, output 32 MiB; 128 observed
candidates per side; overflow fails rather than silently truncating.

For every target Swap log, decode only a simple one-input/opposite
output flow (V2 unsigned amounts, V3 opposite signed deltas).
Use same-transaction Transfer-shaped logs where the exact token
contract/address and pool endpoint match inflow/outflow. A well-formed
shape requires three topics, exact padded address words and a
32-byte unsigned raw value; same-sign or malformed data, multi-input/
output, ambiguous candidate sets, fee/mismatch, shared transfer and
zero endpoint are explicit observations or refusals. Transfer candidates
are never chosen across transactions. A single exact pair is merely a
unique observed pair of pool-side log endpoints and raw amounts, not
causal-route proof. A candidate reused by another target leg is marked
shared, never double-counted as an attributable buy.

Every output row preserves chain/block/hash/timestamp/transaction/index/
log identity, protocol/pool/exact token addresses, raw amount direction,
Swap event roles, all relevant candidate Transfer log identities,
raw amounts, exact-match/shared/zero flags and normalized log hash,
root/primary-header/independent-bulk frame sequence and hashes,
normalized receipt hash, archive capture digest and explicit
`economicBuyerAddress:null`, `economicBuyerClass:UNRESOLVED`,
`economicBuyerAccepted:false`, `outcomeResolved:false`.
All data are from the immutable E4 frames. A well-formed row does not
change buyer classification. Unrelated receipt logs remain available
in the original archive; not copied as additional buys.

Repeated deterministic full offline passes over the actual archive (including an explicit no-fetch guard) produced
identical 7,636-row JSONL bytes and summary:

| Observation class (mutually exclusive) | V2 | V3 | Total |
|---|---:|---:|---:|
| Exact unique pool Transfer pair | 5,861 | 417 | 6,278 |
| Ambiguous pool Transfer observations | 1,160 | 7 | 1,167 |
| Raw amount mismatch | 188 | 0 | 188 |
| Shared across target legs | 2 | 0 | 2 |
| No simple directional pool flow | 1 | 0 | 1 |
| Total | 7,212 | 424 | 7,636 |

All 7,636 rows remain UNRESOLVED economically; **zero** direct,
traced or intermediary labels approved. 6,278 / 7,636 = ~82.22%
exact unique *log-pair observations*, not attribution precision or
verified buyers. 427 transactions have multiple target swap legs,
maximum 13. First and last observed target events at block 20,000,040
(2024-06-01 22:44:47 UTC) and 20,000,999 (2024-06-02 01:57:11 UTC),
using observed header timestamps, not retrieval time. 131,794 observed
primary header transaction hashes (including two factory-only blocks)
are not the swap-event denominator. The exact output is 28,801,749
bytes SHA256
`2d0f25b425446c0d3899b8e5b52758cea334268f8315e98b9222d7ae38a3d31a`,
retained separately by the owner; compact audited summary committed
here, not the address-level 28MB output. 12 deterministic adversarial
fixtures cover valid V2/V3, direct-looking roles, shared routes,
ambiguous/exact/mismatch/missing/nonstandard transfer logs, zero
endpoint, tampered decode/root, duplicate/failed receipts, caps and
permutations and incompatible fixture-archive refusal; all 367 standalone BD-07
fixtures passed. Reproduction (local exact extracted archive; output
must not exist):

```bash
node --test test/unit/bd-07-buyer-transfer-observation-v1.test.js
node scripts/bd-07-proof/buyer-transfer-observation-v1.js \
  /path/to/exact-extracted-e4-archive /path/to/new-observations.jsonl
```

## Proposed later E5b attribution authority — not authorized to collect

Freeze a separate eligibility contract before any buyer labeling.
Denominators must distinguish observed swap legs, unique transactions,
exact quote-to-target acquisition events, candidate actors and resolved
buyers; retain ambiguous/unresolved rows rather than choosing only
easy swaps or outcomes. Use verified chain+contract identity and
preregistered quote-token addresses (no symbol/name inference).
Determine one economic acquisition event per attributable actor/target/
transaction, avoiding hop duplication; use raw quantities and separately
verified units/decimals. Require reproducible evidence, no lookahead,
and auditable refusal reason per event. Existing frozen PEPE gate's
labels are not changed by this proposal.

- DIRECT_ORIGINATOR: verified transaction originator and independently
  corroborated actual payer/ultimate retained target asset evidence;
  direct-looking event roles alone are insufficient. Contract wallet/
  sponsorship, delegations, native wrapping, fee transfers, and
  multiple routes require explicit semantics.
- TRACED_ECONOMIC_RECIPIENT: corroborated ordered trace/transfer flow,
  conservation and terminal retained asset evidence with a verified
  actor relation, no ambiguous split, custodial or downstream ownership
  uncertainty. Do not infer a beneficial owner from terminal address.
- INTERMEDIARY: explicit verified intermediary role from call/trace/
  protocol evidence, not merely a contract or Swap sender. Exclude
  from economic-buyer counts; distinct from UNKNOWN.
- UNRESOLVED: missing originator, trace, actor/ownership, standard/
  balance movement, quote eligibility, exact identity or corroboration;
  also any ambiguous route, multiple candidates, incompatible values,
  missing coverage or inadequate evidence. Missing data never becomes
  absence, zero, safe risk or a positive buyer label.

Minimal future approved capability sample could preserve only the
two existing E4 deterministic selected transactions (V2
`0x96481f903ee41a73cef84b2cf9850962a5d1fbfd2697080f2de1555c5cc97de4`,
V3 `0x78375d1a7ccd732864754d11cc9c6c08556da0d934254a8c3285010b376c6b13`),
one per protocol with exact transaction/block/hash/index/originator/
destination/value/input and independent corroboration of those fields.
That is a method availability check only; still no buyer label. After
preregistering and testing actual attribution rules with deterministic
adversarial fixtures, the minimum additional fields for difficult cases
could include authenticated historical call/native/token state evidence,
verified swap/route semantics, account-code context, independently
cross-checked token net movement and explicitly justified actor ownership
relation. Historical code alone does not prove ownership or distinguish
all smart accounts. Trace availability/cost/correctness must be
separately verified; no speculative provider call is authorized here.

For eventual whole-denominator metadata, full transaction block bodies
for the 868 already observed swap blocks may reduce logical request count
relative to 7,035 separate transaction lookups. Full block payload size,
provider method cost and independent corroboration budget remain unknown;
do not assume fit, silently substitute a provider, increase cap, choose
successful rows or launch this plan. Scope, methods, free-only costs,
request ceilings, acceptance and exact SHA need a distinct owner-reviewed
preregistration. Outcome windows after observed buys, controls,
resolution, and out-of-sample validation are later evidence gates; no
current outcome observations exist here and no predictive claim follows.
