
# BD-00R — Architecture Decisions

## 1. Narrow native collector

Use a small Node.js collector with viem as an optional low-level RPC/ABI dependency. Do not import a complete indexing platform without a measured benefit.

## 2. Factory-first discovery

Discover pools from PairCreated or PoolCreated events. Do not infer pool existence from token-pair guesses.

## 3. Immutable event identity

Canonical key: chainId + transactionHash + logIndex.

## 4. Coverage-aware checkpoints

A durable cursor advances only after every subrange is complete and durable. Store canonical block hash, coverage gaps, provider attempts and schema/collector version.

## 5. Receipt reuse

One receipt per unique transaction per collection pass. Reuse it for all decoders.

## 6. Separate V2/V3 accounting

V2 uses reserve state and Sync. V3 uses signed amounts, sqrtPriceX96, tick, active liquidity and fee tier.

## 7. Economic buyer is a separate authority

Never infer buyer from a standardized trade row, pool sender or transaction origin alone.

Keep evidence for:

- DIRECT_ORIGINATOR
- TRACED_ECONOMIC_RECIPIENT
- INTERMEDIARY
- UNRESOLVED

The existing Weaver buyer attribution pipeline already follows this conceptual boundary.

## 8. Price is a provenance-carrying evidence record

Store source, block identity, transaction identity where applicable, pair/pool, decimals, raw state and calculation version. USD joins are a separate inference layer.

## 9. Provider failure is UNKNOWN

Timeouts, truncation, unsupported methods, stale responses and provider failures must remain explicit unknown/coverage failures. They must never become positive evidence.

This directly aligns with Weaver's evidence-first constitution and the existing fail-closed tests.

## 10. Dune Spellbook is study-only

BUSL-1.1 and product-scope restrictions mean Spellbook should not become a Weaver runtime dependency.

## BD-01–BD-09 integration map

No separate BD-01–BD-09 roadmap/spec file was present in the current public main tree at baseline. This map is therefore the actionable integration record until the authoritative BD specification is present.

| BD stage | Reference finding | Required outcome |
|---|---|---|
| BD-01 Discovery | Ponder factory registration | Deterministic factory-driven pool registry |
| BD-02 Extraction | Ethereum ETL range jobs | Adaptive block windows and explicit provider failure classes |
| BD-03 Persistence | Ponder schema plus ETL progress | Durable cursor, immutable event identity and coverage manifest |
| BD-04 Decoding | Uniswap V2/V3 core interfaces | Exact event decoding and protocol-specific accounting |
| BD-05 Attribution | Weaver buyer pipeline plus router semantics | Evidence-backed economic buyer authority |
| BD-06 Historical pricing | V2 reserves / V3 sqrtPriceX96 | Immutable price observations with provenance |
| BD-07 Validation | ETL fixtures plus Weaver tests | Synthetic adversarial fixtures and verified mainnet fixtures |
| BD-08 Research integration | Dune normalization concepts | Canonical schema without Dune SQL/license dependency |
| BD-09 Budget/operations | ETL progress and adaptive batching | Free-provider budget, resumability and audit logs |

## Stop condition

BD-00 and BD-00R must be accepted before production collector implementation begins.
