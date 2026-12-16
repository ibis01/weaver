# WP-01S-F — Consolidated Security Register (S7)

Status: current record of WP-01S-F (final security closure) on branch
`security/wp01s-hardening`, baseline `d49490e825026fdb2eec20d3751fb3ac94b024f3`.
Claim class: **built** — every item below carries its own verification
status; independent acceptance is still required before any production
claim. Companion records: `docs/security/wp01s-f-codeql-extended-findings.md`
(S2-F), `docs/security/wp01s-f-semver-remediation-proposal.md` (S3-F),
`docs/security/gitleaks-classification.md` (S4),
`docs/security/wp01s-f-deployment-safeguards-audit.md` (S6).

## 1. Register of findings — resolved / deferred / outstanding

### Resolved on this branch

| ID | Finding | Source | Severity | Disposition |
| --- | --- | --- | --- | --- |
| S2-F-1/2 | js/insecure-temporary-file (CWE-377/378) — fixed predictable `/tmp` output paths | CodeQL extended suite, `windowed-net-check.js` + `full-windowed-net-check.js` | 7.0 High | **Fixed** — private `fs.mkdtempSync` output dirs (0700, unpredictable), output written 0600, actual path logged; regression-pinned |
| S2-F-3..6 | js/file-system-race (CWE-367) ×4 — freeze-record clobber, state init/update check-then-write, check-then-open append | CodeQL extended suite, `prospective-collect.js` | 7.7 High | **Fixed** — new `scripts/oneoff/lib/atomic-fs.js` (atomic O_EXCL temp + `rename(2)` writes, existence-free reads incl. byte-exact buffer variant); freeze record now exclusive-create (`wx`, EEXIST tolerated — never overwritten); append handle opened unconditionally; regression-pinned |
| S2-F-7 | js/file-system-race (CWE-367) — trade-history cache clobber through stale cache check | CodeQL extended suite, `pull-treatment-trade-history.js` | 7.7 High | **Fixed** — atomic replace via the same helper, existence-free cache read, plus canonical Ethereum address validation on buyer-list-derived paths (`scripts/oneoff/lib/eth-address.js`: `"0x"` + 40 hex + resolved-path containment; also resolved the CWE-434 half of the below-threshold flag). The originally published 40-hex guard rejected the `0x`-prefixed dataset (P0 functional regression) — repaired under the independent acceptance corrections; regression-pinned against the committed dataset and cache corpus |
| S5-A | Status ledger claims `verified` behavior without linked evidence (`cloudflarePreviewRemediation`) | WP-01S-F structural validation | process | **Fixed** — evidenceRef commits (`b715cbb…`, `4252f3a…`) attached; validator now mechanically rejects any verified/passed claim without resolvable evidence |
| S5-B | Ledger used out-of-vocabulary claim classes (`partial` ×2) and lacked structural fields | WP-01S-F structural validation | process | **Fixed** — migrated to the adopted vocabulary (built) with real dates and sources; no claim text strengthened; validator + 39 unit tests enforce the schema |
| S5-C | Validator was grep-only — no YAML parsing, no schema, no claim discipline | WP-01S-F S5 | process | **Fixed** — `scripts/validate-status-ledger.js` (js-yaml structural validation, evidence-reference grammar, freshness warning) wired into `check-status-docs.sh` + `docs-status-check.yml` |

### Deferred (freeze-compliant, prepared)

| ID | Finding | Source | Severity | Disposition |
| --- | --- | --- | --- | --- |
| S3-F | semver 7.8.5 ReDoS in range parsing (GHSA-rfgr-cjwv-66j6 / CVE-2026-137201), via the cf-worker dev tooling chain (`@cloudflare/vitest-plugin` → `miniflare` → `sharp`); no runtime exposure | npm audit + OSV | 6.2 Moderate | **Deferred under `worker-changes-hold`** — smallest compatible fix validated out-of-tree (override `semver: "^7.8.6"` + npm-regenerated lockfile → audit 0, worker suite 43/43); proposal + diffs + SHA-256 digests published in `docs/security/wp01s-f-semver-remediation-proposal.md` for the authorized deploy window |

### Documented, accepted (not suppressed)

| ID | Finding | Source | Severity | Disposition |
| --- | --- | --- | --- | --- |
| S2-F-A | 6× js/file-access-to-http (CWE-200) — local address lists fed to outbound research requests | CodeQL extended suite | 6.5 | **By design** — repository-controlled inputs, fixed allowlisted API hosts; operator-only tooling; documented in the S2-F register (§8) |
| S2-F-B | 5× js/http-to-file-access (CWE-912/434) — API responses archived to local data files | CodeQL extended suite | 6.3 | **By design** — the archiving purpose; caller paths now shape-guarded; documented in the S2-F register (§8) |
| S4-A | 192 historical gitleaks findings = public 40-hex EVM blockchain addresses; 8 = client localStorage key-name literals | gitleaks 8.30.1 full history | informational | **Classified false positives** — register `docs/security/gitleaks-classification.md`; 0 genuine credentials, 0 unresolved; no rotation; no allowlist changes |
| S6-A..E | Deployment safeguards follow-ups (connector path outside env-gate perimeter; env reviewers not enforceable on this plan; rollback/restore drill not yet executed; deploy-smoke webhook; token-rotation attestation) | S6 audit | process | **Recorded** in `docs/security/wp01s-f-deployment-safeguards-audit.md` §6 — read-only audit, no changes made |

### Outstanding (unchanged from prior waves, carried in the ledger)

- GitHub code-scanning / Dependabot alert APIs remain token-blocked in this
  environment; findings were derived from local CodeQL engine runs — remote
  CodeQL workflow results remain the authoritative record once visible.
- Independent security acceptance of waves 1–3 (this register's claim class
  is `built` until that acceptance lands).
- `cf-worker/` outbound `/proxy` surface is a separate implementation and is
  NOT covered by the self-hosted hardening (worker-changes-hold).

## 2. WP-01S-F verification receipts

| Check | Result | Evidence |
| --- | --- | --- |
| Unit tests (mocha) | **914 passing / 2 pending** (+39 ledger-validator tests) | local run on final tree |
| Integration tests | **30 passing** | local run |
| Security tests | **143 passing** (82 existing + 32 oneoff-hardening [S2-F + acceptance-correction B] + 29 canonical-address regression [acceptance correction A]) | local run |
| Playwright E2E (chromium) | **36 passing** | local run |
| cf-worker suite (committed lockfile via npm ci) | **43/43 passing**; audit 1 moderate (semver — deferred per S3-F; CI gate is `--audit-level=high`) | local run |
| Build + minify | pass; **`dist/` byte-identical** to committed artifacts | `git status dist/` empty after `npm run build && npm run minify` |
| npm audit (root) | **0 vulnerabilities** | local run |
| Gitleaks, full history | 200 findings — 100% classified (S4); no new leaks | `docs/security/evidence/gitleaks-full-history-classification.json` |
| CodeQL default suite (fresh DB, final tree) | **0 findings** | `docs/security/evidence/codeql-scans.json` (full SARIF digest-receipted; exceeds the contents-API publishing ceiling) |
| CodeQL extended suite (fresh DB, final tree) | **11 findings, 0 high** (pre-fix: 19 findings, 7 high) | `docs/security/evidence/codeql-scans.json` (per-finding detail + SARIF digests) |
| Status-ledger freshness + structural check | **pass** (freshness + schema + claim discipline) | `bash scripts/check-status-docs.sh` |
| Gitleaks, current changeset (re-scan after acceptance corrections) | **0 findings** (no-git scan of all 20 changed/new files, 186.5 KB, gitleaks 8.30.1, repository config) | `docs/security/evidence/gitleaks-changeset-scan.json` |
| WP-01 methodology comparison (`wp01c_scoring_comparison.js`, baseline `10ed3d9` vs final tree) | **identical scoring fixtures** except nondeterministic receipt timestamps | `docs/security/evidence/methodology-comparison.json` (0 decision-field differences) |
| Frozen surfaces | `cf-worker/`, `js/`, `dist/`, scoring weights/thresholds/Window 4 untouched | git status + build check |

Totals: unit 914 + integration 30 + security 143 + worker 43 + e2e 36 = **1,166 passing, 2 pending** (pre-WP-01S-F baseline 1,066 + 100: 39 validator [S5] + 15+32 hardening [S2-F + acceptance-correction B] + 29 canonical-address [acceptance correction A]; the intermediate S5-only receipt was 1,120).

Machine-readable receipts: `docs/security/evidence/` — `test-execution.json` (per-suite counts and exit statuses), `codeql-scans.json` (both suites, tool/suite identity, per-finding detail, full-SARIF SHA-256 digests — the SARIF files themselves exceed the ~130 KB contents-API publishing ceiling and stay digest-receipted operator-side), `gitleaks-full-history-classification.json` (all 200 historical findings, individually classified), `gitleaks-changeset-scan.json`, `dependency-audit.json`, `methodology-comparison.json`, `deployment-safeguards.json`.

## 3. WP-01 methodology preservation

- Scoring weights, thresholds and Window 4: untouched (comparison receipts
  in the wave evidence directory; fixtures identical modulo timestamps).
- `js/` (client intelligence sources) and `cf-worker/`: zero changes.
- `dist/bundle.js` / `dist/bundle.min.js`: byte-identical rebuild check passed (re-verified after the acceptance corrections).
- The changeset touches `scripts/` (one-off research scripts + ledger validator + address/lib helpers), tests, docs, the ledger, one workflow's runner setup, and the dependency manifests for the validator's now-explicit js-yaml declaration (exact devDependency `js-yaml@5.4.2`, lockfile regenerated by npm — a one-line devDependencies entry, resolved version unchanged; the validator fails loudly if js-yaml is ever unavailable).

## 4. Independent acceptance corrections (this wave)

The independent security review verified the branch at `284bff0d84868c7bcb7f15460c4dc29ddeb2b7c6` and raised a P0 functional regression plus filesystem-integrity requirements. Dispositions:

- **A — P0 regression repaired.** The S2-F address guard (`/^[0-9a-f]{40}$/`) rejected the canonical `0x`-prefixed addresses that `data/pepe-buyer-list/v2.json` actually contains — the collector refused 49/49 real buyers. Replaced by `scripts/oneoff/lib/eth-address.js` (`resolveTradeHistoryPath`): lowercase `"0x"` + exactly 40 hex, resolved-path containment as defense in depth, non-string input rejected without coercion. Address format, cache filenames (`0x….json`, cross-checked against all 49 committed cache files) and upstream request semantics are unchanged. Regression tests execute the validator against the actual committed dataset (admission of every buyer) and against malformed/traversal payloads — behavioral, not source-text-only (`test/security/eth-address-validation.test.js`, 29 tests).
- **B — filesystem integrity remediated** in `scripts/oneoff/lib/atomic-fs.js` + `prospective-collect.js`, pinned by behavioral tests:
  1. concurrent collector runs now serialize on an exclusive-create run lock (`acquireFileLockSync`, stale-lock takeover after 2 h, token-checked release that never unlinks another run's lock); appends are partial-write-safe (`writeAllSync`) on top of the existing tx-hash dedupe;
  2. freeze-record creation is crash-consistent (`atomicCreateExclusiveSync`: fsynced temp + atomic `link(2)` — the record can never be observed torn, and EEXIST tolerance can no longer canonize a truncated record);
  3. temp-file cleanup ownership: every helper unlinks only a file THIS invocation successfully created (an EEXIST at the temp path no longer deletes a concurrent invocation's file; tested by pinning the temp name and pre-planting a foreign file);
  4. append-only research output is symlink-safe (`openAppendOnlySync` with `O_NOFOLLOW` — a planted symlink yields ELOOP instead of redirecting the append);
  5. permission tests are deterministic under privileged and unprivileged execution: failure injection via an injected `EIO` (root-independent) plus an explicitly-skipped chmod variant when running as root.
  Frozen research methodology, cohort definitions, timestamps and existing data are untouched (methodology comparison: 0 decision-field differences; dist rebuild byte-identical).
- **C — previously prepared S5 work published** exactly as prepared (validator, 39 unit tests, ledger migration, freshness-check wiring) with one repair: js-yaml is now an **explicit devDependency** (exact 5.4.2, npm-regenerated lockfile) instead of an incidental transitive of mocha; the validator's fallback message documents the declaration.
- **D — evidence published machine-readable and redacted** under `docs/security/evidence/` (CodeQL both suites incl. exact CLI 2.27.7 / query-pack 2.5.2 / suite identity and per-finding detail with full-SARIF digests, all 200 historical gitleaks findings individually classified, test counts + exit statuses, dependency audits, methodology comparison, deployment safeguards + unresolved operational blockers). Worker changes stay frozen; the semver remediation remains a published proposal only (`wp01s-f-semver-remediation-proposal.md`, recorded in `dependency-audit.json`).

## 5. Delivery constraints honored

- No bundles or archives published; commits go through the authenticated
  contents API in normal commits (no force-push, no merge, no deploy).
- No credential values exposed anywhere in the committed material.
- `cf-worker/` untouched (S3-F is a published proposal only).
- Publishing-channel limitation: git CLI push has no credentials in this
  environment; every published file is byte-verified against the working
  tree via blob-SHA comparison after the contents-API commit.
