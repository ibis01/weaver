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

## BD roadmap milestone mapping

The reference study maps to the agreed BD roadmap without renumbering:

| Milestone | Scope | Reference contribution | Required outcome |
|---|---|---|---|
| **BD-00** | Baseline and research contract | Evidence-first scope and bounded research rules | Baseline, invariants and acceptance contract are frozen before implementation |
| **BD-00R** | Reference architecture | Ponder, Ethereum ETL, Uniswap, Dune, viem and Execution API study | Architecture decisions, licence inventory and bounded proof plan accepted |
| **BD-01** | Provider infrastructure | viem / Execution API request primitives; ETL request budgeting | Provider adapters, retries, budgets and explicit failure classes |
| **BD-02** | DEX pool discovery | Ponder factory-driven child discovery; V2/V3 factory events | Deterministic PairCreated / PoolCreated pool registry |
| **BD-03** | Swap ingestion and normalization | ETL range extraction; protocol event schemas; immutable event identity | Exact Swap ingestion with chainId + txHash + logIndex identity |
| **BD-04** | Economic buyer attribution | Universal Router transaction context; Weaver buyer-attribution design | Evidence-backed economic buyer authority with UNKNOWN when unresolved |
| **BD-05** | Durable storage, backfill and reorg handling | Ponder/ETL persistence principles | Durable checkpoints, coverage manifests, resumable backfill and reorg reconciliation |
| **BD-06** | Outcome measurement | V2 reserve state and V3 price state as historical inputs | Provenance-carrying outcome observations without post-hoc selection |
| **BD-07** | Verified historical pilot | Bounded historical proof defined by BD-00R | Small reproducible pilot with independent raw-RPC cross-checks |
| **BD-08** | Controlled data expansion | Reference-derived scaling constraints | Expand only under explicit request budgets and preserved coverage evidence |
| **BD-09** | Research evaluation | Deterministic datasets and provenance requirements | Reproducible evaluation; no predictive claim without frozen protocol evidence |

### Stop condition

BD-00R documentation establishes the architecture boundary. It does **not** implement BD-01 or later milestones.

The bounded historical proof belongs to **BD-07** and may begin only after BD-00R is accepted and the proof configuration is committed. Production collector implementation remains prohibited until the BD roadmap gates are reviewed.

Frozen PEPE evidence and all existing research ledgers remain outside this documentation change.
