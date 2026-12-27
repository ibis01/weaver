# BD-07 representative group-width capability, proposed registration only

## Exact fixed sample and provenance

This is the last planned small method capability check before separately
reviewing the guarded E3 capture transport. No live requests during
engineering and no subsequent probe without a genuinely new blocker.
Registration and explicit owner exact-SHA dispatch approval are separate.
Main and ordinary pushes cannot execute this workflow. No modification
of PR #83, E0/E2, the original/staged proof, PEPE or runtime.

The prior blocked stage archive is GitHub run 52148439486, artifact
17991836630, SHA256
`ab836219f5cd6accd1afc89f9e5ee397af8e490e4828cbd769b466acc784f60b`.
Its exact `clean-1-checkpoint.json` SHA256 is
`f27ccd9c3ed97e59d3ab226fd606fdf63abebb1060c3106b40c6dadf9b91cda9`
and pool registry/canonical pool digest
`b87f47ef174da746cc1eaf2a2b51ee2f62a039b9c521a9ede68af11906c3ce1f`.
There are 48 discovered pools, exactly 44 V2 and 4 V3; V2 creation
counts per deterministic 250-block window were 15/10/10/9. The final
250-block window therefore has maximum eligible V2 group width: all
44 addresses. Select it solely by fixed terminal window, not event
abundance. Extract the exact V2 registry addresses and creation blocks
from checkpoint, sort ascending by address, first and last 22 halves.
Both the original archive and checkpoint are retained on PR #83; no
need to copy its entire data to main. The pinned derived JSON manifest
`bd07-group-width-capability-plan-v1.json` SHA256
`0e32027c2f6bc0597a03a6b3ce49b40eff116bb312c075847561855754938cb8`
was independently derived from those exact bytes. It is loaded only
if that hash matches, with no user-editable sample input.

Scope: Ethereum chain 1, 20,000,750–20,000,999 inclusive, fixed V2
Swap topic and exact 44 addresses. Exactly four calls, all Infura:

| # | logical method | scope | estimated credits |
|---|---|---|---:|
|1|eth_chainId|Ethereum mainnet|5|
|2|eth_getLogs|all 44 addresses|255|
|3|eth_getLogs|first 22 addresses|255|
|4|eth_getLogs|last 22 addresses|255|

Hard ceiling **4 logical calls / 4 HTTP envelopes / 770 estimated
Infura credits / $0 paid**. No retries, splitting, batch, fallback,
alternate window or provider. Response-anchored monotonic spacing
>=2.5 s; 30-second per-call timeout; 16 MiB streamed response cap.
Rate limit, unsupported method, malformed result, genuine range
limit or payment/auth refusal stops. The exact fixed branch and SHA
and owner free plan confirmation/no paid overages are required.
The secret is only supplied to the workflow execution step and not
serialized; sanitized artifact contains no URL, response body or
arbitrary error messages. Estimated credits are not an independent
billing measurement.

## Acceptance and limitations

All four calls must verify HTTP 200 and exact JSON-RPC envelope, chain
1, V2 Swap event ABI, unremoved logs, address/creation/block scope,
unique event and block-log identities, internally consistent block
and transaction positions. Full grouped result and both halves must
be nonempty and individually below the documented 10,000-result cap.
Canonical full set must equal canonical union of both halves exactly,
regardless of response ordering. Report counts, digests, observed
distinct transaction/block counts and exact attempt telemetry.

This verifies that the configured Infura endpoint handles the actual
representative group width on **one** fixed 250-block window. It is
not independent full-coverage verification, a test of arbitrary
64-address requests, a new sample of buyer events, a successful
capture or receipt proof. The E1 dual-provider 134-receipt capability
remains distinct; original and staged historical proofs remain
BLOCKED. If this one group check fails, report precise blocker; do
not change the scope to manufacture a pass. No live collector is
authorized here.

## E3 1,000-block acquisition feasibility (offline estimate)

E1's exact one-block capability confirms Infura grouped logs and
Alchemy complete receipt method on the fixed E1 sample only. The
prior stage artifact already establishes 48 pools, 47 creation
blocks, 445 verified partial V2 rows, 360 distinct swap transactions,
146 observed swap-bearing blocks, 182 creation-or-event-block union
and at least 42 incomplete pools. Actual final volume is unknown.

For E0/E2 one-capture planning (no re-fetch across offline replay),
define:
- Q = all attempted pool log queries (including extra split parents
  and children); initial root count 8 from 4 windows × V2/V3.
- H = distinct creation/swap blocks needing primary headers, >=182
  from existing partial archive, <=1,000 if consistent historical data.
- B = distinct swap-bearing blocks needing independent bulk receipts,
  >=146 from partial archive, <=H.
- k = distinct selected protocol independent headers (1 or 2).
- Baseline logical calls = 8 + Q + H + B + k, including two chain IDs,
  two finalized headers, two factory root logs and two primary selected
  transaction receipts. Actual factory splits or any additional
  attempts add to that count. Initial known-work bound **345–346**,
  not a forecast of final cardinality or a completed proof. At
  Q=8,H=1,000,B=1,000,k=2 the baseline is **2,018**, exceeding
  the hard 2,000 even before factory splits. Under those Q/k values,
  H+B must be <=1,982. Every binary split adds two attempted log calls
  and 510 estimated Infura credits. No adaptive scope shrink.

Approximate documented costs before extra factory splits:
- Infura = 755 + 255Q + 80H credits: at known lower bound Q=8,H=182,
  17,355 credits; at H=1,000, 82,795. Cap 510,000.
- Alchemy billing = 20(1+B+k): with B=146,k=2, 2,980; at B=1,000,
  20,060. Cap 40,000.
- Alchemy throughput weights = 25 + 500B + 20k: 73,065 at B=146,k=2,
  500,065 at B=1,000,k=2. Cap 1,000,000.
- These ceilings are below nominal documented account daily/monthly
  free limits if sufficient unused quota exists, but provider credits
  are account-shared and **the logical 2,000-call ceiling is the real
  binding risk**. Known partial bound leaves ~1,654 logical calls,
  actual remainder may consume all of them. No guaranteed fit.
- At the planned E2 response-anchored minima (1.5 s Infura, 2 s
  Alchemy), 346 calls require at least roughly ten minutes, and 2,000
  calls could require ~50–67 minutes plus provider latency; eventual
  live workflow needs explicit wall timeout and fail-closed admission,
  not repeated re-runs.

E3 must reserve all discovered mandatory work after each leaf, including
pending shards, headers for every observed creation/swap block,
all independent bulk receipts for every observed swap block,
selected protocol transaction receipts and independent headers,
plus split attempts and separate logical/weighted/byte/time limits.
Use the deterministic E2 offline fixture contract, with separately
reviewed hosted transport, exact SHA/free-tier guard, streaming
bounds, sanitized manifest, immutable capture and three offline
replays. Never equate replay of a single capture with independent
live multi-replay or mark the frozen original proof accepted.

Provider references: [Infura getLogs](https://docs.infura.io/reference/ethereum/json-rpc-methods/eth_getlogs/),
[credit costs](https://docs.infura.io/get-started/pricing/credit-cost/),
[free plan](https://docs.infura.io/get-started/pricing/),
[Alchemy block receipt pricing](https://www.alchemy.com/docs/chains/ethereum/ethereum-api-endpoints/eth-get-block-receipts),
[throughput](https://www.alchemy.com/docs/reference/throughput).
The current docs were checked during E1 preparation; no new provider
API was contacted.
