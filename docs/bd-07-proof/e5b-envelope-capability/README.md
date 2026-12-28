# E5b: fixed two-transaction envelope capability (offline preparation)

Owner accepted only E4 scoped capture/replay and authorized **offline**
attribution preparation. E5a left all 7,636 economic-buyer rows unresolved.
E5b asks one narrow feasibility question: can the two existing independent
selected-receipt transactions later have their historical transaction
envelopes fetched and cross-checked without changing identity or
scope? **No provider request, new workflow, secret access, dispatch,
registration, live capability pass or buyer attribution is authorized.**
No prior E4/E5a data, frozen PEPE or original proof acceptance changed.

## Pinned, outcome-independent selection

Plan `capture` lineage is the owner-accepted E4 receipt SHA256
`512682fd0a33c844a1701b71fdc85078516ff54bedbaa80559d9291aaa0af9c9`
and exact archive capture/frame manifest and canonical event digests.
The existing E4 deterministic first V2/V3 swap selection, ordered by
block/transaction index/log index/hash, is reused, not resampled from
E5a "easy" observations or future outcomes. E5b plan SHA256:
`901cdb6499a66e4b321d586375adcec81bc5a0f84a8ef0936c106a99503ed059`.

| Protocol | Exact transaction | Block / transaction index / selected log |
|---|---|---|
| V2 | `0x96481f903ee41a73cef84b2cf9850962a5d1fbfd2697080f2de1555c5cc97de4` | 20,000,040 / 0 / 7 |
| V3 | `0x78375d1a7ccd732864754d11cc9c6c08556da0d934254a8c3285010b376c6b13` | 20,000,137 / 1 / 12 |

For each transaction the plan pins exact chain-1 block hash, transaction
index, protocol/pool, selected Swap log and event digests, normalized
header and receipt digests, and exact root/header/independent bulk/
primary selected receipt frame sequences, expanded and compressed SHA256.
V2 root frame 7, primary/independent header 16/1754, independent bulk
receipt 885 and primary selected receipt 1753. V3 root frame 11,
primary/independent header 75/1756, bulk 944 and primary selected receipt
1755. The offline anchor verifier rereads all 1,756 immutable frames,
checks the accepted archive manifest/lineage, re-decodes 48 pool records
and 7,636 swaps to prove selection and verifies both full selected
headers and both normalized selected receipts match independent results.
The exact re-derived report is committed beside this brief; anchor digest
`a4bd4d66600f8158d38ecf272ec29c294e740ae0d3a5d6f1351eb85c0f7a7a82`.
No old receipt, block or event evidence is reconstructed or changed.

## Proposed fixed method and budget (not permission to execute)

Exactly four serial JSON-RPC envelopes on the existing reviewed
Infura/Alchemy independent pair, no batch/retry/fallback or other
method: V2 primary + independent, then V3 primary + independent. Each
request is `eth_getTransactionByHash` with exactly one of the two
above hashes, exact ID 1–4. No live driver exists in this milestone.
No live eth_chainId is required for this proposed tiny scope: the
returned mined transaction must match the exact independently
corroborated chain-1 archived block hash/number/index and receipt;
a supplied contradictory chain ID is refused. That checks anchored
identity, not authenticity against an adversarial provider.

| Bound | Cap |
|---|---:|
| Logical RPC / HTTP envelopes | 4 / 4 |
| Infura requests / estimated credits | 2 / 160 |
| Alchemy requests / estimated billing CU / throughput CU | 2 / 40 / 40 |
| HTTP response / raw input calldata | 512 KiB / 128 KiB |
| Per-request / elapsed wall | 30 s / 180 s |
| Minimum spacing after preceding completion | Infura 1,500 ms / Alchemy 2,000 ms |
| Paid-provider budget | $0 |

Official [Infura method credit table](https://docs.infura.io/get-started/pricing/credit-cost/)
lists 80 credits per `eth_getTransactionByHash`.
[Alchemy's EVM costs](https://www.alchemy.com/docs/reference/compute-unit-costs)
list 20 CU for this method; its
[compute unit explanation](https://www.alchemy.com/docs/reference/compute-units)
states an unlisted throughput weight uses the billing CU amount.
These estimates are based on documented pricing, not an actual billing
statement, archive method response, account quota or guarantee of
availability on the owner's plans. Fresh free-only account confirmation,
sufficient unused quota and no paid overage are mandatory before
separate owner review/authorization of any actual probe. Failed
requests are accounted for conservatively; 429, payment/auth refusal,
unsupported method, invalid params, malformed/missing/null/pending
result, incompatible anchor, cap/time violation or provider field
mismatch blocks immediately, no retry or fallback.

## Exact envelope semantics and privacy boundary

Required fields: `hash`, `blockHash`, `blockNumber`,
`transactionIndex`, `from`, `to`, `type`, `input`, `nonce`,
`value`. Missing required field, pending/null transaction, unmined
block or unexpected historical index is failure. Explicit `to:null`
is valid contract-creation shape, not an invented zero address.
Address and hash hex letters are normalized lower-case, quantity
format is strict JSON-RPC hex (no leading zero padding), block/index
are safe integers, nonce is checked as uint64, value as uint256 and
stored as exact decimal string (not floating-point). Standard historical
type 0–3 is recognized; absent or unsupported type refuses rather than
assuming legacy. An optional supplied chain ID is checked against 1,
and its presence is explicit; absence never fabricates a provider
field. Actual field availability is not verified merely because the
method is documented; the [Alchemy response example](https://www.alchemy.com/docs/chains/ethereum/ethereum-api-endpoints/eth-get-transaction-by-hash)
does not itself demonstrate every required field.

Each mock response is validated against its exact anchored transaction,
mined block and index before comparing **all ten normalized fields**
between provider roles. Input must be even-length bytes, bounded and
compared exactly in memory; only digest, byte count and first four-byte
selector (if present) are retained in sanitized fixture result, not raw
calldata, arbitrary extra fields, error bodies, credentials or endpoints.
This is enough for identity/equality capability, not route decoding.
A future separate authorized evidence task could retain public on-chain
input bytes only if required for specific call semantics. No untrusted
provider error text is stored. From/to fields are claimed transaction
metadata, not independently reconstructed signatures; neither raw
transaction hash nor block receipt trie is cryptographically regenerated
from the compact envelopes.

Mock success requires four compliant requests and two exact matching
mock pairs, with no terminal failure. Output is always `fixtureOnly`,
`actualLiveCalls:0`, `liveCapabilityAccepted:false`,
`economicBuyerAccepted:false`, `economicBuyerClass:UNRESOLVED` and
null buyer. Original/repeated-live flags remain false. The fixture
assertions and re-derived archive anchors are not an actual method
probe. The evaluator consumes only explicit mock transcripts; no
transport, secrets, provider URL, network endpoint or real-capture
entrypoint is implemented.

## Why envelope agreement does not establish an economic buyer

A transaction originator can be a relayer, bundler, searcher, router
operator, aggregator, smart-account owner proxy or paymaster payer.
`to` is a top-level destination, not the terminal beneficiary. Nonce,
calldata selector, value and receipt logs alone do not prove who
controlled capital, ultimately kept the output asset or what internal
native/contract movements occurred. E5a's exact pool-side pairs are
Transfer-shaped log observations, not ownership or complete state
movement. Sender equality with a pool payer or output receipt is still
insufficient to upgrade DIRECT_ORIGINATOR or TRACED_ECONOMIC_RECIPIENT.

A later authority would require separately preregistered exact call/
trace semantics, independently corroborated internal native and token
flows and terminal net balance movement, contract/smart-account context,
verified relation between transaction actor, payer and ultimate asset
holder, quote-token/asset eligibility by canonical address, explicit
multi-hop/flash/aggregator ambiguity refusals and an independently
reviewed label corpus. Historical account code is not proof of
beneficial ownership. No outcome data or predictive inference.

**Material cost constraint:** Alchemy's
[official support article](https://support.alchemy.com/articles/8414803342-what-are-compute-units-cus-and-throughput-compute-units-cups)
states Debug API and Trace API methods require Pay-As-You-Go or
Enterprise and are not Free-plan methods. Therefore do not assume
free dual-provider traces, switch to a paid plan, query trace/debug
methods or substitute an unreviewed provider. Any eventual free/paid
trace capability would need a separate feasibility and owner decision;
this plan does not authorize either. No originator metadata or actual
transaction calldata has been fetched in E5b.

## Reproduction and fixture boundary

```bash
node --test test/unit/bd-07-buyer-envelope-capability-v1.test.js
node scripts/bd-07-proof/buyer-envelope-capability-v1.js \
  verify-anchors /path/to/exact-extracted-accepted-E4-archive
```

57 deterministic mock/anchor refusal assertions (424 combined standalone BD-07 fixtures passed) exercise the four-request plan,
matching bytes and exact large integer values, individual missing
fields, wrong receipt/header identities, null/pending/malformed
responses, unsupported type or method, wrong chain, odd/oversized
calldata, all inter-provider business-field mismatches, HTTP failures,
quota/pacing/deadline refusal, explicit contract creation shape,
incompatible archive refusal and exclusion of arbitrary provider
metadata. All mismatches fail closed. These tests use mock actor fields
and actual pinned transaction identities only; no mock actor field
is written as actual historical evidence.
