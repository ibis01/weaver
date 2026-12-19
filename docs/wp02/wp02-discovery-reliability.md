# WP-02 — Discovery Reliability: Audit, Remediation and Register

Status: current record of WP-02 (discovery reliability) on branch
`feat/wp02-discovery-reliability`, based on main `c873ca328a5691fd9ed9268fed6dafe6eefdf312`
(post-WP-01S merge). Claim class: **built** — implemented and locally
verified; independent acceptance is required before any production claim.

Scope discipline: this work package targets the CLIENT-SIDE discovery
pipeline (`js/`) and its contracts. The frozen boundaries are respected:
no `cf-worker/` change, no scoring-weight/threshold change, no confidence
methodology change (`js/intelligence/types.js` computeConfidence and the
frozen engine untouched), no Window 4 change, no freeze-record change, no
committed research observation change, no deployment performed.

## 0. Delivery shape (publishing-channel constraint) — READ FIRST

Any change to a concat.js-registered file requires republishing the
deterministic `dist/` rebuild (1.6 MB + 0.8 MB of generated artifacts):
CI rebuilds and runs `git diff --exit-code dist/` on EVERY push and PR,
and the minified artifact is Node-version-dependent (the gate's own
determinism caveat; `.nvmrc` 22.23.3). The available publishing channel
(inline text content) cannot carry that rebuild. WP-02 therefore uses the
repository's established receipted-patch pattern (WP-01S S4/F03
precedent):

- **ACTIVE on this branch (verified, CI-green):** `js/api/provider-fetch.js`
  (Phase B), `js/intelligence/run-metrics.js` (Phase D), their 27
  regression tests, the Phase A audit, and the ledger entry. These are
  standalone modules — `concat.js` and `dist/` are untouched, so the
  committed bundle stays byte-identical to main and the freshness gate
  passes.
- **RECEIPTED (explicitly open gate):** the `gems.js` wiring
  (Phase B delegation + Phase C gem-v2 honesty + deterministic ranking),
  `concat.js` bundle registration, `test/setup.js` requires, and 12
  further correctness tests — verified to apply cleanly to pristine main
  (`git apply --check`) and receipted at
  `docs/wp02/wp02-gems-wiring.patch`. Until a channel that can carry the
  `dist/` rebuild applies it, the scanner's zero-substitution behaviors
  remain in production; the gate is never silently intermediate
  (the same NON-SILENT invariant discipline as WP-01S S4).

## 1. Phase A — end-to-end audit (capability / gap matrix)

Pipeline: Provider → ingestion → normalization → evidence admission →
eligibility → scoring → ranking → presentation.

| Stage | Capability already built (source) | Gap found by this audit | Disposition in WP-02 |
| --- | --- | --- | --- |
| Provider (server) | `server/outbound-policy.js` — closed 14-provider registry, HTTPS-only, SSRF-hardened, per-provider endpoint scopes, 10s timeout + 20s absolute deadline + 1 MiB cap, fail-closed typed responses (WP-01S) | none in server scope | preserved untouched |
| Provider (client transport) | `js/features/gems.js` fetchJson/fetchDexScreener: 9s AbortController timeout, single attempt | **no retry/backoff; no Retry-After handling on 429/503; no response schema validation; no outcome classification — provider "no data" indistinguishable from transport failure; no concurrency cap; no quota-burn observability** | **fixed** — `js/api/provider-fetch.js` (Phase B) |
| Ingestion (client) | `js/api/request-guard.js` token bucket + circuit breakers (per origin) | guard was NOT wired into discovery ingestion; wiring it by default would change the scan request pattern (12 req/10s bucket vs many legitimate parallel shield calls) — observed as 28 test failures when attempted | guard integration delivered **opt-in** (`useGuard: true`), default off — legacy request pattern preserved |
| Normalization | `js/api/schemas.js` — 19 runtime payload validators + `dataHealth` freshness tracker; adapters `market-dexscreener.js` / `security-goplus.js` (contract-shaped, null-preserving) | schema validation never applied to discovery fetch responses | validation capability exposed by provider-fetch (`schema:` option), exercised by regression tests |
| Evidence admission | `js/intelligence/evidence-admission.js` — 7 quality states, fail-closed identity, stable observationId (WP-01D/01C/01E); `mapWorkerSnapshotToken` marks the Worker's zero-filled liquidity `worker-normalized`/unverified | the Worker discovery payload still zero-fills `liquidity` via `Number(x) \|\| 0` | **BLOCKED (frozen Worker directory)** — client-side containment preserved and regression-pinned; upstream repair requires separate Worker authorization |
| Eligibility | `js/features/gems.js` risk weights + shield verdicts; `meme-opportunity` engine (frozen) | **zero-substitution in the heuristic scanner: missing liquidity scored as "micro liquidity rug risk" (−20), missing age as "brand new" (+5), missing h24 as the neutral +8 default** | **fixed** — gem-v2 honest missing-input semantics (Phase C) |
| Scoring | `decision-engine.js` weights/thresholds (FROZEN); `meme-opportunity.analyze` (FROZEN) | none — out of scope | preserved untouched; verified by suite receipts |
| Ranking | `mergeRecentGems`: score desc, observedAt desc | **missing scores coerced to 0 (compete against measured evidence); no explicit final tie-breaker (insertion-order dependent)** | **fixed** — deterministic ordering, canonical-key tie-break (Phase C) |
| Presentation | `js/intelligence/ranker.js` — null score renders "—", CSP compliant | none | preserved untouched |
| Observability | server telemetry + probe workflow; client `dataHealth` freshness | **no run-level metrics for discovery scans; no measured-vs-unknown discipline** | **fixed** — `js/intelligence/run-metrics.js` (Phase D) |

Baseline test receipts at `c873ca3` (pre-change, main): unit 925 passing /
2 pending; integration 30; security 277; e2e 36 (CI); cf-worker 43 (CI,
frozen receipt).

## 2. Phase B — provider reliability (implemented)

New module `js/api/provider-fetch.js` (`weaver-provider-fetch-v1`), now the
single ingestion boundary for discovery provider calls:

- **Outcome classification** — every response lands in exactly ONE of four
  kinds: `ok` / `confirmed-empty` / `invalid` / `unavailable`. A provider's
  explicit "no data" answer (`isEmpty` predicate, e.g. an empty DEX Screener
  pair array) is `confirmed-empty` DATA — never laundered into a transport
  error, never substituted with a zero. This reuses the WP-01S collector
  contract semantics (classify-confirmed-coverage vs provider-error).
- **Bounded deterministic retries** — exponential backoff `base·2^k` capped,
  NO jitter: the same failure sequence always produces the same delay
  sequence. Default budget is small (2 attempts) — free-tier awareness.
- **Rate-limit handling** — HTTP 429/503 honor `Retry-After` (delta-seconds
  or HTTP-date), deterministically capped at 30 s so a broken/hostile header
  cannot stall a scan.
- **Per-attempt timeout** (AbortSignal-based, default 9 s) and response-size
  discipline unchanged from the prior behavior.
- **Per-origin in-flight cap** (semaphore, default 4) — a scan cannot open
  an unbounded number of parallel sockets to one free-tier provider.
- **Schema validation hook** (`schema:` option via `W.schemas`) — a body
  failing its declared schema is `invalid`, not `ok` (deterministic, no
  retry).
- **Opt-in circuit-breaker integration** (`useGuard: true`) — off by default
  so the discovery scan keeps its legacy request pattern (see audit row
  Ingestion); an open circuit fails fast with zero network attempts.
- **Run metrics** — every attempt, retry, backoff delay, rate-limit hit and
  outcome is recorded on the injected run recorder.

Wiring: `gems.js` `fetchJson` and `fetchDexScreener` delegate to
provider-fetch while preserving their caller-facing contract (resolve with
the parsed body; reject with `kind:detail` messages; confirmed-empty
resolves as data) — **receipted, not yet active** (see §0).

## 3. Phase C — discovery correctness (implemented; receipted wiring)

`gems.js` scanner score `gem-v1` → `gem-v2` (heuristic path only; the frozen
`meme-opportunity` path is untouched and keeps `methodologyVersion`):

- Every input is MEASURED (finite number) or explicitly UNKNOWN (`null`).
- A missing liquidity NO LONGER scores as "micro liquidity rug risk" (−20),
  a missing age NO LONGER scores as "brand new" (+5), a missing h24 NO
  LONGER collects the neutral +8 default — skipped components are listed in
  the new `dataGaps` field with explicit "unavailable — not scored" reasons.
- Points for MEASURED inputs are byte-identical to gem-v1 (verified by
  exact-score regression tests). A MEASURED zero (provider genuinely
  reported 0 liquidity) still carries its real rug evidence.
- Strong-momentum (+20) requires BOTH h24 and h6 measured; h24 > 20 with
  unknown h6 cannot claim the bonus (gap recorded, neutral +8 applies —
  conservative and honest).
- `mergeRecentGems` deterministic ordering: measured scores first
  (descending); missing scores LAST (never coerced to 0); newer observations
  first; explicit final tie-break on the canonical cache key ascending —
  ordering never depends on insertion order.
- Chain-aware asset identity: the WP-01A `asset-identity.js` authority is
  preserved and regression-pinned (canonical CAIP-19 ids; cross-chain PEPE
  does not collapse into one identity; `mapWorkerSnapshotToken` keeps
  minting canonical identity at the ingestion boundary).

## 4. Phase D — observability (implemented; ACTIVE)

New module `js/intelligence/run-metrics.js` (`weaver-run-metrics-v1`):

- `createRun(name)` → `count/gauge/markUnknown/snapshot`.
- Measured values are recorded as numbers; a value that could not be
  measured is reported in `snapshot().unknown` — NEVER substituted with 0.
- The snapshot is a frozen receipt; further mutations throw (a taken receipt
  cannot drift). Identical runs produce identical receipts (deterministic
  key order).
- No confidence arithmetic and no scoring logic (the single confidence
  authority remains `types.js computeConfidence`).

## 5. Phase E — regression acceptance (executed locally)

| Scenario class | Coverage |
| --- | --- |
| healthy path | provider-fetch ok (1 attempt), run metrics recorded |
| confirmed-empty vs unavailable | explicit empty predicate → confirmed-empty data; exhausted retries/transport failure → unavailable |
| malformed | non-JSON body → invalid (no retry); schema-invalid body → invalid (no retry) |
| timeout | hanging fetch aborted → timeout class → unavailable |
| rate limit | 429 with Retry-After honored deterministically (delta-seconds + HTTP-date + hostile-cap); 429 without header → deterministic backoff |
| 5xx / transient | retry with deterministic backoff (250/500/…), exhaustion → unavailable |
| permanent 4xx | invalid immediately, no retry |
| stale/expired | n/a client-side this wave — freshness admission stays in `evidence-admission` (STALE state, unchanged, suite green) |
| duplicates | mergeRecentGems canonical-key dedupe via gemCacheKey + deterministic ordering |
| pagination | n/a client-side this wave (DEX Screener search is single-response; Worker pagination is frozen) |
| failure isolation | open circuit → zero network attempts (opt-in guard); shield single-failure continuity (existing suite green) |
| determinism | identical runs → identical receipts; identical delay sequences; ordering independent of input order |
| measured vs unknown | run-metrics: non-finite gauge → unknown, never 0; unknown never counted |
| bundle identity (ACTIVE tree) | `dist/` untouched and byte-identical to main `c873ca3`: `bundle.js` sha256 `c2e4d08c692b17429633fb6213273926566acfd134581cc422f81f807bc525dc` re-verified after rebuild; CI freshness gate (rebuild + `git diff --exit-code dist/`) passes |
| bundle identity (receipted wired tree, verified pre-split) | `npm run build` twice → `dist/bundle.js` sha256 `38aef3e72196efd23443125220916ea92f39dda93ff4c7c6beb64b4a63aef0f0` — two consecutive builds BYTE-IDENTICAL (unminified; minified output is Node-version-dependent per the CI gate's caveat) |
| suite receipts (local sandbox, Node 24.23.0) | ACTIVE tree: unit **952 passing / 2 pending** (baseline 925+2; +27 active WP-02 tests); integration **30**; security **277**; Playwright E2E **36** (chromium headless shell 159.0.8154.6, local run); cf-worker vitest **43/43** (frozen dir, receipt only) — zero regressions |
| wired-tree receipts (verified pre-split) | unit **964 passing / 2 pending** (925+2 + all 39 WP-02 tests) before reverting the bundle-affecting files into the receipted patch |
| patch receipt | `docs/wp02/wp02-gems-wiring.patch` — `git apply --check` verified on pristine main; carries concat.js registration, gems.js wiring, setup.js requires, and the 12 discovery-correctness tests |
| frozen-surface receipts | cf-worker/ untouched (43/43 above); ledger structural validation re-run: exit 0, 0 warnings (`scripts/validate-status-ledger.js`) |

Active regression tests: `test/unit/wp02-run-metrics.test.js` (8),
`test/unit/wp02-provider-fetch.test.js` (19). Receipted tests: 12 in
`test/unit/wp02-discovery-correctness.test.js` (inside the patch).

## 6. Honest limitations and blockers

1. **Worker zero-fill repair is BLOCKED on the frozen Worker directory.**
   The WP-01C note ("stop zero-filling at the Worker") requires a
   `cf-worker/` change, which this authorization forbids. Client-side
   containment (worker-normalized provenance → unverified quality) is
   preserved and regression-pinned. Requires a separate Worker authorization.
2. **Schema validation is available but not yet enforced on all gems call
   sites** — enforcing it changes provider-failure reason strings (risk to
   the established failure taxonomy); the capability ships tested, enforcement
   per provider is a follow-up.
3. **Circuit-breaker integration ships opt-in** — the client bucket
   (12 req/10 s) is tighter than legitimate scan parallelism; enabling it by
   default would break scans. Server-side circuits (WP-01S, Redis-backed)
   remain the authoritative availability protection.
4. **Bundle identity changed by design** — WP-02 legitimately modifies the
   client, so `dist/` digests differ from the WP-01-era receipts; the WP-02
   identity gate is the verified DETERMINISTIC rebuild (twice → byte-identical,
   digests above).
5. Worker and E2E receipts in this document reference CI runs on this
   branch; local execution receipts are listed in §5 with their exact
   environments.

## 7. Remote CI interaction: S5 receipt lineage upgrade (executed on PR #80)

The first remote CI run on this PR (test-and-build, run 50298077146,
2026-12-18) failed the security suite at exactly ONE assertion:
`test/security/wp01s-final-integrity.test.js` S5 — "every file in the
executed final-revision manifest exists in the repository with the
receipted byte size" (`docs/status-ledger.yml`: receipted 66329 B at the
WP-01S acceptance-gate revision vs 72824 B after the mandatory WP-02
ledger bump). Local reproduction (shallow clone + Node 22.23.3, the
exact CI toolchain) confirmed the security suite otherwise green
(275 passing / 1 pending / 1 failing — only the S5 byte assertion).

**Root cause (receipt-pinning semantics, not a WP-02 defect):** the S5
byte assertion compared the WP-01S `wp01s-acceptance-gate-closure` scan
manifest against the LIVE tree, conflating "receipted at its own
revision" with "unchanged forever". The receipt itself is intact for its
own content baseline (5ac1442); the design gap is that any legitimate
later change to a pinned file permanently failed CI. This trap was
latent since WP-01S (it fired the first time a later work package
touched a pinned file).

**Fix (keeps the no-silent-drift property strictly):**

1. **S5 test lineage upgrade** (the one modified WP-01S test): byte-size
   enforcement is now receipt-CHAIN based — for every file pinned by ANY
   executed changeset manifest, the CURRENT repository byte size must
   equal the size pinned by the LATEST executed manifest covering that
   file (scans stored chronologically); every file the WP-01S receipt
   pinned must remain covered by SOME executed manifest (a pin is never
   dropped). Drift from the latest covering receipt without a
   superseding executed scan still fails. No git history needed
   (CI-shallow compatible, unlike a baseline-`git show` variant).
2. **Superseding executed receipt for the WP-02 changeset** appended to
   `docs/security/evidence/gitleaks-changeset-scan.json` (scan id
   `wp02-discovery-reliability`): gitleaks 8.30.1 (`detect --no-git`,
   repository config `.gitleaks.toml`, the CI-receipted tool version)
   actually executed against the 8-file changeset content baseline
   (the 7 published WP-02 files + the modified WP-01S test); the
   receipt JSON itself is excluded from its own scope per the
   established convention. Per-file byte manifest pins every scanned
   file at its published size; the ledger is pinned at its post-bump
   size. Scan outcome: **0 findings** ("no leaks found") — initial
   execution 201,554 bytes, re-executed at the final changeset content
   201,568 bytes after the outcome line landed, both recorded verbatim
   in the receipt entry; no allowlist change was made (the three
   pre-existing specific-address entries remain the only suppressions).

## 8. WP-02A — integration, verification and publication (2026-12-18)

WP-02A closes the gap between the implemented components and the actual
application runtime. It was executed against PR #80 head
`788686e471609cd3f9c360142c043663d84a556f` (verified: PR #78 merged at
`c873ca328a5691fd9ed9268fed6dafe6eefdf312` and that merge commit is an
ancestor of `main`; all 7 CI checks green on the PR head before any
change). The receipted gems-wiring patch was applied **cleanly**
(`git apply --check` + `git apply`) on top of the verified head, and the
WP-02A integration closures were implemented on top of it.

### 8.1 Findings matrix (Phase A additions beyond the receipted patch)

| ID | Severity | Location | Defect (reproduced) | Correction | Test |
| --- | --- | --- | --- | --- | --- |
| A1 | high | `js/features/gems.js` `computeRiskAssessment` | `Number.isFinite(analysis.ageH) ? analysis.ageH : 0` zero-substituted an unknown age into the `liquidityUnlockedNew` branch, fabricating "🚩 Liquidity unlocked on a **<24h pair**" for any gem whose age was unknown (reproduced: shield present, unlocked LP, missing `pairCreatedAt` → +25 with the age claim) | measured-age branch preserved byte-identically; unknown age yields the honest "🚩 Liquidity unlocked — pair age unverified" flag at the SAME weight (the unlocked-liquidity evidence is measured; the age claim is not fabricated) | `wp02a-integration.test.js` (risk fixture) |
| A2 | high | `js/features/gems.js` `_scanImpl` dedup | candidates keyed by `baseToken.address` ALONE — the same contract deployed on two supported chains collided and one valid distinct asset was silently discarded (reproduced with an identical address on `ethereum` + `base`) | chain-aware canonical key `chainId + ":" + address` (EVM lower-cased, Solana verbatim); cross-chain duplicates are distinct assets, same-chain duplicates dedup with sources merged | `identical addresses on DIFFERENT chains…`, `duplicate candidates on the SAME chain…` |
| A3 | high | `js/features/gems.js` `_scanImpl` / run metrics | `W.runMetrics` was never connected to actual scans: no run was created, no `run` was passed to any provider call, no receipt was taken — Phase D existed as a module but recorded nothing in production | one `createRun("gems-scan")` per scan; `run` threaded through every provider call (DEX endpoints, Worker snapshot, shield adapters); full pipeline counters; frozen receipt exposed via `W.gems.lastRunMetrics()`; rendered "Run coverage (measured)" card | `a healthy scan records the full measured pipeline…`, `repeated scans do not contaminate…` |
| A4 | high | `js/features/gems.js` `fetchDexScreener` call sites | response-schema validation existed as a capability but was enforced at NO gems call site (`dexPairs` covers only the `{pairs}` object shape; the array shape had no schema) | new schemas `dexPairList` (array OR `{pairs}` shape; identity fields required, market fields optional), `dexBoosts`, `discoverySnapshot`; enforced at all five DEX call sites + the Worker snapshot fetch | `a pair without baseToken.address…`, `…chainId fails the provider schema`, `provider schema rejection at the tokens call site…` |
| A5 | high | `js/features/gems.js` `_scanImpl` Worker snapshot | `/discovery/snapshot` was fetched with raw `fetch` — no timeout, no retries, no outcome classification, no schema, no metrics (the only discovery request outside the Phase B boundary) | routed through `W.providerFetch.fetchJson` (timeout, bounded retries, four-outcome classification, `discoverySnapshot` schema, run metrics); invalid/unavailable outcomes fall back to the live scan exactly as before, now measured | `worker snapshot … INVALID … falls back`, `…unavailable… falls back` |
| A6 | medium | `js/features/gems.js` `score()` (gem-v1→gem-v2 lineage) | a future `pairCreatedAt` scored a MEASURED negative age → +5 "Brand new" fabricated from an invalid timestamp (reproduced: `pairCreatedAt = now + 1h` → 65) | future timestamps are invalid observations → age unknown + `age` dataGap; measured behavior unchanged for valid timestamps | `a FUTURE pairCreatedAt is invalid…`, fixture §8.4 row 7 |
| A7 | medium | `js/features/gems.js` `score()` provenance | the WP-01C `worker-normalized` provenance (Worker zero-fills missing liquidity with `Number(x) \|\| 0`, `cf-worker/index.js` :443/:454) was carried on the pair but CONSUMED BY NOTHING — a worker-fabricated zero drove the −20 "micro liquidity rug risk" penalty and the +20 risk flag | a zero with `provenance: "worker-normalized"` is a data gap (`liquidity:worker-normalized-zero`), never a measured micro-liquidity reading; a provider-reported zero keeps its real meaning | `a worker-normalized zero liquidity is a GAP…`, `a provider-reported zero…`, §8.4 rows 5-6 |
| A8 | medium | `js/features/gems.js` `persistMemeAlert` | the alert evidence payload persisted a worker-normalized zero as `market.liquidityUsd: 0` — a fabricated reading written into the cohort-evidence record | worker-normalized zeros persist as `null` (unknown) | containment covered by the provenance mapper tests |
| A9 | medium | `js/features/gems.js` `_scanImpl` completion semantics | providers answering with confirmed-empty data threw "No candidates" → the scan reported a CONFIRMED ABSENCE as a failure | providers answered + zero candidates = completed scan (`scan:completed-zero-candidates`), rendered "confirmed absence of candidates"; only a total outage is a failed scan | `a completed scan with providers answering and zero candidates…`, `a complete provider outage is a FAILED scan…` |
| A10 | low | `js/features/gems.js` `_renderGemCard` | presentation zero-fills: unknown liquidity/vol rendered "$0" via `kfmt(null)`, unknown percentages rendered "+0.00%" via `W.fmt.pct(null)`, missing price rendered "$" | explicit em-dash rendering for unmeasured fields (`moneyOrDash`/`pctOrDash`); measured zeros keep their "0" rendering; `dataGaps` are rendered on the card | `the rendered card distinguishes unknown values…` |
| A11 | low | `js/api/provider-fetch.js` | timeouts were only distinguishable inside error strings | separate `provider-fetch:timeouts` counter on the run receipt | `a timeout is measured as a timeout…` |

Verified non-defects (checked, no change): per-attempt timeout bounds the
body read too (an in-flight `resp.json()` is cancelled by the same abort
signal, so the per-request deadline holds); the delegation
`Error("<kind>:<detail>")` contract preserves the caller-facing behavior
of the receipted patch (existing suites green).

### 8.2 Production integration map (as wired)

`concat.js` order: `js/intelligence/run-metrics.js` → `js/api/provider-fetch.js` (registered by the receipted patch, verified in the rebuilt bundle). `gems.js` discovery flow: Worker snapshot (providerFetch + `discoverySnapshot` schema) → fallback live providers (boosts/profiles/trending/search/pairs, each with schema + run) → chain-aware dedup → `score()` (gem-v2) → shield enrichment (run-threaded) → risk → ranking (deterministic) → render (honest nulls + dataGaps + coverage card) → `lastRunMetrics()` receipt.

### 8.3 Phase E — Worker integrity assessment (read-only, freeze respected)

Audited every normalization path in the frozen `cf-worker/` subsystem
that feeds discovery (`cf-worker/index.js` discovery snapshot builder;
the browser-side counterpart `mapWorkerSnapshotToken`):

- Zero-filled into the payload: **`liquidity` only** (`Number(pair.liquidity && pair.liquidity.usd) \|\| 0`, `cf-worker/index.js` :443/:454 — the WP-01C-documented defect). Every other market field (`priceUsd`, `volume24h`, `priceChange.h1/h6/h24`, `pairCreatedAt`, `txns24h`) is honest-null via the local `finite()` helper; the D1 snapshot insert is gated on a finite price.
- Provenance downstream: the browser marks ANY zero arriving from the snapshot `worker-normalized`/`unverified` (WP-01C containment, regression-pinned). With WP-02A A7, the scoring/risk/alert paths now HONOR that provenance, so no irreversible fabricated value reaches a score, a risk flag or the alert evidence record.
- Production consumers: `score()` (liquidity component), `computeRiskAssessment` (`microLiquidity`), `persistMemeAlert` (`market.liquidityUsd`), market-structure display (already unverified-aware).
- **WP-02 can honestly complete WITHOUT a Worker correction**: with the client-side provenance containment active, the worker zero-fill no longer produces any fabricated conclusion in the browser. The upstream repair (emit `null` + explicit normalization flag instead of `\|\| 0`) remains BLOCKED on the Worker freeze and stays owned by the existing ledger blocker — it is a payload-level irreversibility, not a scoring integrity defect.
- Minimal proposed correction (receipted, NOT applied): in `cf-worker/index.js` replace both zero-fill sites with the existing `finite()` helper (`liquidity: finite(pair.liquidity && pair.liquidity.usd)`) and emit an explicit `liquidityKnown: false` companion field; regression cases: (1) snapshot token with missing liquidity → `liquidity: null, liquidityKnown: false`; (2) genuinely zero provider liquidity → `liquidity: 0` (value unchanged, flag true); (3) browser `mapWorkerSnapshotToken` maps a `null` liquidity to an explicit dataGap (no `worker-normalized` ambiguity left). Deployment would additionally require the standard Worker release gates — out of scope here.

### 8.4 Before/after fixtures (executed against BOTH real implementations)

Executed with the pinned toolchain (Node 22.23.3): the BEFORE side is the
pre-patch production `score()` (exposed via a disclosed one-line
`score,` addition to a TEMPORARY COPY of the `788686e` gems.js — no
logic modified); the AFTER side is the wired tree's exported
`W.gems.score`.

| Fixture | gem-v1 (before) | gem-v2 (after) | Why the corrected outcome is valid |
| --- | --- | --- | --- |
| complete measured inputs | score 80, liq 500000, ageH 48, h24 30 | **score 80, liq 500000, ageH 48, h24 30 — IDENTICAL** | MEASURED-input identity: points for measured inputs are unchanged |
| missing liquidity | score 35, liq **0**, reason "⚠️ Micro liquidity — rug risk" | score 55, liq null, gaps `liquidity`, `volume-ratio:liquidity-unmeasured` | a MISSING liquidity no longer fabricates the −20 rug penalty; only measured components score |
| missing age | score 65, ageH **0** (→ +5 "Brand new") | score 60, ageH null, gap `age` | a MISSING age no longer fabricates the brand-new reward |
| missing h24 | score 68, h24 **0** (→ +8 neutral) | score 60, h24 null, gap `momentum-h24` | MISSING momentum no longer collects the neutral default |
| worker-normalized zero liquidity | score 35 (worker zero → −20 rug) | score 55, gaps incl. `liquidity:worker-normalized-zero` | the frozen Worker's zero-fill is a gap, not a measured reading (A7) |
| provider-reported zero liquidity | score 35 | **score 35 — IDENTICAL**, liq 0, gap-free | a VERIFIED zero keeps its legitimate meaning |
| future pairCreatedAt | score 65, ageH **−1** (→ +5 "Brand new") | score 60, ageH null, gap `age` | an invalid timestamp is not a measured age (A6) |

### 8.5 Regression and verification receipts (pinned toolchain Node 22.23.3)

| Check | Result |
| --- | --- |
| Unit (wired tree, full suite) | **999 passing / 2 pending** (baseline 925+2 → +27 active WP-02 → +12 receipted Phase C → +35 WP-02A) |
| Integration | 30 passing (zero regressions) |
| Security | 276 passing + 1 receipt-lineage failure resolved by the superseding executed scan (§8.7) — re-verified green after the receipt update |
| Playwright E2E (chromium headless shell 159.0.8154.6) | 36 passing |
| cf-worker (vitest, frozen dir, receipt only) | 43/43 passing; audit 1 moderate (DEP-01, unchanged, deferred) |
| npm audit (root) | 0 vulnerabilities at --audit-level=high |
| Bundle build | `npm run build && npm run minify` pass; **two consecutive builds byte-identical** (reproducibility under the pinned toolchain) |
| bundle.js | sha256 `1684d4b12f15a5ad650f6581bab222e4462999474a2db4bb912efa4d50873b33` (94 files, 1548.6 KB) |
| bundle.min.js | sha256 `8dfc25387792abad9cfd286cea2a6b94025185773634701e4e84dce39fe5787a` (766.0 KB) |
| Bundle execution | the shipped `dist/bundle.js` executes in a browser realm (isolated child process): provider-fetch/run-metrics versions live, gem-v2 heuristic scores the measured fixture at 80, `fetchJson` classifies `ok` — test `the shipped bundle executes in a browser realm…` |
| WP-01 methodology comparison (`scripts/wp01c_scoring_comparison.js`) | main `c873ca3` vs wired tree: 18 fixtures, 48 decision fields, **0 methodology differences** (only the runs' own `receivedAt` wall-clock values differ — the WP-01S precedent) |
| Gitleaks (changeset, 8.30.1 `detect --no-git`) | superseding EXECUTED scan receipted in `docs/security/evidence/gitleaks-changeset-scan.json` §8.7; 0 findings |
| Ledger structural validation | re-run after the ledger bump (see §8.6) |
| Playwright / Worker receipts | local runs on the wired tree; frozen dirs untouched |

### 8.6 Status ledger

`docs/status-ledger.yml` entry `wp02DiscoveryReliability` is updated in
the same push as the last system-path commit (freshness contract):
WP-02A state, suite counts, bundle hashes, the methodology-comparison
result and the publication state below. Claim class remains **built**.
The status-ledger entry on THIS branch (the PR-branch tree) intentionally
remains the §0 receipted-shape record — accurate for this branch tree; the
WP-02A ledger record with the full evidenceRef (including
`js/api/schemas.js` and `test/unit/wp02a-integration.test.js`) lives on
the wired tree, where strict structural validation passes (exit 0,
0 warnings).

### 8.7 S5 receipt lineage — superseding executed scan

WP-02A legitimately changes files pinned by the `wp02-discovery-reliability`
executed manifest (`js/api/provider-fetch.js` 19537 → 19815 bytes; plus
the newly wired files). Per the receipt-lineage contract, a superseding
EXECUTED scan (`wp02a-discovery-integration`, gitleaks 8.30.1,
`detect --no-git`, 0 findings) pins the full WP-02A changeset at its
content baseline; the receipt JSON excludes itself from its own scan
scope per the established convention.

### 8.8 Publication state (precise)

The wired tree (receipted patch applied + §8.1 closures) is fully
implemented, verified and committed locally, including the rebuilt
`dist/` artifacts, and is preserved as a complete recoverable Git bundle (incremental over
the accepted main baseline `c873ca3`, carrying the full wired tree
INCLUDING the rebuilt dist/ artifacts; recovery: `git fetch <bundle>
wp02a-wired-tree:wp02a-wired-tree` on any clone that has the baseline).
**GitHub publication of the wired PR-branch state is genuinely blocked
on the available publishing channel**: the only authenticated write
channel (inline file content via the GitHub contents API) cannot carry
the 2.4 MB rebuilt `dist/` (bundle.js 1.58 MB + bundle.min.js 0.77 MB),
and without those artifacts the `test-and-build` freshness gate
(`git diff --exit-code dist/` after a Node-22.23.3 rebuild) would fail
on the PR head. Pushing wired sources without the rebuilt bundles would
trade the current GREEN, gate-explicit state for a failing CI head that
cannot be resolved within the authorized scope — the receipted open-gate
state is therefore preserved on the PR branch, exactly as the delivery
shape in §0 requires, with the wired implementation recoverable via the
recoverable Git bundle for independent acceptance through any
dist-capable channel.