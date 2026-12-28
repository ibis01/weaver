# BD-07E2 bounded acquisition adapter — fixture-only review

## Evidence provenance and scope boundary

Archive of [method capability run 52155712477](https://github.com/ibis01/weaver/actions/runs/52155712477),
exact reviewed branch SHA `cbc85b41e7b19216aeb4e10f8ee4e85b31c5eb4e`,
GitHub artifact 17994960113:

- `method-capability-evidence/run-52155712477/method-capability.zip`:
  exact GitHub archive SHA256
  `e267d9832600f7447b745dfa36c93e8e9910a43c75cd981be9d2bae45f20dfa2`.
- `method-capability-evidence/run-52155712477/method-capability-v1.json`:
  exact unmodified extracted receipt SHA256
  `220f50c885f7f9c3dcdbf08f1d497e58b93ebb89accd30c5ff86e8c1260ccf3f`.
- Eight HTTP200 calls, all verified, 2,501–2,503 ms response-anchored spacing;
  Infura 850 estimated credits, Alchemy 40 estimated billing / 525 throughput
  CU. Free-tier owner confirmation; independent billing not verified.
- Ethereum chain 1, fixed block 20,000,000. WETH previous evidence count 36
  and digest matched, USDC count 3. Grouped logs = individual union =
  independently matched receipt logs, all 39, digest
  `00c655b8b2d0c59aa83fe94e5ba0c5689097cdf650581bba7bbeb78fbd09968c`.
  Shared header digest
  `4f108df7d1cda8dd1ff00c064c61518f9af427f6c88fd24f8622971da9994908`;
  all 134 header transactions corresponded to 134 block receipts and 272
  total receipt logs, no failed method calls.

E1 proves only the two particular methods for this block and these
endpoints. It does not establish historical range throughput, actual
full-scope completeness, or receipt-root cryptographic verification.
Original 10,000-block full proof and 1,000-block independent live staged
proof remain **BLOCKED**. No historical capture is accepted. The immutable
E0 plan and original/stage proof config/archive hashes remain unchanged.

## E2 implementation and evidence semantics

`scripts/bd-07-proof/capture-acquisition-v1.js` implements the deterministic
acquisition sequence behind a **mandatory injected fixture transport**;
no fetch, endpoint configuration, credentials, network mode, or acquisition
workflow exists. The CLI only reads completed local fixture packs for
offline replay. All counts are mock calls, not provider usage.
The same E0 leading prefix (20,000,000–20,000,999), Ethereum chain 1, V2/V3
factories and E0 64-address/250-block deterministic initial pool shards
remain fixed. No scope reduction, post-result sample selection or provider
fallback.

- Validate chain and finalized headers separately; factory discoveries
  decode through E0, then build exactly its eligible pool/window shards.
  Every result must match query address, topic and inclusive block range;
  precreation swaps/duplicate event IDs fail closed.
- On primary HTTP200 specific Infura JSON-RPC -32005 duration/result-limit
  semantics, or result count >=10,000, discard that parent as coverage and
  deterministically bisect its time interval; only at singleton block
  split address list into consecutive halves. Cap split depth at 16.
  A singleton block/address limit blocks proof. Exact parent partitions
  are recorded; no implicit empty ranges, arbitrary retries or silent
  truncation. 429, payment/auth, invalid envelope, generic limit,
  transport failure or unknown error stops. Capped responses are retained
  as bounded fixture evidence but **never counted as covered**.
- Account every attempted logical method and single HTTP envelope before
  issue, including split/failure attempts; no hidden retries/HTTP batch.
  Before issuance reserve every currently known mandatory remaining
  factory/pool query, observed primary creation/swap-block header,
  independent swap-block receipt call, both selected protocol receipts
  and selected independent header checks. Newly discovered pools and
  event blocks expand the reservation immediately even during discovery,
  and a split reserves both children. Unknown future volume is not
  assumed zero. If projected cost exceeds any ceiling, stop before
  further calls. This is a known-work admission lower bound, not a
  precommitment that the complete range fits.
- Hard 2,000 logical calls; 510,000 estimated Infura credits; 40,000
  estimated Alchemy billing CUs / 1,000,000 throughput CU; $0 paid.
  Per-role response-anchored monotonic minimum spacing 1,500/2,000 ms
  plus explicit 500-credit/1s primary and 3,000-CU/10s independent
  rolling limits. Max 16 MiB serialized fixture result and 128 MiB
  total captured result bytes. Future live streaming transport still
  must enforce byte/time limits **before parse**, endpoint validation,
  free-only exact SHA authorization and sanitization; it is deliberately
  not part of this PR.
- Verify primary header and exact ordered transaction identities, adjacent
  observed header continuity, every captured log's header identity,
  one independent block receipt per header transaction in each swap
  block, receipt status and identity, contiguous global log indices in
  transaction order, selected primary/secondary per-protocol receipt
  agreement, and independently matched selected headers. E0's full
  bidirectional swap comparison and factory corroboration in observed
  receipt blocks remain mandatory. No assurance of omitted entire log
  blocks or cryptographic receipt-root verification. E0 v1 rejects shared
  first selected protocol transaction; E2 deliberately blocks this
  ambiguity rather than choosing a different sample or implicitly
  double-counting; a later reviewed evidence version may permit one
  shared receipt to verify two protocol events.
- Completed acquisition manifest retains every fixture attempt,
  classified split, partition, reservation and actual mock-cost ledger,
  binds E1 and E0 hashes, and carries its canonical manifest SHA. Verify
  by reproducing the exact request sequence and classifications against
  those immutable attempts; reject missing, reordered, altered or extra
  requests. The derived E0 projection is an **offline synthesized
  fixture union**, not an additional provider result or actual timing
  ledger. Its sole purpose is E0 semantic verification and canonical
  replay; actual fixture attempt accounting is separately authoritative.
  The E0 projection-only option permits a verified leaf aggregate to
  exceed a single-HTTP-result cap; the original E0 default/CLI still
  rejects any capped root response.
- The E2 replay CLI executes clean-1, clean-2, deterministic interruption
  (exit 10 and fsync atomic checkpoint), resume and finalize in separate
  local processes, bound to exact acquisition manifest digest and E0
  checkpoint hash. All three summaries must match. Outputs explicitly
  retain fixtureOnly, liveCalls=0, originalFullProofAccepted=false,
  originalStageAccepted=false, liveCaptureAccepted=false and
  independentLiveMultiReplayVerified=false. They cannot establish
  independent repeated live acquisition.

## Required next review, not authorization

The prior blocked stage's exact registry has 44 V2 and four V3 pools;
V2 creation counts by successive fixed 250-block windows were 15/10/10/9.
The largest **actual proposed grouping** is thus 44 eligible V2 addresses
in the final 250-block window, not a demonstrated provider limit. If
another small method check is warranted before live transport review,
preregister that deterministic final window 20,000,750–20,000,999;
all 44 V2 addresses from the immutable stage registry, lexicographically
sorted, then the first/last 22 halves. One chain ID read plus three
Infura getLogs calls (770 estimated credits, zero paid) tests exact
group vs union of halves; require both nonempty, uncapped, scope-valid,
unique results. No retries, new window or chosen pool based on results.
This would test one representative query width, not arbitrary 64-address
coverage, provider availability, independent collection or full capture.
It requires a distinct explicit owner authorization; no such run or
workflow was created here.

Even after a representative capability succeeds, a guarded real transport
and capture artifact format need separate review and tests. Keep the full
and staged proof verdicts unchanged; no production collector, data,
intelligence, PEPE methodology, paid-provider or merge change.
