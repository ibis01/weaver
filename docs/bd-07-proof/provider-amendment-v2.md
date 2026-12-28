# Proposed BD-07 provider amendment v2 — capability only

The prior Infura/PublicNode v1 capability remains blocked, as documented
in [run 52137229503](run-52137229503-capability-diagnostic.md). The owner has
configured a separate authenticated Alchemy Ethereum URL; v2 proposes
Infura primary + Alchemy crosscheck. This is not a full-proof amendment
or authorization to execute the full historical proof.

## Fixed identity and scope

- Original proof config SHA-256
  `7940d782a2a80e125a94bd01cd10196afccfa268643fca28c4cf99762ad63f61`.
- Previous v1 amendment SHA-256
  `721b0a7ee6c04c5dab7795950174c3a4df2c475adf409fe48e3397a0b6e1972a`.
- V2 is separately versioned in `provider-amendment-v2.json`; no original
  parameters, PEPE evidence, v1 records or v1 secret are overwritten.
- Same chain ID 1, fixed block 20,000,000, WETH Transfer topic and selection
  policy as v1; exact validated header agreement, nonempty canonical logs
  and digest agreement, exact selected transaction receipt identity and
  log equality from both independent endpoints.
- Hard cap 10 total calls, exactly five each provider if complete. At
  least 1,500ms between response-anchored starts; no retry, batch, redirect,
  fallback, alternate host, alternate block or paid API.
- V2 reads existing `BD07_PRIMARY_RPC_URL` plus new
  `BD07_ALCHEMY_RPC_URL`; no PublicNode credential is loaded. Only HTTPS
  `eth-mainnet.g.alchemy.com/v2/<private key>` is accepted for Alchemy.
  Demo key, wrong chain, suffix host, query, fragment, userinfo, nondefault
  port and invalid paths are rejected before network. Credentials are
  never included in receipts, source files or console logs.

## Provider limits (official documentation, checked 2026-12-27)

Alchemy [Compute Unit Costs](https://www.alchemy.com/docs/reference/compute-unit-costs)
lists these EVM method weights:

| Method | calls | billed CU each | throughput CU each |
|---|---:|---:|---:|
| eth_chainId | 1 | 0 | 5 |
| eth_getBlockByNumber | 2 | 20 | 20 |
| eth_getLogs | 1 | 60 | 60 |
| eth_getTransactionReceipt | 1 | 20 | 20 |
| Total | 5 | 120 | 125 (total) |

Totals are estimates from issued calls, not provider billing receipts.
The [free plan](https://www.alchemy.com/pricing) allocates 30 million
monthly CUs; [throughput documentation](https://www.alchemy.com/docs/reference/throughput)
describes a 300 CU/s limit measured across a 10-second rolling window.
The [eth_getLogs endpoint](https://www.alchemy.com/docs/chains/ethereum/ethereum-api-endpoints/eth-get-logs)
lists 10 blocks per free-tier Ethereum request. This probe uses one block,
and the standard authenticated [Ethereum endpoint](https://www.alchemy.com/docs/choosing-a-web3-network).
Infura's five requests are estimated at 500 credits under its published
pricing. Account quota, other workload, billing and provider independence
cannot be independently established by this tiny probe; the owner must
explicitly confirm both accounts are on free plans with enough unused
quota and no paid overages. A provider error or HTTP 429 blocks immediately.

## Review and authorization

The separate workflow `bd-07-capability-v2.yml` is manual-only, read-only,
checks exact reviewed branch and SHA plus free-plan confirmation before
checkout, and uses the v2 entrypoint. It serializes with v1 because Infura
quota is shared. It saves a new `provider-capability-v2.json` artifact,
never a v1 artifact. It must be registered on the default branch through
a minimal independently reviewed registration PR before manual branch
dispatch; main itself is refused. No automatic push trigger runs probes.

The offline suite covers the alternate pair and version isolation,
endpoint guards and no fallback, billing/throughput counters, canonical
identity mismatch and prior non-object receipt failure. The original
v1 guards and all BD-07 fixtures remain included.

A future **separately owner-approved exact SHA** may execute one ten-call
v2 capability run. Capability acceptance requires all ten calls and both
matching validated receipts. Anything less remains BLOCKED; no full proof,
economic buyer classification or production collector is authorized.
