
# BD-00R — Bounded Historical Proof Plan

## Objective

Demonstrate the generalized extraction architecture on a small Ethereum mainnet block interval chosen independently of token performance.

## Required proof

1. Factory event discovery.
2. Pool registration.
3. Swap log extraction.
4. One receipt per unique transaction where supported.
5. Exact event decoding.
6. Transaction/event deduplication.
7. Deterministic checkpointing.
8. Explicit coverage reporting.
9. Reproducible results.

## Determinism

Run the fixed range twice.

Acceptance:

- canonical event digest is identical;
- checkpoint digest is identical;
- coverage manifests are identical.

Interrupt once at a known boundary and resume. The resumed result must equal the uninterrupted result.

## Coverage

Record:

- requested ranges;
- completed ranges;
- failed ranges;
- retry count;
- provider errors;
- total events;
- unique transactions;
- unique events;
- duplicates;
- final cursor;
- final canonical block hash.

Any missing range is a failure, not a zero-result observation.

## Adversarial fixtures

Synthetic fixtures must cover duplicate delivery, multiple swaps in one transaction, 429, timeout, over-limit range, nested split, single-block over-limit, missing receipt, stale block hash, reorg parent mismatch, decimals mismatch and V3 signed amount edge cases.

At least one independently verified V2 swap and one V3 swap must be cross-checked against raw RPC evidence.

BD-00R does not claim generalized economic-buyer accuracy. That remains a later BD-04 acceptance requirement.

## Budget

Expose a hard request budget and stop before exceeding it. No paid provider or premium historical API is authorized.

## Frozen boundary

Do not edit Gate 0c artifacts, Gate 0d preregistration, frozen PEPE evidence or existing outcome ledgers.
