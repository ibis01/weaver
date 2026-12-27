# SC-W01 — Offline scalability baseline (review-only)

**Baseline source:** main `513f3fab92833ba1dc40ea9ed6a03c720b2f19c7`.
**Scope:** test/benchmark/docs only; no production Worker, frontend, methodology,
vault, BD-07, frozen PEPE evidence, provider settings, deployment or production
data changes. Public research Beta remains unchanged. No live RPC, paid
service, wallet, real credentials or production load. Worker changes remain
under the ledger's explicit hold; diagnostics are not authorization to change it.

## Reproduce

- CI smoke: `node performance/sc-w01-offline.mjs --smoke` (also exercised by
  the existing root mocha suite). Real source handler in process with fictional
  Cache/KV/D1, no listening socket or external fetch. The harness replaces fetch
  before importing the Worker; unmatched fixture traffic fails and is counted.
- Manual full pilot: `node performance/sc-w01-offline.mjs --pilot`. Only
  these two modes are accepted; configured live target env variables are
  refused. Three 50-request cold/warm bursts, a ten-key burst, and three
  30-second 20-request/s public snapshot trials, 1,800 synthetic reads total.
  Wall-clock fixtures are frozen for deterministic quota/age boundaries;
  elapsed time uses the real monotonic clock. No externally routable load.
- Browser CI: `npx playwright test test/e2e/sc-w01-offline.spec.js` with the
  existing hermetic fixture. The new tests refuse non-local base URLs and
  WEAVER_E2E_LIVE, block service workers, use fictional watchlist records
  of 0/50/200 rows and exercise locked-vault refusal. The source-renderer
  benchmark uses mocked market results and records route/render elapsed,
  market calls and viewport geometry. It is not provider latency.
- Existing `performance/k6-proxy.js` targets a real external market-data URL
  and the existing scheduled Performance workflow can target a configured
  deployment. Neither was executed or altered in SC-W01. Do not point
  the fixture pilot at deployment.

## Measurements

Executed on Linux x64, Node 22.23.3, nine visible logical CPUs, 10,451,398,656
visible memory bytes. Raw report: [sc-w01-offline-baseline.json](sc-w01-offline-baseline.json).
No CI, Worker edge, distributed quota, browser, tenancy or production-capacity
latency estimate can be inferred from this in-process hardware.

| Contract/metric | Measured fixture result |
|---|---|
| 50 overlapping cold GETs, 3 runs | 50/50 HTTP 200 each; one upstream fetch per burst; p95 25.195–52.650 ms |
| Warm GETs, same 3 bursts | 50/50 HIT each; no additional upstream; p95 15.454–18.820 ms |
| Cache publication cost | 50 cache writes per cold burst despite coalescing upstream |
| 10 distinct cold keys | 10/10 HTTP 200, ten upstream calls, p95 11.507 ms |
| Public snapshot at 20/s, 3 × 30 s | 1,800/1,800 HTTP 200, zero upstream; p95 2.261–3.576 ms, p99 11.664–17.439 ms |
| Browser provider helper, 100 synthetic requests | four max active, elapsed 68.8 ms, p95 63.646 ms (queue+fixture fetch), ≤2 attempts |
| Deterministic provider 429 retry | 2 calls, 30,000 ms capped virtual delay, explicitly unavailable afterward |
| Local SQLite D1 route, 1k/10k/100k rows | p95 0.975/0.682/0.789 ms; chain/address/time index range search; temporary sort for ABS distance |
| Sequential quota refusal | HTTP 429, Retry-After present, zero upstream calls |
| Snapshot identity | unchanged observation time, no upstream, same chain isolation |
| Browser cache and vault | source VM diagnostic executed; actual page cases enumerated, CI is authoritative for browser acceptance |

All hard fixture assertions passed. The local D1 substitute exercises the
actual query and original schema, not remote D1; duplicate inserts and
cross-chain query isolation passed. The schema's unique and nonunique
indexes have the same tuple columns. Do not remove an index until a separate
measured migration/execution-plan review proves no semantic or performance
regression. No database schema change was made.

## Explicit observed gaps (not a green capacity claim)

The machine report labels each of the following as `KNOWN-GAP` with the
desired vs actually observed values. These are diagnostics about the
currently frozen source, not skipped or weakened assertions in an alleged
corrective implementation.

1. **Singleflight through cache publication:** a late arrival while the first
   response's asynchronous cache write was pending caused two upstream calls,
   not one. Warm and overlapping cold requests coalesced as expected.
2. Generic relay cached a fictional upstream `private, no-store` response,
   and separately cached a malformed HTTP 200 fixture. The safe target
   contract is to cache neither. No real private response was sampled.
3. Concurrent KV fixed-window and provider-budget last-slot fixtures each
   admitted 8/8 where the desired hard limit was one. Sequential limits work.
   KV is explicitly an eventual-consistency approximation, not a hard
   paid-call reservation service.
4. Provider budget KV outage allowed one upstream fixture call. Production
   paid calls must have an atomic, fail-closed reservation if ever authorized;
   don't mistake current approximate accounting for that guarantee.
5. Browser prices cache changed the observation clock on retrieval; the
   original value was 1700000000000 and the cache-hit value 1699999980000.
   An expired cached fixture was deleted before stale fallback, returning
   unknown instead of its prior value. Original observation and receipt
   time must remain separate; missing provider timestamps stay unknown.
6. Same-origin service-worker cache accepted a fictional no-store response.
   Public allowlisted cache entries must not admit private or explicit
   no-store content. The real browser vault test separately checks locked
   watchlist isolation.

## Next smallest correction (not authorized by this baseline)

Only after explicit freeze/deploy approval, prioritize correctness before
capacity: strict provider-budget reservations (every actual upstream call,
including retries/fanout), public-only cache admission and time envelope,
then keep coalescing alive through cache publication. Existing local
provider helper enforces four active calls, but its waiting array has no
explicit capacity/cancellation contract; measure and bound admission in
a separate correction. Record acceptance under fault injection, with
all public evidence chronology, canonical asset identity, vault routing
and methodology unchanged. Measure on the exact same controlled fixture
before/after; stage deployments separately. Retain the existing 30-day
Gate 4 live reliability requirements independently. No new database,
paid service, provider spend, or production throughput claim is needed
for this milestone.
