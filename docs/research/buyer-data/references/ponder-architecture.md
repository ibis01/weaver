
# BD-00R — Ponder Architecture Study

## Verified template pattern

The Uniswap V3 template config registers Uniswap factories and uses the PoolCreated event to discover pool addresses dynamically. The pool contract then receives Swap handlers. Relevant lines: ponder.config.ts:27-33 and src/index.ts:4-18.

The schema uses stable identities: pool keyed by chainId plus address, swap keyed by chainId plus swapId. See ponder.schema.ts:20-35.

This yields the Weaver pattern:

factory scanner -> pool registry -> range scanner -> durable event store

## What is delegated

The template itself does not implement Weaver-level checkpoints, reorg reconciliation, provider retry policy, adaptive batching or RPC caching. Those are framework responsibilities. Therefore BD-00R does not claim them as template behavior.

Ponder remains a reference architecture, not a default runtime dependency. If Weaver later adopts Ponder, the exact framework version must be pinned and benchmarked against the existing collector contract.

## Weaver translation

Use a small native collector with these properties:

1. Factory events are the source of truth for pool discovery.
2. Each discovered pool becomes an indexed source only after its creation block.
3. Event identity is immutable and chain-scoped.
4. A range is complete only when all subranges are complete.
5. Provider errors and truncation become explicit coverage failures.
6. Re-running a completed range is idempotent.

The current Weaver buyer extractor already has recursive range splitting and fail-closed range reporting in scripts/oneoff/find-pepe-buyers-v5.js:161+ and tests for nested truncation/provider failure in test/unit/find-pepe-buyers-v5-extraction.test.js:54-75. BD-00 should generalize this semantic contract rather than duplicate another indexing framework.

## Checkpoint contract

Store at minimum:

- chain ID
- factory or discovery source
- requested range
- last completed canonical block number and hash
- discovered pool count
- event count
- failed ranges
- retry counts
- schema version
- collector version

A durable cursor MUST NOT advance past an unresolved range.

## Acceptance tests

- factory discovery is deterministic;
- replay is idempotent;
- failed provider range does not advance the cursor;
- reorg simulation restores a valid canonical checkpoint;
- coverage report exposes every missing range.
