
# BD-00R — Uniswap V2 Accounting Study

The canonical V2 Pair interface defines Mint, Burn, Swap and Sync events in Uniswap/v2-core/contracts/interfaces/IUniswapV2Pair.sol:24-34.

## Accounting

V2 is reserve-based. Swap contains amount0In, amount1In, amount0Out, amount1Out, sender and to. Sync updates the pair reserves.

A historical V2 price observation can be reconstructed from ordered reserve state:

price token0 in token1 = reserve1 / reserve0
price token1 in token0 = reserve0 / reserve1

Keep raw integer amounts until final decimal normalization.

## Methodology boundary

Do not inherit subgraph-specific:

- token/USD whitelists;
- minimum-liquidity filters;
- curated stablecoin assumptions;
- preferred pricing-pool lists.

Those are analytical choices and can create selection bias.

## Weaver record

Every reserve-derived price observation should retain:

- chain and pair;
- block number and block hash;
- token0/token1 ordering;
- raw reserve values;
- token decimals;
- calculation version.

V2 reserve pricing is evidence for historical market state, not proof of economic buyer identity.
