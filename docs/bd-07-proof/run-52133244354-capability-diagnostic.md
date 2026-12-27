# BD-07 capability retry: receipt identity remains blocked

- Approved exact source: `9367a802193c80e5d08c0a3b2d743eaa74f07cc8`
- [Workflow run 52133244354](https://github.com/ibis01/weaver/actions/runs/52133244354)
- Sanitized artifact ID: 17985187842; ZIP SHA-256:
  `83a94c20afab3be792120e177c4e8865ed915a5f9e3aa00232914aeacd7d5d57`.
- Ten HTTP 200 requests; recorded monotonic spacing 1501–1502ms.
- Both providers returned chain ID 1 and matching finalized and historical block headers.
  Historical block 20,000,000 returned 36 WETH logs independently; canonical log digest
  `67db9827116f95b7fc90d2967be1f0254a2da4714bef73ca49ed1511d95a15ca`.
- Selected public transaction `0xbb4b3fc2b746877dce70862850602f1d19bd890ab4db47e6b7ee1da1fe578a0d`,
  log index 0. Infura receipt passed. PublicNode's tenth response failed
  `RECEIPT_IDENTITY_MISMATCH`. The existing sanitized receipt does not identify
  the failing predicate; HTTP 200 alone cannot establish receipt semantics.

## Offline investigation

The original receipt check already canonicalizes case of block and transaction
hashes, compares canonical numeric quantities for block and transaction index,
requires exact successful status `0x1`, and requires a logs array.
No actual malformed field is identified by the artifact. Relaxing canonical
quantity/status or ignoring an identity mismatch is not justified.

The proposed diagnostic-only revision retains every original predicate and
records only fixed boolean results (object shape, transaction hash, block hash,
block number, transaction index, success status, logs array). No raw value,
provider response text, URL, credential or arbitrary field is copied; even
hex-shaped untrusted values remain undisclosed. Existing log equality remains
mandatory. Offline adversarial tests exercise individual failed predicates and
a valid receipt; all 88 BD-07 proof/capability fixtures pass. No live requests
were made for this revision. No provider amendment, request cap, pacing or
frozen proof parameter changed.

**Verdict: BLOCKED.** This is not a capability pass or a full historical proof.
Any new diagnostic-only capability run requires fresh owner approval of the exact
reviewed SHA. The prior failed artifact remains evidence and must not be replaced.

## Repository CI isolation correction

The first diagnostic-only head `7f2c986266732b0e1e2533190d43ed71b33e2091`
passed unit tests and four required checks. [Test and Build 52133971947](https://github.com/ibis01/weaver/actions/runs/52133971947)
failed twice at the pre-existing Shield integration test with 29/30 tests and
a 15-second timeout. The test's real Gem orchestration treats the EVM
Shield result (which contains nested flags) as thin and attempts external
enrichment. In this test that invoked real providers; local full integration
was 30/30, so network conditions determined acceptance.

The integration fixture now supplies the adapter's actual unavailable
result (`ok: false`, `reason: all-providers-failed`, `attempts: 2`), asserts
the real merge-enabled fallback call with canonical Ethereum identity,
asserts zero unintended provider transport, and restores both mocks.
All existing verdict and history assertions remain; no runtime was modified
or test threshold relaxed. No live BD-07 call was made.
