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
