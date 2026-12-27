# Owner-accepted E4c scoped historical capture evidence

Owner direction: **Accept scoped E4 evidence only.** The accepted
milestone is one bounded live capture followed by deterministic offline
replays, not the original 10,000-block or staged repeated-live proof.
No merge of PR #83, new live calls, range expansion, predictive validity
or economic-buyer classification is authorized by this acceptance.

[Run 52180011204](https://github.com/ibis01/weaver/actions/runs/52180011204)
executed candidate `9da0ff915ccfc8b57fb00abe57f783294f93e592`, with
plan `a075acd8fa558a8ef92b83f5ba242847ba114172eb3b1772d8f0ba3fd86bd9cc`,
chain 1, blocks 20,000,000–20,000,999. The
[exact artifact ZIP](https://github.com/ibis01/weaver/actions/runs/52180011204/artifacts/18006627103)
has 38,479,287 bytes and SHA256
`a2888f4f8ed01fcc3fe9a41024b288c0657a79ee52ad390c4ce0585f35ef7580`.
A verified exact ZIP is retained separately by the owner. This folder
contains verbatim compact original members and the outer checksum
inventory, not the large frame payloads or the full raw archive.
The new `owner-accepted-receipt.json` separately binds scope, original
source bytes, independently validated counters and the approval.
Original manifolds and false acceptance flags are **not rewritten**.

All 1,756 reserved, issued and retained logical requests were HTTP 200
and successful, zero range splits/retries. 884 primary Infura and 872
independent Alchemy attempts consumed estimated 72,395 credits, 17,420
billing CU and 434,065 throughput CU; caps 2,000/510,000/40,000/1,000,000
remain satisfied. 244 logical calls were unused. Owner free-tier
confirmation and zero paid budget are recorded; actual billing is not
independently verified. Completion was 53m56.390s within the 100-minute
wall limit. Observed rolling peak 255 primary/2,500 independent,
minimum response-anchored spacing 1,500/2,000ms.

48 distinct pools (44 V2, 4 V3), 7,636 unique swap events (7,212 V2,
424 V3) across 7,035 unique transactions and 868 swap-containing
blocks. All 868 independent bulk receipt responses reconciled
131,559 receipts and 512,322 logs to the primary block headers and
every target swap log; both selected per-protocol receipts and selected
headers matched. Primary headers cover 870 observed blocks.
46/48 factory logs independently matched where bulk receipts were
captured. The two factory-only blocks 20,000,036 and 20,000,182 were
primary-header checked but not independently bulk-receipt checked.

The independent audit verified ZIP SHA/CRC, all 1,767 member checksums,
all 1,756 compressed and expanded frame hashes, all three journal phases,
complete target log equality and exact per-block transaction/log order
via a separate Python reimplementation. A fresh exact-source offline
clean replay and a fresh exact-source resume both matched the original
clean1/clean2/resume bytes and all event/pool/coverage/header digests.
Workflow interruption exit 10 and checkpoint cursor 878 were retained,
with prefix revalidated in a fresh disk index. Raw frames 392,414,871
bytes, compressed 34,828,463 bytes, frame journal 562,129 bytes,
transport journal 2,054,347 bytes. E3 prior partial event/pool/header
digests match, but that is not independent repeated-live acceptance.

**Limitations:** provider log-query scope covers only pools discovered
inside the fixed range; it is not all Ethereum pools, all swaps or
independent log-query coverage of all 1,000 blocks. Complete independent
receipts verify observed swap blocks and the target event set, not
omitted entire blocks or cryptographic reconstruction of receipt roots.
A Swap log is not an economic buy, a wallet identity, a resolved outcome
or a trading recommendation. Sanitized receipts and hash-only
transaction headers omit originator/call-graph/native transfer evidence.
Original full, staged, E3 and frozen PEPE evidence remain unaccepted or
unchanged as appropriate. The original replay manifest's
`liveCaptureAccepted:false` and original proof flags stay immutable.
