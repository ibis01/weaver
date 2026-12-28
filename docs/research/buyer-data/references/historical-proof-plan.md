# BD-00R — Bounded Historical Proof Plan

## Objective

Demonstrate the generalized extraction architecture on a small Ethereum mainnet block interval chosen independently of any token's performance.

**Execution status:** NOT EXECUTED.

The experiment configuration below is the committed proof contract. It must not be changed after execution begins. Results must never influence the choice of interval, factories, quote tokens or request budget.

## 1. Committed experiment configuration

### Chain and finality

- **chainId:** 1 (Ethereum mainnet)
- **finality policy:** only the `finalized` execution block tag may be used as the observation head. The fixed historical interval itself is not shifted after inspection.
- **canonical chain rule:** a block is canonical only when its number/hash/parentHash chain matches the finalized canonical chain observed during replay.

### Fixed block interval

- **fromBlock:** `20000000`
- **toBlock:** `20009999`
- **interval size:** 10,000 blocks
- **selection basis:** fixed engineering test interval; selected without inspecting token price, swap counts, buyer performance or outcome characteristics.
- **coverage scope:** **newly discovered pools only**. The pilot does not claim interval-wide coverage of swaps for pools deployed before `fromBlock`. Pre-existing pools are not silently included unless deployment evidence is separately committed.

### Eligible factories

- **Uniswap V2 factory:** `0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f`
- **Uniswap V3 factory:** `0x1F98431c8aD98523631AE4a59f267346ea31F984`

Only PairCreated / PoolCreated events emitted by these factories inside the fixed range create pilot pool registrations.

### Quote-token allowlist

For normalized quote/outflow reporting only:

- WETH: `0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2`
- USDC: `0xA0b86991c6218b36c1d19d4a2e9eb0ce3606eb48`
- USDT: `0xdAC17F958D2ee523a2206206994597C13D831ec7`
- DAI: `0x6B175474E89094C44Da98b954EedeAC495271d0F`

The allowlist is a reporting filter only. It must not filter which pools or Swap events are indexed.

### Hard free-provider request budget

- **maximum total RPC/API requests:** 2,000
- **maximum concurrent requests:** 4
- **cost ceiling:** $0
- **paid providers:** prohibited
- **budget accounting:** a request means one outbound provider call, regardless of response status.
- **stop rule:** the harness must stop before issuing a request that would exceed the budget.

### Canonical digest contract

The canonical dataset digest covers only deterministic evidence fields. Runtime telemetry is excluded.

For every canonical Swap record, include exactly:

`chainId, blockNumber, blockHash, transactionHash, transactionIndex, logIndex, poolAddress, token0, token1, amount0, amount1, sender, recipient, protocolVersion, sourceFactory`

For every canonical pool-discovery record, include exactly:

`chainId, factoryAddress, creationBlock, creationBlockHash, transactionHash, logIndex, poolAddress, token0, token1, feeTierOrNull, protocolVersion`

Canonical records are:

1. UTF-8 encoded with stable JSON key ordering.
2. Sorted lexicographically by `chainId, blockNumber, transactionIndex, logIndex, transactionHash` for swaps and by `chainId, creationBlock, logIndex, transactionHash, poolAddress` for discoveries.
3. Hashed with SHA-256 after newline-delimited canonical JSON serialization.
4. Deduplicated by the immutable event identity `chainId + transactionHash + logIndex`.

Operational telemetry is stored separately and MUST NOT affect the canonical digest. Telemetry includes timestamps, retry counts, latency, provider-request counts, HTTP status counts and runtime memory.

## 2. Required proof

1. Discover pools through factory logs.
2. Register only pools newly created in the fixed interval.
3. Fetch Swap logs using adaptive range splitting.
4. Decode V2/V3 amounts exactly from raw event data.
5. Fetch each required transaction receipt once per unique transaction.
6. Store chain ID, block hash, transaction hash, log index, pool/token addresses, raw amounts and provenance.
7. Maintain durable checkpoints that cannot advance over missing ranges.
8. Preserve unknown, malformed and provider-failure states separately.
9. Test rate limits, nested splits, duplicate events, reorgs, crashes and restart/resume.
10. Run the exact same configuration twice from clean state and compare canonical dataset digests.
11. Interrupt the scan once at a deterministic checkpoint boundary and resume; compare resumed canonical output with the uninterrupted canonical output.
12. Independently cross-check at least one real V2 and one real V3 swap against raw RPC evidence.

## 3. Checkpoint contract

A checkpoint must include:

- configuration identifier/hash;
- chain ID;
- factory set hash;
- requested range;
- last completed canonical block number;
- last completed canonical block hash;
- completed subranges;
- missing/failed subranges;
- discovered pool count;
- canonical event count;
- schema version;
- harness version.

**Invariant:** the durable cursor MUST NOT advance past any unresolved or missing range.

Unknowns are not treated as zero observations.

## 4. Failure-state taxonomy

At minimum, the proof harness must distinguish:

- `PROVIDER_FAILURE`
- `RATE_LIMITED`
- `RANGE_OVER_LIMIT`
- `MALFORMED_RESPONSE`
- `MISSING_RECEIPT`
- `DUPLICATE_EVENT`
- `NON_CANONICAL_BLOCK`
- `REORG_DETECTED`
- `CHECKPOINT_RECOVERY`
- `BUDGET_EXHAUSTED`

These states remain visible in the evidence manifest and do not contaminate canonical success counts.

## 5. Replay and recovery acceptance

The proof must produce:

### Clean replay

Two independent clean executions of the same committed configuration:

`canonicalDigest(run1) == canonicalDigest(run2)`

and identical canonical coverage digest.

### Interrupted recovery

`canonicalDigest(uninterrupted) == canonicalDigest(interruptedThenResumed)`

and identical final canonical coverage digest.

Runtime telemetry is allowed to differ and is stored separately.

### Receipt reuse

The number of successful receipt requests must be no greater than the number of unique transaction hashes requiring receipts.

### Duplicate handling

Duplicate provider delivery must not change the canonical dataset or its digest.

### Reorg handling

A simulated reorg/forked parent must invalidate the affected checkpoint rather than silently advancing the cursor.

## 6. Evidence deliverables

The proof PR must contain only:

- small proof harness;
- committed experiment configuration;
- dataset manifest;
- canonical dataset digest(s);
- canonical coverage digest(s);
- evidence receipts for the independently cross-checked V2/V3 swaps;
- test results;
- runtime telemetry summary;
- request/failure/cost counters.

The final report must include:

- pool count;
- Swap count;
- unique transaction count;
- unique canonical event count;
- duplicate count;
- provider requests;
- retries;
- failures by class;
- final checkpoint;
- canonical and coverage digests;
- reported cost.

No field may imply verified economic buyer status.

## 7. Explicit non-goals

BD-00R/BD-07 bounded proof does **not**:

- classify economic buyers;
- build the generalized production collector;
- build a predictive model;
- change Gate 0c;
- change Gate 0d;
- modify frozen PEPE evidence;
- authorize paid providers;
- execute live trades.

Stop after the bounded proof. Further collector or predictive work requires separate review.
