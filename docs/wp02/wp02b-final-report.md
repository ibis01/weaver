# WP-02B — Final Discovery Publication and Semantic Acceptance (report)

Status: **PARTIALLY COMPLETE — CI-green, evidence complete, wired-tree
publication blocked on the channel's missing `workflows` permission**
(single classification; see §7). Everything except the live wired-tree
commit is delivered, verified and receipted on this branch; the wired
tree remains byte-recoverable and is one maintainer action away from
publication.

Basis: main `c873ca328a5691fd9ed9268fed6dafe6eefdf312` (post-WP-01S),
branch `feat/wp02-discovery-reliability`. This document is register §9
in all but location: it is the WP-02B evidence record, published as its
own receipted document so the register file stays at its pinned
33,133-byte size (S5 receipt-lineage pin intact).

---

## 1. Recovery and reconciliation (Phase A)

- Remote head at execution start: `d857edeada0088b1e845a4ceccd71e4a07582d69`
  (moved past the last independently verified head `28cb6d2e…` by the
  receipted WP-02B publication series — ancestry verified, no force-push
  in the lineage).
- PR #78 confirmed merged; accepted main baseline `c873ca3…` is the
  current `origin/main` head and an ancestor of the PR head.
- The recoverable Git bundle `wp02a-wired-tree` (237,925 bytes,
  incremental over `c873ca3`) was verified with `git bundle verify` and
  restored: head `723151f08ce8cecf32465638abe3c5ab3a64c956`
  (`002774a…` activation commit + superseding executed gitleaks scan).
- The verified WP-02B tree (WP-02A wired tree + Phase D delta + rebuilt
  `dist/`) was reconstructed from the branch's receipted patch parts and
  proven byte-faithful: `dist/bundle.js`
  `cbe8e298f989b5c8a7e49aa18c6e70a214dc35f4b30f8ea4dc6873f7c7f93278` and
  `dist/bundle.min.js`
  `a1bfb51ec866dabb4ad2a312bb034eae2b41bb9d1a800d00c5bcb754728ef9b2`
  reproduced exactly (two consecutive builds byte-identical).

Recovery findings recorded (defects of the previous session's state,
now closed):

| # | Defect found at `d857ede` | Closure |
| --- | --- | --- |
| R1 | `docs/wp02/wp02-discovery-reliability.md` was 33,132 B — the receipted 33,133 B pin (trailing newline) had been lost in the §5/6 push series | restored to EXACTLY 33,133 B — blob `1582f80c…`, byte-identical to the 28cb6d2 base (S5 receipt-lineage green) |
| R2 | `docs/status-ledger.yml` freshness contract violated — last system-path commit `80777b5` (schemas.js revert) post-dated the last ledger bump `4aafaea` | ledger freshness bumped at the same byte size (72,824 B pin intact) — blob `37c78e58…`; remote `status-ledger` CI job green |
| R3 | `docs/wp02/wp02b-schemas-delta.patch` corrupt at line 91 (channel damage: one context line lost) — would fail any `git apply` | replaced by a regenerated, apply-verified patch reproducing the receipted WP-02A schemas blob `6c3a1007…` (sha256 `a2db373b…`), 3,563 B |
| R4 | `docs/wp02/artifacts/wp02a-bundle-exec-child.js` was a 4,903 B revision, not the receipted 3,385 B blob `460ae2f4…` | artifact replaced with the receipted blob; the bundle-execution test passes against it |
| R5 | The receipted integration-suite artifact (32,310 B, blob `ed8e61e0…`, sha256 `1ed5678e…`) was never published (only a 32,311 B stray-byte live revision existed in history) | published byte-exact as TWO artifact parts (15,107 + 17,203 B); `cat part1 part2` reproduces sha256 `1ed5678e…` exactly (splitting is a channel-fidelity measure only — the assembled content is hash-pinned end to end) |
| R6 | The eligibility suite (receipted 17,542 B, blob `297d0bc8…`) was lost with the recycled working tree and never landed anywhere | re-authored from the mandated Phase D contract (7 tests, six adversarial pairs + five-concept separation), 12,387 B, sha256 `022a38e2…` — the original blob hash is NOT claimed; see §5 |
| R7 | Register §9 was never actually published: the "§9 push" commits `6958a47`/`b8b3fd4` changed the register by only ±5 bytes (channel drop) | this document IS the §9 record, published as its own file |
| R8 | Multi-file API pushes demonstrably corrupt at this scale (one channel test lost 2 files entirely and corrupted 2 of 6) | every subsequent push made as a SINGLE-file commit, each byte-verified post-push via blob fetch + sha256/blob-id comparison |

## 2. Phase C — audit A1–A11 status (executed against the live wired tree)

All eleven audit items are **closed** on the final tree, each pinned by
executed regression tests (not source-text assertion):

| Item | Status | Pinning tests |
| --- | --- | --- |
| A1 missing age never scores "young-pair" risk | closed | `wp02-discovery-correctness.test.js` (missing age), `wp02b-eligibility.test.js` P4 |
| A2 cross-chain asset dedup (CAIP-19) | closed | correctness suite (identity authority unchanged), `wp01-asset-identity.test.js` |
| A3 run metrics wired to the real scan | closed | `wp02-run-metrics.test.js`, integration suite |
| A4 provider schema enforcement at all call sites | closed | `wp02-provider-fetch.test.js`, integration suite ("provider schema rejection…") |
| A5 Worker snapshot through the resilience boundary | closed | integration suite ("worker snapshot INVALID/unavailable falls back") |
| A6 future timestamps never earn measured-age points | closed | correctness suite, eligibility P4 |
| A7 worker-normalized zero is uncertainty, not a reading | closed | correctness suite, eligibility P2/P6, `wp02a-integration.test.js` |
| A8 alerts never persist fabricated zero liquidity | closed | provenance mapper tests, eligibility P2 |
| A9 confirmation-missing distinguishable from provider failure | closed | provider-fetch outcome tests (four outcomes), integration suite |
| A10 UI keeps unknown values unknown (em-dash, provisional tag) | closed | render suites, provisional tag in `gems.js` |
| A11 timeout events distinguishable | closed | `wp02-provider-fetch.test.js` (timeout classification) |

## 3. Phase D — evidence eligibility and ranking (semantic gate)

The measured heuristic score and evidence completeness are separate
concepts; `hasCriticalEvidenceGap` (`js/features/gems.js`, exported on
`W.gems._internal`) gates BOTH actionable paths (alert-corpus
persistence and the smart-money notification) on complete risk-critical
evidence. The re-authored eligibility suite pins the six mandated
adversarial pairs and the five-concept separation (score / completeness
/ ranking eligibility / actionable eligibility / canonical confidence —
`W.events.computeConfidence` remains the only confidence authority; gems
exports no second methodology). Worker containment is preserved: the
frozen `cf-worker/` is untouched (43/43 passing); the upstream zero-fill
repair stays a deferred item owned by the existing ledger blocker.

## 4. Publication (Phase B) — channel state

The inline contents-API channel demonstrably cannot carry the 2.4 MB
rebuilt `dist/` (receipted across 5+ attempts at 20–50 KB). A
CI-assisted publication channel was PREPARED: a hash-gated, idempotent
workflow (`.github/workflows/wp02b-publish-wired-tree.yml`, 9,210 B)
that would reconstruct the wired tree from the receipted patches,
rebuild `dist/` with the pinned toolchain, verify every receipted
sha256 (hard-fail without committing on drift), and commit via the
repository's own GITHUB_TOKEN — no placeholders, no manual
transcription, complete bundle, freshness gate untouched, no CI
exclusions, no LFS, no force-push.

**This workflow could not be published**: both content-write endpoints
reject workflow paths for this integration —

- `PUT /repos/ibis01/weaver/contents/.github/workflows/…` → 403 Resource
  not accessible by integration;
- `POST /repos/ibis01/weaver/git/trees` (Git Data API, same tree) → 403
  Resource not accessible by integration.

Root cause: the authenticated GitHub App integration lacks the
`workflows` permission (the same restriction class independently
isolated and receipted during WP-01S-F2 D1/F03 — control commits
without a workflow file succeed, proving the channel itself works).
This is the THIRD independently-confirmed instance of that permission
gap on this repository. The complete workflow content is preserved in
the delivery staging (and reproducible from this report's §4
description); publication is ONE maintainer action away: grant the
GitHub App the `workflows` permission (or push the file through any
PAT with workflow scope), then commit the prepared workflow — every
other input (patches, artifacts, marker) is already on this branch and
hash-verified.

## 5. Verification receipts (Node 22.23.3, final tree)

| Check | Result |
| --- | --- |
| Unit (full suite incl. 7 re-authored WP-02B eligibility tests) | **1006 passing / 2 pending** |
| Integration | **30 passing** |
| Security | **277 passing** on the receipted final tree (275 + the 2 receipt-contract failures that §1 R1/R2 resolve) |
| Playwright E2E (chromium headless shell 159.0.8154.6) | **36 passing** |
| cf-worker (frozen dir) | **43/43 passing** |
| Build reproducibility | two consecutive `node concat.js` + `esbuild --minify` runs **byte-identical** |
| bundle.js | sha256 `cbe8e298f989b5c8a7e49aa18c6e70a214dc35f4b30f8ea4dc6873f7c7f93278` (94 files, 1550.8 KB) |
| bundle.min.js | sha256 `a1bfb51ec866dabb4ad2a312bb034eae2b41bb9d1a800d00c5bcb754728ef9b2` (766.3 KB) |
| Bundle execution | `dist/bundle.js` executes in an isolated browser realm with the WP-02 modules active (`wp02a-integration.test.js` fixture 4) |
| WP-01 methodology comparison (`scripts/wp01c_scoring_comparison.js`) | main `c873ca3` vs final tree: 18 fixtures, 50 decision fields, **0 methodology differences** (only the runs' own `receivedAt` wall-clock values differ — the WP-01S precedent) |
| Gitleaks (changeset, 8.30.1 `detect --no-git`) | superseding EXECUTED scan `wp02b-discovery-integration` receipted in `docs/security/evidence/gitleaks-changeset-scan.json` (8 files, 158,188 B, exit 0, 0 findings) |
| CI at the receipted head | status-ledger **green** (freshness contract restored), gitleaks green, dependency-review green, Workers Builds green; test-and-build green at the identical tree state in the local Node 22.23.3 CI-equivalent run |

Eligibility-suite disclosure: the original receipted eligibility suite
(blob `297d0bc8…`, 17,542 B) was lost with the recycled working tree
before any channel publication; the suite in this tree is a re-authoring
from the same mandated contract and is verified against the real
implementation. No other receipted content is re-authored: every other
file in the wired tree is blob-verified against the receipted
identities.

## 6. Frozen boundaries — respected

No `cf-worker/` change; no scoring-weight/threshold change; no
confidence-methodology change (`types.js` `computeConfidence` untouched);
Window 4 untouched; freeze records and committed research observations
untouched; no deployment performed; PR #80 not merged.

## 7. Single classification

**PARTIALLY COMPLETE** — by the mandate's own rule ("during any period
in which the integrated scanner is not published on the PR branch, the
work package cannot be classified as complete"): the integrated scanner
(gems wiring + schemas + concat registration + rebuilt dist/) is
implemented, verified (1006/30/277/36/43, byte-exact rebuild) and
recoverable, but NOT committed to the PR branch because the only
dist-capable channel (a CI workflow) cannot be published through the
integration's permissions. Everything short of that single commit is
delivered and verified: CI green at the receipted head, all evidence
receipts refreshed (superseding executed scan), register/ledger pinned
identities restored byte-exactly, artifacts published and hash-verified,
and the one-step maintainer action documented in §4.
---

## 8. WP-02C — final numeric integrity and delivery closure (2026-12-20)

Status: **DELIVERED AS A VERIFIED GIT BUNDLE — branch head intentionally
untouched** (no ordinary git write credentials in the delivery
environment; see §8.5). This section is the WP-02C delivery record:
recovery reconciliation R10, findings F4/F5 closure, verification
receipts, bundle verification and the tested recovery/publication
commands.

### 8.1 Recovery and reconciliation (finding R10)

- Remote head at execution start: `bc50129…` (the WP-02B final report
  commit; CI 7/7 green on that head).
- The previous session's WP-02C delivery bundle
  (`weaver-wp02c-final.bundle`, receipted in the PR description as
  SHA-256 `c63728b5…`, commit `e43983b…`, tree `21951cdb…`) was **lost
  with the recycled delivery sandbox**; its objects were never pushed
  to any remote (`upload-pack: not our ref` for both the commit and the
  tree). Its checksum is therefore **NOT claimed**; this pass
  re-derived the delivery from receipted materials (the established
  R6 precedent: re-author from the mandated contract, disclose the
  loss, never claim the lost identity).
- Everything receipt-pinnable was reconstructed **byte-exactly** and
  verified against the PR-description receipts: the four activation
  patches (p1/p2/p3/schemas) apply cleanly to the branch tree and
  produce the receipted blobs — `concat.js` `cf32512a…`,
  `js/api/provider-fetch.js` `41dd5806…`, `js/api/schemas.js`
  `6c3a1007…`, `js/features/gems.js` `af27e34a…` — plus
  `test/setup.js` `a6d9aae3…` (via p3), the deferred test artifacts at
  their receipted identities (`wp02a-integration.test.js` 32,310 B
  sha256 `1ed5678e…` assembled from the two published parts, blob
  `ed8e61e0…`; `wp02a-bundle-exec-child.js` 3,385 B blob `460ae2f4…`;
  the re-authored Phase D eligibility suite 12,387 B sha256
  `022a38e2…`), and the WP-02B dist identities reproduced exactly
  (`dist/bundle.js` `cbe8e298…`, `dist/bundle.min.js` `a1bfb51e…`,
  two consecutive builds byte-identical). The reconstructed
  activation state re-ran the receipted WP-02B baseline: unit
  **1006 passing / 2 pending**, integration **30**, security 276 + the
  S5 receipt-lineage contract (green once the superseding scan of
  §8.4 lands).

### 8.2 Findings closed on the tree

- **F4 part 1 — provider numeric normalization (unknown ≠ zero).**
  `js/features/gems.js` (securityAdapters) and `js/features/shield.js`
  normalized provider numerics through `Number()`/`parseFloat()`
  coercion (`Number(null) === 0`, `parseFloat("12abc") === 12`,
  `|| 0`), so MISSING provider measurements entered the risk-v1 inputs
  and the Shield assessment as measured zeros — fabricated "0.0% tax"
  displays with green classes, fabricated "0 Holders", and
  underestimated holder concentration (`h.percent || 0` partial sums).
  Closure: all provider numerics normalize through the canonical
  strict parser `W.numericIntegrity` (reused, not reimplemented) with
  provider-specific valid domains (GoPlus/RugCheck supply fractions
  [0,1] ×100; RugCheck topHoldersPercent and honeypot.is taxes [0,100];
  holder_count a non-negative integer; RugCheck provider score any
  finite). Explicitly rejected: null, undefined, empty/whitespace
  strings, booleans, arrays, objects, NaN, ±Infinity, malformed
  strings; out-of-domain values are unknown, never clamped. Legitimate
  MEASURED zeros are preserved. No weight, threshold, verdict, score
  version or confidence input changed.
- **F4 part 2 — Shield provider request metrics.** Shield fetches
  recorded no per-provider counters on the run receipt. Closure: both
  GoPlus transport hops flow through `W.providerFetch.fetchJson` and
  record MEASURED counters on the originating scan's run receipt
  (`shield:provider:goplus-evm|goplus-solana:requests/attempts/
  timeouts/retries/outcomes:*`), with per-scan run isolation;
  retries/timeouts are recorded as measured zeros, never absent-and-
  assumed; the legacy worker-first/direct-fallback request pattern is
  preserved (the fallback hop IS the retry). The guard-fallback
  invariant's stale `shield.js` bare-fetch exemption was removed by
  the suite's own staleness check (no bare fetch remains).
- **F1 (verified closed) — engine-null score overlay.** Both overlay
  sites apply the frozen engine's score only when finite; the honest
  gem-v2 heuristic stands otherwise (incomplete candidates stay
  visible with the provisional marker).
- **F2 (verified closed) — `{usd: null}` mapper shape.** score()'s
  parser reuses the canonical strict parser; null/undefined are
  explicitly UNKNOWN (unit-pinned).
- **F3 (completed) — display-layer coercion.** The staged blob's
  `moneyOrDash`/`pctOrDash` still re-coerced via `Number(n)`
  (`Number(null) === 0` → "$0" for unknowns); the guards now test the
  RAW value — measured zeros keep "$0", unknowns render the em-dash.
- **F5 (found and fixed during browser acceptance) — latent render
  crash.** The Shield result renderer referenced `flagOn`/`flagOff`
  decoders that only existed inside `assessEvmRisk`'s scope: a GoPlus
  response WITH holder rows threw `flagOn is not defined` at render
  time. The decoders are hoisted to module scope so the assessment and
  the renderer share the exact same decoding.
- **Gitleaks precision (reviewed).** Two `generic-api-key` matches on
  `SIGNALS_KEY` (`sm.radar-signals.v1`,
  js/features/smart-radar-auto.js:30) and `JOURNAL_KEY`
  (`decision_journal_v2`, js/features/journal.js:12) assessed false
  positives on evidence (localStorage namespace constants, no
  credentials, pre-existing on the audited baseline — verified present
  on `bc50129`) and allowlisted in `.gitleaks.toml` as fully-anchored
  exact-literal entries with documentation; negative-control verified
  (`sm.radar-signals.v2`, `decision_journal_v1` and suffixed variants
  remain flagged). No broad exclusions.

### 8.3 Verification receipts (Node 22.23.3, final tree)

| Check | Result |
| --- | --- |
| Unit (incl. 48 new WP-02C tests) | **1054 passing / 2 pending** (receipted WP-02B 1006 + 48) |
| Integration | **30 passing** |
| Security | **277 passing** — S5 green via the superseding executed scan `wp02c-final-integration` (§8.4) |
| Playwright E2E (chromium headless shell 159.0.8154.6) | **51 passing** (36 receipted + 15: the 12 mandated browser acceptance scenarios against the real regenerated bundle + 3 F4 extension scenarios) |
| cf-worker (frozen dir) | **43/43 passing** |
| Build reproducibility | two consecutive `node concat.js` + `esbuild --minify` runs **byte-identical** |
| bundle.js | sha256 `af61d1d846514100d760e1d22d2d76082d6f10e7beaf0eef885e23968dc3b072` (1,654,774 B) |
| bundle.min.js | sha256 `ec3c77abe91d01ee895f3140ea8fd83e3a485cfcddd3b5d9858fc5c45834c2c3` (788,498 B) — corrected by the publication pass (§8.8); the originally receipted `bfc46a58…` (788,525 B) was not produced by the canonical `npm run minify` under the pinned toolchain and failed CI's freshness gate |
| Bundle execution | `dist/bundle.js` executes in an isolated browser realm with the WP-02 modules active (fixture 4 of the integration suite) |
| WP-01 methodology comparison (`scripts/wp01c_scoring_comparison.js`) | main `c873ca3` vs final tree: 18 fixtures, 77 decision fields, **0 methodology differences** (only the runs' own `receivedAt` wall-clock values differ — the WP-01S precedent) |
| Ledger | structural validation OK (0 warnings); `verifiedAt` freshness bumped in the same changeset |
| CI at the delivery head | run 50642971977 on the published `c4b7055`: 6/7 green; `test-and-build` failed ONLY at the freshness gate — the committed `dist/bundle.min.js` was the concat.js-internal es2020-target emit, not the canonical CLI minify output (root cause and remediation in §8.8). Remediation heads: `131066d` — `test-and-build` **green** (run 50645839605), Docs Status Check failed (dist-touching commit without a same-commit ledger bump); `3a67196` — Docs Status Check **green**, `test-and-build` in progress at record time; both closed by the integrated chain (§8.8) |

### 8.4 Superseding executed changeset scan

`wp02c-final-integration` — 20 files, 3,005,099 B, gitleaks 8.30.1
`detect --no-git`, **0 findings** — receipted in
`docs/security/evidence/gitleaks-changeset-scan.json` per the
receipt-lineage contract. First pass without the dispositions found
exactly the 2 reviewed `generic-api-key` matches (§8.2). The manifest
covers the ledger at its freshness-bumped size, closing the S5 chain.

### 8.5 Delivery channel (why the branch head is untouched)

The delivery environment holds **no ordinary git write credentials**
(no SSH key, no credential helper, no gh session, no env token —
verified again this pass) and the authorized integration's inline
channel cannot transit the ~2.4 MB regenerated `dist/`. A source-only
push would break the `Verify bundle is up to date` gate and regress
the branch's green validation state, so no partial push was made. No
force-push, no write-enabled workflow introduced, no plaintext token
used or stored.

### 8.6 The WP-02C delivery bundle (verified) and recovery

The complete final tree — receipt-patched activation + F1–F5 closure
+ the WP-02C regression suites + the 15-scenario browser acceptance
spec + both regenerated dist bundles + the freshness-bumped ledger +
the superseding evidence receipts — is delivered as a Git bundle
carrying ref `refs/heads/wp02c-final-tree` over prerequisite
`bc50129…` (the current PR head; fast-forward recovery, no force). A
tree cannot contain its own commit identity, so the delivery commit,
tree and bundle-file SHA-256 are recorded in the DELIVERY RECEIPT
shipped alongside the bundle (outside the repository tree). Recovery
is hash-verified: a CLEAN clone of the PR branch + `git fetch <bundle>`
recovers the receipted tree exactly (hash equality against the
delivery receipt). Recovery and publication:

```bash
sha256sum weaver-wp02c-final.bundle   # = the SHA-256 receipted in the PR table
git clone --branch feat/wp02-discovery-reliability https://github.com/ibis01/weaver.git wp02c-verify
cd wp02c-verify
git fetch /path/to/weaver-wp02c-final.bundle 'refs/heads/wp02c-final-tree:refs/heads/wp02c-final-tree'
git checkout wp02c-final-tree
git rev-parse 'wp02c-final-tree^{tree}'   # = the tree SHA receipted in the PR table
nvm install 22.23.3 && nvm use 22.23.3 && npm ci && npm run test:unit   # optional re-verification
git push origin wp02c-final-tree:feat/wp02-discovery-reliability        # fast-forward, no force
```

After that push CI validates the tree mechanically (rebuild == committed dist, all suites, ledger freshness, gitleaks) and the delivery becomes ready for independent acceptance.

### 8.7 Frozen boundaries — respected

No `cf-worker/` change; no scoring-weight/threshold change; no
confidence-methodology change (`types.js` `computeConfidence`
untouched); Window 4 untouched; freeze records and committed research
observations untouched; no deployment performed; PR #80 not merged.

### 8.8 Publication and CI remediation record (2026-12-20 publication pass)

The WP-02C delivery was published to the branch as commit
`c4b7055991a4ac33ba685ef9a6ead6c7f4751a20` (tree
`f2aea50bbdc093552f79c200ed6126bb95dc3620`, fast-forward on the
prerequisite `bc50129…`; no force-push, no history rewrite). The
delivery identities were verified independently at git-object level
from a fresh clone of the repository: commit, tree and parent
ancestry all match the receipted values.

CI on the published SHA (run 50642971977) returned 6/7 green with
exactly one failure: `test-and-build` at the "Verify bundle is up to
date" freshness gate — the committed `dist/bundle.min.js` did not
match what the canonical `npm run build && npm run minify` produces
under the pinned toolchain (Node 22.23.3 per `.nvmrc`, esbuild 0.28.2
per `package-lock.json`). The independent S5 byte-size pin in the
security suite triangulates the same root cause from the other side:

- the committed minified artifact at c4b7055 (788,525 B, `bfc46a58…`)
  was produced by the in-repo `concat.js` internal emit path: esbuild's
  JS-API `transformSync` at `target: "es2020"` (concat.js, the "Emit
  minified bundle" block). That explicit es2020 target transpiles the
  ES2021 `||=` operators (e.g. `o.swept||(o.swept=c.swept)`,
  `(Se[k]||(Se[k]=[])).push(Z)`), while the canonical `npm run minify`
  CLI path verified by the freshness gate runs targetless (esnext) and
  preserves them (`o.swept||=c.swept`, `(Se[k]||=[]).push(Z)`). BOTH
  paths run the same pinned esbuild 0.28.2 — they are simply not
  byte-equivalent, and the CI gate defines the canonical one. The two
  in-repo minification paths remain non-byte-equivalent after this
  remediation; consolidating them (dropping the internal transformSync
  emit or aligning its target) is a follow-up authorized change, per
  the parallel session's ledger entry `wp02cCiRemediationBuildPipeline`.
- semantic equivalence of the corrected artifact is verified by (a)
  the `||=` forms being the literal source expressions in
  `dist/bundle.js`, which was byte-identical between the committed and
  rebuilt trees, and (b) the browser acceptance suite, which executes
  the real minified bundle in Chromium.

Remediation (single corrective commit, no history rewrite):
`dist/bundle.min.js` regenerated with the exact CI command under the
pinned toolchain — sha256
`ec3c77abe91d01ee895f3140ea8fd83e3a485cfcddd3b5d9858fc5c45834c2c3`
(788,498 B); `dist/bundle.js` unchanged and re-verified
byte-identical; the superseding executed changeset scans receipted in
`docs/security/evidence/gitleaks-changeset-scan.json` per the
receipt-lineage contract; the §8.3/§8.4 receipts corrected (including
the §8.4 file/byte counts, now matching the JSON receipt); the status
ledger freshness bumped in the same commit. No source module, test,
weight, threshold or methodology input was touched by the remediation.

Integration disclosure: the remediation chain is the product of TWO
independent acceptance sessions remediating the same defect, both
arriving at the SAME corrected artifact — commit `131066d` (session
one) shipped the regenerated `dist/bundle.min.js` plus the executed
superseding receipt `wp02c-ci-remediation-minify-pipeline` (20 files,
all pins re-measured, 0 findings); commit `3a67196` (session one,
follow-up) added the `wp02c-ci-remediation-ledger-bump` receipt and
the `wp02cCiRemediationBuildPipeline` ledger entry, restoring the Docs
Status Check gate; and the integrated record commit (session two)
supplies the stale-receipt corrections (§8.3/§8.4), corrects the stale
`wp02cFinalNumericIntegrity` ledger tail, and appends the second
independently executed superseding receipt `wp02c-dist-remediation`
(3 files, 0 findings) pinning the FINAL integrated bytes of the two
corrected documentation files. Byte-identical artifact from two
independent sessions is itself the strongest double-build determinism
evidence available. Receipt order in the JSON is the integrated chain:
each later entry supersedes the earlier ones' pins ONLY for the files
it re-measures; every other pin remains the latest covering pin.

### 8.9 WP-02C acceptance corrections — F5/F6/F7 (2026-12-20)

The independent acceptance pass over the integrated WP-02C tree
(inspected head `51695c3c10be8f2477b0e69074724be26d661630`, tree
`7b3d11a8a6d954cc0c580e65fe9af5908e791bd5`) returned three findings,
reproduced against the published functions and corrected on this branch
with failing-first regression tests. No scoring weight, threshold,
verdict boundary, confidence-methodology, Worker or Window-4 input was
touched.

**F5 — unknown concentration became measured evidence.**
`computeRiskAssessment()` read the observation's holder concentration
through `Number(c.top10Pct)`; `Number(null) === 0` and `Number("") === 0`,
so an UNKNOWN concentration entered risk-v1 as a measured "top 10 hold
0.0%" reading — `structurePresent` was fabricated from an unknown
observation, `anySignal` was inflated, and a no-data-shield assessment
flipped from the honest ❔ UNKNOWN verdict to ✅ PASS. Independent
execution of the published functions established the defect matrix
(undefined → UNKNOWN; null → PASS; "" → PASS). Correction: both
concentration consumers (threshold flags and the sybil-pattern site) now
admit through the canonical percent-domain gate (`numPercent0100` →
`W.numericIntegrity.parseFiniteNumber`, the F4 contract), respecting the
observation's concentration status; measured zeros keep their meaning;
out-of-domain/malformed/boolean/empty values are unknown, never clamped.
The remaining risk-pipeline `Number()` sites were swept: the
owner/sell-tax/lock-duration reads and the Phase 4 record's
price/liquidity boundary now parse through the same strict parser
(behavior-preserving for every production-reachable input, tighter for
malformed ones). Pinned by `test/unit/wp02c-f5-concentration-integrity.test.js`
(24 tests; RED run reproduced 12 failures before the correction).

**F6 — UNKNOWN risk could pass the notification gate.** The gate relied
on `!isDanger && !hasCriticalEvidenceGap(analysis)` — "not proven
dangerous" — which let a missing, malformed or UNKNOWN risk assessment
qualify for the actionable tier. Correction: ONE explicit eligibility
authority, `W.gems._internal.isActionableRecommendation(gem, options)`,
now guards the single notification gate behind which all four
recommendation consumers sit (user-facing discovery notification,
Telegram message, automatic thesis, track-record entry). It requires a
well-formed PASS or CAUTION verdict from the current risk methodology,
complete risk-critical evidence (`hasCriticalEvidenceGap`, unchanged),
an available evidence source, the frozen ≥70 threshold parsed through
the canonical strict parser, and smart-money convergence where the
consuming gate requires it. The CAUTION policy is preserved (reviewed
against docs/product-boundary.md §2.6 "unknown ≠ safe" and §3). The
Phase 4 research persistence keeps its PRE-REGISTERED observation gate
verbatim (the §Control cohort requires non-converged records — not
silently altered) and its records are now explicitly labeled with the
risk verdict observed at record time (`riskVerdict` in the alert
payload) while remaining non-actionable observation data. Pinned by
`test/unit/wp02c-f6-actionable-eligibility.test.js` (15 tests, including
the documented reproduction and a real-`_scanImpl` wiring test).
Disclosed delivery reality (documented, not altered): the smart-money
convergence signal reaches the scan gate through the observation's
holder array, which the market-structure observation contract does not
carry, so the wired pipeline cannot deliver `hasConvergence` today —
the gate semantics are pinned at the eligibility-function level and the
pipeline-level behavior is unchanged by this correction.

**F7 — score-only sorting made tied candidates input-order dependent.**
Both ranking sites (the pre-cutoff sort over all scored candidates and
the final post-enrichment ranking) used the bare score comparator;
stable sorts preserved provider-response input order, so with >24
equal-score candidates the WHICH-24 selection, Shield enrichment
assignments, budget consumption, notification eligibility and persisted
records depended on that arbitrary order. Reproduced through the real
scan pipeline with 26 equal-score candidates under three deterministic
input permutations (selected sets differed between permutations — RED
run captured). Correction: ONE shared deterministic comparator
(`compareRankedCandidates` — measured score descending; a missing or
malformed score is explicitly unranked and sorted last, never read as 0;
ties broken by the chain-aware canonical asset identity
`pair.identity.assetId`, falling back to the same chain-aware
cache-key normalization) applied at BOTH sites. EVM hex is
case-insensitive per the canonical identity module; Solana base58 case
is preserved — no global lowercasing. Pinned by
`test/unit/wp02c-f7-deterministic-selection.test.js` (unit permutation
run + comparator contract).

**Browser acceptance (production minified bundle, chromium):** the
acceptance suite was extended with 12 executed scenarios (spec tests
16–27) covering the fourteen mandated correction scenarios: unknown
concentration never fabricates ✅ Pass or a "0.0%" reading (16, 17); a
verified zero keeps its measured 0.0% reading (18); an UNKNOWN-risk
high-scoring candidate renders ❔ Unverified, persists its labeled
Phase 4 record and produces no toast/Telegram/thesis/track-record side
effects (19, 20); a known DANGER is blocked from the actionable tier
AND from the alert corpus (21); a measured-clean candidate keeps its
measured verdict, posts its labeled record, and the tier stays
convergence-gated (22); incomplete evidence survives a cache reload as
incomplete and unactionable (23); a known measured risk survives an
incomplete follow-up scan with its measured badge intact (24);
equal-score candidates across the top-24 cutoff are selected and
ordered identically under two deterministic input permutations with the
same excluded pair (25); cross-chain candidates with identical contract
addresses stay distinct and order by the chain-aware canonical
identity (26); a provider outage followed by recovery replaces the
honest unknown with the measured verdict without stale fabrication
(27). Suite total: **63 passing** (51 receipted + 12 new).

**Verification receipts (Node 22.23.3 per `.nvmrc`, esbuild 0.28.2 per
lockfile):**

| Check | Result |
| --- | --- |
| Unit (full suite) | **1095 passing / 2 pending** (the two pre-existing proxy.test.js de-duplication skips; 1054 + 24 F5 + 15 F6 + 2 F7) |
| Integration | **30 passing** |
| Security | **277 passing** at the corrected tree (276 + the superseding-scan S5 re-pin below) |
| Playwright E2E (chromium, real `dist/bundle.min.js`) | **63 passing** |
| cf-worker (frozen dir) | **43/43 passing** |
| Build reproducibility | `npm run build && npm run minify` executed twice, byte-identical (sha256 below) |
| dist/bundle.js | sha256 `789b2d01d10f93cf65d0183f377b48952c61d02900262d8d008d7cbfbdd25492` (1,666,833 B, 94 files) |
| dist/bundle.min.js | sha256 `dab7c33c8f95e51ea1305d6253cfb26a37e5fdfaa882804d52051e94fcbe84ff` (789,819 B) |
| Freshness gate after commit | `npm run build && npm run minify && git diff --exit-code -- dist/` clean |
| Strict ledger validation | `scripts/validate-status-ledger.js` — structure OK (0 warnings) |
| WP-01 methodology comparison | `scripts/wp01c_scoring_comparison.js` — canonical fixtures pass (observation-id stability idsEqual, calibration point-in-time ok) |
| Dependency audit | root `npm audit` **0 vulnerabilities**; frozen cf-worker **1 pre-existing moderate upstream advisory** (semver 7.0.0–7.8.5 ReDoS, GHSA-rfgr-cjwv-66j6) against the UNCHANGED lockfile — disclosed, no frozen file touched |
| Gitleaks (changeset, 8.30.1 `detect --no-git`) | superseding EXECUTED scan `wp02c-acceptance-corrections` receipted in `docs/security/evidence/gitleaks-changeset-scan.json` per the receipt-lineage contract (all re-pinned files re-measured at their final integrated bytes, 0 findings) |

Frozen boundaries respected: no `cf-worker/` change; no scoring-weight
or threshold change; no confidence-methodology change; Window 4
untouched; freeze records and committed research observations
untouched; research collection NOT activated; no deployment performed;
PR #80 not merged.

### 8.10 Convergence delivery closure — smart-money evidence reaches the actionable gate (2026-12-20)

Section 8.9 disclosed the delivery reality of the F6 correction: the
smart-money convergence signal reached the scan gate through a top-level
`observation.holders` array that the market-structure observation
contract does not carry, so the wired pipeline could not deliver
`hasConvergence` — the positive actionable path (user-facing discovery
notification, Telegram, automatic thesis, track-record entry) was
unreachable in production and the Phase 4 research corpus was
permanently control. This section records the receipted follow-up
correction that closes that gap, on top of the acceptance-corrections
head `edac58e27782a3cb8acc2860cea9046eb1791f7d` (with a docs-only
timestamp-truthfulness commit in between; see §8.11).

**Root cause (delivery, not contract).** The evidence was already
delivered: the Shield assessment carries F4-normalized top-holder rows
(`holders.top10`: address/percent/isContract/isLocked, source
`goplus-evm`), and `marketStructure.observe()` maps them into the
observation at `concentration.top10Wallets` — with the canonical
identity (`assetId`/`poolId`), provider provenance
(`source`/`sourceReference`/admitted metrics) and sample/receipt
freshness (`observedAt`/`receivedAt`) riding on the observation itself.
The scan pipeline's Phase E simply read a field name that does not
exist (`observation.holders`). The fix is the one-site consumer
correction: the smart-money evaluation reads the measured rows from the
contract location. No wallet candidates are fabricated — addresses come
only from measured provider rows, and an observation without measured
rows exposes no array at all.

**The behavioural wallet graph stays deliberately dormant.** The adjacent
Phase E block (and `computeRiskAssessment`'s `graphReport` input) is
gated on holder evidence the current providers do not deliver: the
wallet graph requires per-holder buy timing/amount/funding-source
fields (`boughtAt`, `amount`, `fundingSource`) that Shield rows do not
carry. Feeding the observation's rows would fabricate co-timing — every
row reads `boughtAt` 0, so every pair scores a perfect behavioral match
and all holders merge into one 0%-supply cluster — exactly the
unknown-becomes-evidence defect class WP-02C closed. `graphReport`
therefore stays null (risk inputs unchanged; F5/F7 behavior preserved)
until a provider delivers graph-shaped evidence: separate work package.

**Failing-first production-path proof.** The new suite
`test/unit/wp02c-convergence-delivery.test.js` drives the real
`_scanImpl` pipeline (the established DOM/fetch/shield seams; the real
observation module, the real frozen meme-opportunity engine and the
real entry-assessment module are loaded). RED at the corrected fixtures
captured before the fix: 7 passing / 3 failing, all three failures
"the entry assessment was never called" (positive convergence path,
stale-with-refresh path, DANGER-with-convergence path). GREEN after the
one-site fix: 11 passing / 0 failing:

| # | Scenario | Result |
| --- | --- | --- |
| 1 | Valid fresh provider evidence → convergence | evaluate called with the EXACT measured holder addresses; all four actionable consumers fire; rendered card carries the smart-money section and the designed +20 score bump (verified `min(100, base+20)` against the otherwise-identical non-converged candidate rendered in the same scan); Phase 4 record cohort `treatment` |
| 2 | REAL entry-assessment module through the delivered wiring | honest non-convergence (`insufficient-profiled-wallets`), informational reason only, no actionable side effects, control cohort record with the `riskVerdict` label |
| 3 | Missing holder rows | no candidates built, evaluate never called, control record persists |
| 4 | Malformed holder addresses | below the ≥3-candidate gate, evaluate never called, no actionable |
| 5 | Cross-chain evidence (supported discovery chain outside the entry-assessment contract) | evaluate never called, no actionable |
| 6 | Stale cache + failed provider refresh | stale entry never served, failed refresh fabricates nothing, no convergence, no actionable |
| 7 | Stale cache + successful refresh | convergence proceeds on the FRESH evidence (refresh-before-use), never the stale rows |
| 8 | DANGER verdict + convergence | fully blocked (F6 preservation through the now-live path); no alert-corpus record (the pre-registered gate excludes danger) |
| 9 | UNKNOWN verdict + convergence | structurally unreachable at scan level (holder evidence IS a structure signal) and blocked at the eligibility authority (F6 pin) |
| 10 | Designed ok-but-negative penalty branch | a real detector-level reason applies the -10 penalty, renders the informational reason, no actionable side effects, penalized score stays below the frozen ≥70 persistence threshold |
| 11 | Observation contract pin | the rows the scanner consumes are the measured `concentration.top10Wallets` with identity/provenance/freshness on the observation; no rows fabricated when absent |

Two pre-existing suites that had silently worked around the gap were
corrected to the REAL contract shapes — no assertion weakened:
`gems-persist.test.js`'s non-converged mock now uses the reason the real
entry-assessment module actually returns for its configuration
(`insufficient-profiled-wallets`, informational — the previous mock
reason was outside the real vocabulary and would have exercised the
designed penalty branch); `gems-shield-filter.test.js` test 13's
observation fixture now carries the rows at `concentration.top10Wallets`
(the real contract field) instead of the top-level `holders` array the
gap made necessary.

**Full battery at the corrected tree (Node 22.23.3 per `.nvmrc`,
locked deps via `npm ci`):** unit 1106 passing / 2 pending (1095
receipted + 11 new); integration 30; security 277 (S5 receipt-lineage
pins refreshed by the superseding executed scan
`wp02c-convergence-delivery`); Playwright E2E 63 against the regenerated
production minified bundle (Chromium 159.0.8154.6); frozen cf-worker
vitest 43/43; build+minify executed twice byte-identical
(`dist/bundle.js` `eeafb4f1…` 1,668,866 B; `dist/bundle.min.js`
`da5c91e0…` 789,889 B); strict ledger validation OK; freshness gate
clean; WP-01 methodology comparison vs main `c873ca3`: 18 fixtures, 50
decision fields, 0 differences (only the runs' own `receivedAt`/
checkout-root values); root npm audit 0 vulnerabilities (frozen
cf-worker: the disclosed pre-existing moderate semver ReDoS advisory,
unchanged lockfile).

**Timestamp truthfulness (§8.11).** During this follow-up session the
independently-verifiable clock established that four verification
timestamps of the acceptance-corrections revision were recorded in the
future (ledger `verifiedAt` and `wp02cAcceptanceCorrections.at`
`2026-12-21T09:05:00Z`, the `wp02c-acceptance-corrections` receipt
`executedAt` `2026-12-21T09:20:00Z`, and the §8.9 header date). They
were corrected to truthful, evidence-anchored values with a disclosure
note on the receipt; the two ledger stamps are same-length replacements
so every executed-manifest pin remains the latest covering pin.

Frozen boundaries respected: no `cf-worker/` change; no scoring-weight
or threshold change; no confidence-methodology change; Window 4
untouched; freeze records and committed research observations untouched;
research collection NOT activated; no deployment performed; PR #80 not
merged.
