
# BD-00R — Uniswap V3 Accounting Study

The V3 factory emits PoolCreated with token0, token1, fee, tickSpacing and pool in Uniswap/v3-core/contracts/interfaces/IUniswapV3Factory.sol:18-24.

Pool event definitions include Initialize, Mint, Burn, Collect and Swap in IUniswapV3PoolEvents.sol. Swap carries signed token amounts and post-swap state including sqrtPriceX96, liquidity and tick.

## V3 price/state rules

V3 is not a reserve-ratio AMM. Historical decoding must preserve:

- token0/token1 ordering;
- signed amount0 and amount1;
- sqrtPriceX96 exact integer state;
- tick;
- active in-range liquidity;
- fee tier;
- tick spacing.

Active liquidity is NOT total reserves and is NOT USD TVL.

USD value is a separate inference layer and requires an explicitly justified price source. Do not inherit curated token-price whitelists or liquidity thresholds from subgraphs.

## Router attribution

Universal Router Dispatcher exposes msgSender() as the initiating sender and dispatches V2/V3 swap commands. This is necessary transaction context but does not by itself prove the final economic beneficiary.

Weaver must retain transaction origin, router sender, pool sender and final recipient as separate evidence fields.
