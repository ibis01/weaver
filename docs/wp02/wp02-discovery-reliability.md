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
