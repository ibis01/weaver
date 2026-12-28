# BD-07 provider amendment v1 — proposed capability-only gate

**Status: first approved capability probe failed at pacing before historical logs; no capability acceptance.** See [capability run 1 diagnostic](run-52130019671-capability-diagnostic.md). The timing repair has been exercised offline only; no subsequent probe approved. Neither of the two
failed full-proof attempts produced a completed replay:
[run 27](run-52122131357-diagnostic.md) and [run 29](run-52125476451-diagnostic.md).
The original `proof-config.json` is preserved at SHA-256
`7940d782a2a80e125a94bd01cd10196afccfa268643fca28c4cf99762ad63f61`
and remains the configuration of the original full proof. Its original
providers, chain, range, factory set, quote allowlist and 2,000 request
ceiling are unchanged. No collection, economics, PEPE research change or
full-proof execution is authorized by this amendment.

## Proposed independent providers

- Primary: Infura Ethereum mainnet HTTPS RPC. The official [Ethereum
  endpoints](https://docs.infura.io/reference/ethereum/) document
  `mainnet.infura.io`, using a project API key in the v3 endpoint.
  [Credit costs](https://docs.infura.io/get-started/pricing/credit-cost/)
  and [pricing](https://docs.infura.io/get-started/pricing/) document
  3,000,000 daily credits and a 500 credits/second free-plan limit.
  Ethereum method charges for this specific proposed plan are 5 (chain
  ID), 80 per block, 255 (logs), and 80 (receipt): successful primary probe
  total **500 estimated credits**. Archive access is documented at the
  same credit rate currently; actual remaining quota is not verified.
- Cross-check: [PublicNode Ethereum mainnet](https://ethereum.publicnode.com/),
  canonical HTTPS host `ethereum-rpc.publicnode.com`, shared free service;
  historical log access is documented as requiring the free Allnodes API
  token. Rate limits are shared and access is not guaranteed.

The owner must create only free-tier accounts/keys, confirm sufficient
unused quota and no paid overages, and add the complete provider-issued
authenticated HTTPS URLs as repository Actions secrets
`BD07_PRIMARY_RPC_URL` and `BD07_CROSSCHECK_RPC_URL`. Do not paste keys
into chat, code, command arguments, workflow inputs, or artifacts. The
probe accepts the official Infura v3 URL and a PublicNode HTTPS URL with
provider-issued credential path or query. It does not invent token
syntax; if the dashboard requires authentication headers instead of an
authenticated URL, stop and review that separately. No account, billing,
secret presence, entitlement or live provider capability has been checked
by the offline implementation. The first live capability attempt read five successful responses but did not complete the planned historical corroboration.

## Fixed capability-only plan

The exact versioned parameters are in `provider-amendment-v1.json`.
Ethereum chain ID 1; the **first block of the original historical
interval**, 20,000,000, with no adaptive block selection or fallback.
Query WETH ERC-20 Transfer logs in that single block, as a narrow archived
log method probe rather than factory/pool or buyer data. The target was
selected before any live probe; nonempty results are required, so an empty
response does not establish capability and does not justify changing the
block. A valid and independently corroborated sample will demonstrate this
very small historical query only, not interval-wide completeness.

Five read-only RPC calls per independent provider, at most ten in total:

1. `eth_chainId`: require chain 1.
2. `eth_getBlockByNumber("finalized")`: require finalized height at
   least 20,000,000.
3. Historical block header at exactly 20,000,000: require nonempty,
   structurally valid hash, parent hash, number and timestamp; both
   providers must agree.
4. `eth_getLogs`: the one fixed block, WETH contract and Transfer topic.
   Require nonempty uniquely identified logs with exact matching header
   hash, block, address/topic, valid transaction/log indices and ABI shape,
   then compare canonical sorted SHA-256 log digests across providers.
5. `eth_getTransactionReceipt`: deterministic first canonical log by log
   index; both independently returned receipts must corroborate its
   transaction/block identity and exact log.

There is no batching, concurrency, retry, fallback, range splitting, or
second probe in this workflow. Start times are spaced by at least 1.5
seconds globally (conservatively measured from the previous response), with a bounded monotonic wait-until-deadline loop that handles early-wake jitter without relaxing the minimum. At most eight sleeps, and stalled or backwards clocks fail closed. Per-request timeout is 15 seconds, redirects are refused,
and any 429 (including Retry-After), payment/quota, HTTP non-200, malformed
body/RPC envelope, scope mismatch, empty result or contradiction stops
immediately. Retry-After is respected by not making a retry or another
request. The monetary ceiling is $0; the owner must attest that the free
plans are not billed for overages. The local script cannot independently
verify billing or account quota.

## Authorization and evidence

The separate `bd-07-capability.yml` workflow is **manual-only**. It
requires the dedicated proof branch, an exact newly reviewed SHA in
`approved_sha`, and explicit `confirm_free_tier=true`. It has read-only
repository permissions, pinned actions, no persisted checkout credentials,
and only the probe step receives secrets. Offline mocked fixtures run first.
No manual run on main, ordinary push, scheduled run, full-proof workflow,
or separately approved earlier proof input can trigger this capability probe.
The separate capability workflow was registered on the default branch by CI-green registration PR #100 (same pattern as #98). Do not merge the active #83 proof PR merely to register it.

The artifact contains no URL, key, request credentials, raw response body,
provider error message or stack trace. It reports only sanitized method/status
diagnostics, provider roles, counts, immutable block/log/receipt digests,
source SHA and explicit capability success/failure. A passed capability probe
**does not** pass BD-07 or authorize a larger/full proof, economic
classification, data collection or production provider changes. Review its
raw artifact and account usage first; propose a separately versioned
full-proof provider configuration and budget/pacing validation only after
the capability gate and owner authorization. No subsequent live activity
is authorized here.
