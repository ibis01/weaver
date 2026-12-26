
# BD-00R Reference Inventory

Baseline: Weaver main at 9b9e25f7bbad8d518358a2fe3ba21d040d5a2d3a, 2026-12-20.

| Reference | Study commit | License | Relevant source | Verified behavior | Limitation |
|---|---|---|---|---|---|
| ponder-sh/template-uniswap-v3 | c6c9265a92132339fef549d677cc2cc32abc5966 | Template license not exposed by connector; underlying Ponder MIT | ponder.config.ts:27-33; src/index.ts:4-18; ponder.schema.ts:20-35 | Factory PoolCreated registration creates dynamically indexed pools; pool Swap events are normalized into a schema. | Synchronization, checkpoints, reorg handling and batching belong to Ponder, not the template itself. |
| blockchain-etl/ethereum-etl | 909650d64176fd26a0920fda8884ffc7e8307822 | MIT | ethereumetl/jobs/export_blocks_job.py; ethereumetl/jobs/export_receipts_job.py; ethereumetl/progress_logger.py | Explicit block ranges, receipts/log extraction, progress tracking and extensive fixtures. | Python architecture is broader than Weaver needs. |
| Uniswap/v2-subgraph | 4c8bd62 study snapshot | GPL-3.0 | subgraph.yaml; factory/core mappings; schema | Factory PairCreated wiring and event-driven Pair handlers are the protocol indexing pattern. | Current HEAD SHA was not retrievable through the connected API because the repository redirects. |
| Uniswap/v3-subgraph | c6b7818 study snapshot | GPL-3.0 | v3-subgraph.template.yaml; factory/core mappings; schema | Factory PoolCreated creates dynamic pool sources; Swap/Mint/Burn/Collect handlers populate pool state and trade data. | Current HEAD SHA was not retrievable through the connected API because the repository redirects. |
| duneanalytics/spellbook | 429ae312462f8a62733ecf9c0a17aefefd5b4fce | BUSL-1.1 | Ethereum Uniswap V2/V3 base-trade models; aggregator models | Incremental trade normalization uses transaction/event identity, raw token amounts and standardized buyer/seller fields. | Current license restricts Data or Analytics Platform use; Weaver must study, not copy or depend on it. |
| wevm/viem | a4acd633f00fe1985c4a362469029bb7feac20a9 | MIT | src/actions/public/getLogs.ts; getBlockReceipts.ts | Typed JSON-RPC primitives for logs and block receipts. | Does not implement Weaver's checkpoint, evidence or attribution policy. |
| ethereum/execution-apis | 074c220c6a19b89f5c75642c23a44e036c35a60c | CC0-1.0 | eth_getLogs.mdx; eth_getBlockReceipts.mdx | Authoritative JSON-RPC contracts for filtered logs and block receipts. | Specification only; no persistence or recovery semantics. |
| Uniswap/v2-core | 6a9e7c97860676e0992f22a49665760444c1cdf5 | GPL-3.0 | IUniswapV2Pair.sol; pair/factory contracts | Canonical V2 Mint, Burn, Swap and Sync events. | Use interface/protocol semantics, not copied implementation. |
| Uniswap/v3-core | 5ea68a77cb541c6b3812df783be71ba8c081e25f | BUSL-1.1 with file-level exceptions | IUniswapV3Factory.sol; IUniswapV3PoolEvents.sol; IUniswapV3PoolState.sol | Canonical PoolCreated and Swap/Mint/Burn semantics; sqrtPriceX96, tick and active liquidity are distinct state. | File-level license differences require care; no implementation copying. |
| Uniswap/universal-router | 9df87d08054fe3e73e4096efaeb42a848020c694 | GPL-3.0-or-later | contracts/base/Dispatcher.sol | Router command execution and initiating sender semantics matter for transaction-level attribution. | Decode behavior independently; no copied router code. |

## Verification boundary

No reference is treated as proving checkpointing, reorg recovery, economic attribution or historical pricing unless that behavior was directly verified in source. Ponder template behavior proves factory-to-pool registration; framework infrastructure remains delegated and must not be assumed. Dune standardized trade rows are analytical normalization, not proof of the final economic buyer. Uniswap V3 active liquidity is not total reserves or USD TVL.

