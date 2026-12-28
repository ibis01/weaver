
# BD-00R — Dune Spellbook Trade Normalization Study

The current Ethereum Uniswap V2 and V3 base-trade models are incremental dbt models using merge semantics and unique_key = tx_hash plus evt_index.

Relevant files:

- dbt_subprojects/dex/models/trades/ethereum/platforms/uniswap_v2_ethereum_base_trades.sql
- dbt_subprojects/dex/models/trades/ethereum/platforms/uniswap_v3_ethereum_base_trades.sql
- dbt_subprojects/dex/models/aggregator_trades/dex_aggregator_base_trades.sql

## Useful ideas

The standardized trade layer carries raw token-bought/token-sold amounts, addresses and trader-side fields. The transaction/event key is useful for deterministic deduplication.

Weaver's minimum immutable event identity should therefore be:

chainId + transactionHash + logIndex

Do not collapse multiple swaps in one transaction.

## Attribution boundary

A standardized DEX trade row does not automatically establish the final economic buyer.

Keep separate:

| Evidence | Meaning |
|---|---|
| transaction origin | outer transaction initiator |
| protocol sender | sender passed into the venue/router |
| transfer sender | address sending quote value |
| transfer recipient | address receiving the target token |
| beneficiary | economically controlled recipient after reconciliation |
| intermediary | contract/router that forwards value |

Universal Router and multi-hop paths make these distinctions important.

## Bias boundary

The current Dune model includes curated exclusions, including known wash-trading pairs. Those exclusions are valid analytical choices for Dune but MUST NOT silently become Weaver research rules.

## License boundary

Spellbook is BUSL-1.1 and its current Additional Use Grant restricts Data or Analytics Platform use. Weaver therefore uses it as a study reference only, not as a runtime dependency or copied SQL source.
