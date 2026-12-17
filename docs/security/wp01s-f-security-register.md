# WP-01S-F — Consolidated Security Register (S7)

Status: current record of WP-01S-F (final security closure) + WP-01S-F2
(final security, research integrity and evidence acceptance closure) on
branch `security/wp01s-hardening`, baseline `d49490e825026fdb2eec20d3751fb3ac94b024f3`,
audited acceptance baseline `64a41f16a2af3b81c90ae301c7a8f7c5b884930a`.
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
  1. concurrent collector runs now serialize on an exclusive-create run lock (`acquireFileLockSync`, token-checked release that never unlinks another run's lock); appends are partial-write-safe (`writeAllSync`) on top of the existing tx-hash dedupe. (The lock's original 2 h elapsed-time stale takeover was subsequently REMOVED as verified finding F01 — see §6; recovery is operator-assisted.)
  2. freeze-record creation is crash-consistent (`atomicCreateExclusiveSync`: fsynced temp + atomic `link(2)` — the record can never be observed torn, and EEXIST tolerance can no longer canonize a truncated record);
  3. temp-file cleanup ownership: every helper unlinks only a file THIS invocation successfully created (an EEXIST at the temp path no longer deletes a concurrent invocation's file; tested by pinning the temp name and pre-planting a foreign file);
  4. append-only research output is symlink-safe (`openAppendOnlySync` with `O_NOFOLLOW` — a planted symlink yields ELOOP instead of redirecting the append);
  5. permission tests are deterministic under privileged and unprivileged execution: failure injection via an injected `EIO` (root-independent) plus an explicitly-skipped chmod variant when running as root.
  Frozen research methodology, cohort definitions, timestamps and existing data are untouched (methodology comparison: 0 decision-field differences; dist rebuild byte-identical).
- **C — previously prepared S5 work published** exactly as prepared (validator, 39 unit tests, ledger migration, freshness-check wiring) with one repair: js-yaml is now an **explicit devDependency** (exact 5.4.2, npm-regenerated lockfile) instead of an incidental transitive of mocha; the validator's fallback message documents the declaration.
- **D — evidence published machine-readable and redacted** under `docs/security/evidence/` (CodeQL both suites incl. exact CLI 2.27.7 / query-pack 2.5.2 / suite identity and per-finding detail with full-SARIF digests, all 200 historical gitleaks findings individually classified, test counts + exit statuses, dependency audits, methodology comparison, deployment safeguards + unresolved operational blockers). Worker changes stay frozen; the semver remediation remains a published proposal only (`wp01s-f-semver-remediation-proposal.md`, recorded in `dependency-audit.json`).

## 5. Delivery constraints honored

- No bundles or archives published; commits go through authenticated
  GitHub channels in normal commits (no force-push, no merge, no deploy).
- No credential values exposed anywhere in the committed material.
- `cf-worker/` untouched (S3-F is a published proposal only).
- Publishing-channel limitation: git CLI push has no credentials in this
  environment; every published file is byte-verified against the working
  tree via blob-SHA comparison after the commit. Workflow files remain
  BLOCKED on this channel: the WP-01S-F2 publication attempt was rejected
  with `403 Resource not accessible by integration` on `POST /git/trees`
  when the tree contained `.github/workflows/docs-status-check.yml`, and
  a control commit WITHOUT the workflow file succeeded — isolating the
  GitHub App's missing workflow scope as the exact blocker (§6, F03).

## 6. WP-01S-F2 — final security, research integrity and evidence closure

The independent audit of `64a41f16a2af3b81c90ae301c7a8f7c5b884930a`
verified the following acceptance defects. Every disposition below is
implemented + behaviorally tested (no source-text-only pins for the
behavioral claims).

| ID | Finding | Root cause | Implementation path | Regression test | Status |
| --- | --- | --- | --- | --- | --- |
| F01 | Unsafe stale-lock takeover (age-check → unlink → recreate race; elapsed-time expiry kills ACTIVE locks of long-running collectors) | `acquireFileLockSync` treated lock age as proof of owner death | `scripts/oneoff/lib/atomic-fs.js` — takeover removed entirely; fail-closed ELOCKED with owner diagnostics + documented operator recovery; `staleMs` option now a TypeError; PID existence never used as ownership proof | multiprocess: 6-proc acquisition race (exactly 1 winner), live-owner-never-expired, SIGKILLed-owner operator recovery; unit: stale lock untouched, staleMs rejected | **Closed** |
| F02 | Concurrent cache evidence replacement (lost updates; incomplete fetch could overwrite complete history) | read-fetch-validate-write ran without per-wallet serialization and without cached-record validation | `scripts/oneoff/pull-treatment-trade-history.js` — per-wallet exclusive-create transaction lock; `loadValidatedCache` schema/consistency validation (rowCount/address binding); complete caches never replaced by incomplete refetches; provider rows shape-validated before caching as complete | behavioral (child processes, mocked provider): validated-complete skip, concurrent complete/incomplete race serialization, foreign-lock fail-closed skip, inconsistent-cache quarantine + refetch, non-object rows never complete | **Closed** |
| F03 | Structural CI validation bypass (remote CI ran freshness checks with js-yaml absent → loud exit-2 skip) | contents-API/App channel lacks the workflow scope, so the runner change could not be published | `.github/workflows/docs-status-check.yml` runner change PREPARED (setup-node with `.nvmrc` Node 22 + `npm ci` + explicit `check-status-docs.sh` execution) but publication REJECTED: 403 Resource not accessible by integration on POST /git/trees with a workflow file in the tree; a control commit without the workflow file succeeded, isolating the App's missing workflow scope as the exact blocker. Prepared content receipted below for byte-identical publication through any channel that holds the workflow scope | control-commit isolation of the blocker; prepared-content receipt | **BLOCKED (channel)** — closing requires an authorized channel with workflow scope |
| F04 | Contradictory security documentation (register described the 2 h stale takeover as a feature while the audit classed it as F01) | register text lagged the corrected implementation | this register §4-B item 1 (corrected in place), §6 (this table); `docs/status-ledger.yml` wp01sF2Closure entry | ledger structural validation (0 errors) | **Closed** |
| F05 | Incomplete crash durability (payload fsynced only on exclusive-create; no directory-entry persistence; rename-based writes could publish un-fsynced content) | atomic visibility conflated with crash durability | `scripts/oneoff/lib/atomic-fs.js` — `atomicWriteFileSync` fsyncs payload before rename; `fsyncDirSync` best-effort parent-directory fsync after rename/link (result returned to callers); platform assumptions + atomic-visibility-vs-durability distinction documented in the module header | behavioral: dirFsync true on the local FS for both durability-critical helpers (real fsync exercised) | **Closed** (documented limitation: power-loss claim requires FS that supports directory fsync) |
| F06 | Conditional filesystem protection (silent O_NOFOLLOW degradation; no output-directory trust validation) | helper fell back to plain append when O_NOFOLLOW was missing | `scripts/oneoff/lib/atomic-fs.js` — EUNSUPPORTED fail-closed on missing O_NOFOLLOW; `validateRealDirectorySync` walks every path component (symlink/non-directory → ETRUST); collectors validate output dirs before writing | behavioral: EUNSUPPORTED branch driven in a child process with O_NOFOLLOW absent (module-loader interception); symlink component ETRUST; file component ETRUST; requireExists ENOENT; planted-symlink append ELOOP | **Closed** |
| RI-01 | Unvalidated freeze records (any existing record accepted as canonical; malformed/tampered record never parsed) | EEXIST tolerance treated existence as validity | `scripts/oneoff/prospective-collect.js` (`ensureFreezeRecord`) + new `scripts/oneoff/lib/freeze-record.js` (grammar parse + mandatory-input + current-hash binding); invalid/missing-with-state runs quarantine and fail closed; historical records never regenerated | behavioral: hash-mismatch → exit 2 + byte-exact quarantine + state untouched; missing-with-state → exit 2, no fabrication; first-run creation pins fixture hashes; grammar unit tests (duplicates, MISSING, malformed, absent, mismatch) | **Closed** |
| RI-02 | Nontransactional observation persistence (JSONL append + state replace could diverge on crash; counters drift silently) | no write-ahead boundary; cursor trusted at any position | `scripts/oneoff/prospective-collect.js` — WAL journal (`weaver-collect-journal/v1`, atomic+fsynced, opened before first append, removed after fsynced state write); deterministic startup reconciliation (cursor trusted only at the two legal post-crash positions; `buys_collected` recomputed from evidence on drift; historical reconciliation record preserved) | behavioral crash-state seeding: interrupted-run rescan idempotent (dedupe, no duplicates, counter recomputed), clean-end crash accepts cursor, impossible cursor → exit 2 + quarantine, drift without journal reconciled | **Closed** |
| RI-03 | Partial collection reported success (exit 0) to schedulers | outcomes not plumbed to exit codes | `scripts/oneoff/prospective-collect.js` — documented outcome → exit-code contract (0 complete-success/no-new-blocks, 1 fatal, 2 invalid-research-state, 3 lock-contention, 4 partial-provider-failure, 5 quarantined-evidence) + `OUTCOME:` stderr banner; cursor advances only on confirmed complete coverage | behavioral: every outcome asserted via real child-process runs (exit code + banner + state fields + cursor behavior) | **Closed** |
| RI-04 | Silently skipped malformed evidence (`/* skip malformed line */`) | JSONL parse errors swallowed per line | `scripts/oneoff/prospective-collect.js` (`loadObservationsStrict`) — malformed/truncated records (incl. missing trailing newline) fail closed with byte-exact quarantine + receipt; originals never modified | behavioral: malformed middle line → exit 5, quarantine bytes identical, no collection; truncated tail → exit 5 | **Closed** |
| RI-05 | DISCOVERED (new, research-package scope): Gate 0d freeze record pins `js/intelligence/smart-money/wallet-profiler.js` at its 2026-10-10 version but the file changed at `3d00ccb` (2026-10-21) without a freeze re-amendment | pre-existing methodology defect surfaced by the new C1 validation | NOT corrected in this security PR (C5 discipline); collector fails closed by design; recorded as ledger openBlocker `freeze-record-input-drift` for the research package | covered by RI-01 tests (mismatch → exit 2) | **Recorded, owned by research package** |
| EV-01 | Stale extended CodeQL evidence (post-fix scan pinned to the `284bff0` tree; F2 implementation commits follow) | evidence not refreshed after implementation work | fresh default + extended scans re-run for the WP-01S-F2 tree (same CodeQL CLI 2.27.7, fresh DB); receipt updated in `docs/security/evidence/codeql-scans.json` with the analyzed commit/tree; evidence-only commits after the analyzed tree are proven not to touch analyzed source files | receipt's contentBaseline + post-publish file-identity check | **Closed** (fresh receipts) |
| EV-02 | Unverified historical Gitleaks classifications (192+8 was a claim, not a verification) | classifications not independently reproduced | independent reproduction (gitleaks 8.30.1 full history, repository config): 200/200 fingerprint matches, 200/200 independent re-classification agreements (192 public-blockchain-address + 8 client-storage-key-name), 200/200 byte-level historical-context verifications at original commit+line, 0 unresolved, 0 discrepancies; no secret values exposed | `docs/security/evidence/gitleaks-reconciliation.json` (published receipt) | **Closed — 192+8 VERIFIED** |
| EV-03 | Incorrect test-count reconciliation (1,166+2p local vs 1,165+3p remote unexplained) | one unit test is environment-conditional: the S5 CLI smoke test requires full git history (`.git/shallow` check) and skips EXPLICITLY on CI's depth-1 clone | delta accounted for exactly; no counts inflated; updated receipts publish both views | `docs/security/evidence/test-execution.json` (reconciliation note) | **Closed** |
| EV-04 | Insufficient ledger evidence semantics (passed trial windows and verified gate claimClasses could evade evidence; out-of-repo evidence paths could resolve via `path.join` traversal; URL-only evidence indistinguishable from checked evidence) | validator gaps | `scripts/validate-status-ledger.js` — evidence REQUIRED for `pass` windows and verified/passed gate claimClasses; contradictory status/claimClass combinations rejected; absolute/`..` evidence refs rejected at the grammar; CLI `exists()` enforces repository containment (resolve + prefix); URL-only evidence → sufficiency WARNING (structural ≠ sufficiency, no external-URL CI dependency) | negative controls for every D3 case incl. out-of-repo paths, passed-window-without-evidence, verified-evasion gate, invalid combinations, missing-dependency exit-2 (real CLI), malformed YAML | **Closed** |

DEP-01 remains explicitly tracked (deferred Worker semver GHSA-rfgr-cjwv-66j6 — NOT resolved, Worker freeze respected).

### 6.1 F03 runner change — CORRECTED receipt (publication still blocked on the channel; supersedes the earlier receipt)

The WP-01S-F2 independent acceptance audit found that the previously
receipted content was CORRUPTED: its two `branches:` values read
`ain]` — the `[m` of `[main]` was lost upstream — and the receipt even
asserted this was "the same masked form committed at baseline", which
is false: the committed workflow carries full `[main]` (byte-verified).
Publishing that receipt byte-identically would have produced a runner
that never triggers on any branch, silently disabling even the
freshness checks. The corrected content below supersedes it, and a
regression test now pins the receipt against that corruption class
(test/security/f2-acceptance-correction.test.js — "the corrected
docs-status-check runner receipt ...").

Beyond the filter fix, the corrected content closes the remaining
F03/R6 gaps the audit called out:

- it installs the LOCKED dependencies (`npm ci`) so the structural
  validator can actually execute (Node pinned by `.nvmrc` = 22.23.3);
- it sets `STATUS_CHECK_STRICT=1`, the new contract in
  `scripts/check-status-docs.sh` published with this correction: a
  validator that CANNOT execute (exit 2, e.g. js-yaml missing) FAILS
  the job instead of loudly skipping — missing dependencies and
  invalid ledger data must fail CI, never skip structural enforcement.

Publication remains BLOCKED on this channel (the integration lacks the
`workflow` scope — `403 Resource not accessible by integration` on
`POST /git/trees` with a workflow file in the tree; re-confirmed at the
correction head). A ready-to-apply unified diff is receipted at
`docs/security/f03-correction/docs-status-check-correction.patch`
(verified to apply cleanly to the committed workflow and to produce the
corrected file byte-for-byte), with a copy of the corrected file beside
it at `docs/security/f03-correction/docs-status-check.yml`.

```yaml
name: Docs Status Check

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

permissions:
  contents: read

jobs:
  status-ledger:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
      - name: Checkout (full history for drift checks)
        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0

      # Node + the locked dev dependencies (js-yaml 5.4.2) are REQUIRED
      # by the structural ledger validator
      # (scripts/validate-status-ledger.js) that check-status-docs.sh
      # runs after the freshness checks. The WP-01S-F2 independent
      # acceptance audit (finding R6 — CI enforcement) requires:
      # locked dependencies installed, and a validator that cannot
      # execute must FAIL the job, never silently skip structural
      # enforcement.
      - name: Setup Node (pinned by .nvmrc)
        uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version-file: '.nvmrc'
          cache: 'npm'

      - name: Install locked dependencies
        run: npm ci

      - name: Verify status ledger freshness and structure
        env:
          # Strict contract (scripts/check-status-docs.sh): the
          # validator's exit 2 (cannot execute — e.g. js-yaml missing)
          # FAILS the job instead of loudly skipping. Invalid ledger
          # data (exit 1) always fails. Missing dependencies and
          # invalid ledger data must fail CI.
          STATUS_CHECK_STRICT: '1'
        run: bash scripts/check-status-docs.sh
```

(The `branches:` values are the repository's existing pin, byte-verified
against the committed workflow at the correction head; the freshness
check treats this file as a system path, so its landing commit must also
carry the ledger bump.)

### 6.2 WP-01S-F2 verification receipts (update to §2)

| Check | Result |
| --- | --- |
| Unit (mocha, Node 22.23.3) | 925 passing / 2 pending (914 + 11 WP-01S-F2 D3 negative controls; 924+3 pending on shallow CI — S5 CLI smoke skip, EV-03) |
| Integration | 30 passing |
| Security | 177 passing (82 existing + 39 oneoff-hardening + 29 canonical-address + 27 WP-01S-F2 behavioral/grammar) |
| Playwright E2E | 36 passing |
| cf-worker (frozen) | 43/43 passing; audit 1 moderate (DEP-01 deferred) |
| Build + minify | pass; `dist/` byte-identical |
| npm audit (root) | 0 vulnerabilities |
| Gitleaks full history | 200 findings re-scan; 200/200 classification verified (EV-02) |
| Gitleaks F2 changeset | 0 findings (no-git scan, all 17 files of the published WP-01S-F2 diff vs acceptance baseline 64a41f1, 281,463 B — re-scanned at the final head; the prepared workflow change is not part of the published changeset, F03 blocked on channel) |
| CodeQL (fresh DB, WP-01S-F2 tree) | default 0 findings; extended 11 findings, 0 high — identical in kind to the accepted-baseline receipt (`docs/security/evidence/codeql-scans.json`) |
| Ledger structural validation | pass (0 errors / 0 warnings) under the strengthened D2/D3 rules |
| Scoring comparison vs `10ed3d9` | 0 decision-field differences (18 fixtures; only the run's own `receivedAt`) |

Totals: unit 925 + integration 30 + security 177 + worker 43 + e2e 36 = **1,211 passing, 2 pending** (pre-WP-01S-F2 receipt 1,166+2; delta +38 security, +11 unit negative controls, +6 oneoff-hardening multiprocess/pin tests).

### 6.3 WP-01S-F2 INDEPENDENT ACCEPTANCE CORRECTION — six material findings (this changeset, baseline 922e9a4)

An independent acceptance audit reproduced six material findings against
the published implementation (head 922e9a4). Every finding was
reproduced against the REAL production entry points (child processes in
fixture repositories with mocked provider responses) BEFORE its fix was
implemented; the reproduction transcripts are summarized below and the
regression tests live in `test/security/f2-acceptance-correction.test.js`
(40 tests) driving the actual scripts. Findings R1-R5 are implementation
corrections; finding R6 is CI enforcement with an honest publication
limitation.

| # | Finding (reproduced) | Fix | Regression tests |
| --- | --- | --- | --- |
| R1 | Provider coverage integrity: `fetchBuys` accepted a rate-limit response carrying an EMPTY result array as confirmed empty coverage (repro: exit 0, cursor advanced 100→200); a status-"1" response with a MISSING/non-array result was classified as a confirmed empty page (repro: exit 0, cursor advanced) | `classifyProviderPage`: every page must be explicitly confirmed coverage — status "1" + array result + every row an object — or an EXPLICIT empty result (empty array AND a no-transfers message); anything else is a provider error → exit 4, cursor NOT advanced. `getLatestBlock` likewise rejects malformed/ambiguous block responses | 8 tests: rate-limit-empty-array, missing-result, non-array-result, non-object-row, ambiguous-empty, confirmed-empty control, partial-observations-kept, malformed-block |
| R2 | JSONL integrity: a legitimate ZERO-BYTE `buys.jsonl` was rejected as torn evidence (repro: exit 5 on a zero-byte file); invalid UTF-8 was silently decoded to U+FFFD and ACCEPTED as an evidence record (repro: exit 0); the quarantine copy was written from the DECODED STRING, not the original bytes (repro: `ff` → `efbfbd` in the quarantine file) | `loadObservationsStrict` reads the evidence BYTE-EXACTLY, accepts zero-byte files as zero records, decodes with `strictUtf8Decode` (TextDecoder fatal:true) and quarantines the ORIGINAL buffer byte-for-byte | 5 tests: zero-byte acceptance (2), invalid-UTF-8 fail-closed + byte-exact quarantine, no-U+FFFD-laundering, malformed-JSON byte-exact quarantine |
| R3 | Persistence integrity: appended evidence was NEVER fsynced before the cursor-advance state write (repro: preload shim observed 0 fsyncs on the append fd before the state write); the interrupted-run journal was UNLINKED before the reconciled state was durable (repro: SIGKILL after the unlink destroyed the reconciliation audit trail); journal scan ranges were accepted inconsistent with their own pre-run snapshot (repro: fromBlock=500/toBlock=200 accepted); a negative counter was accepted | `fs.fsyncSync(outFh)` after the append loop and before any cursor advance (+ directory-entry fsync guard when the evidence file was created this run, fail-closed); reconciliation persists the reconciled state BEFORE removing the journal (the same invariant as the main loop); journal ranges validated (`fromBlock == stateBefore.cursor+1`, ordered); state relationships validated (safe-integer freeze_block/cursor/counter, counter >= 0, cursor >= freeze_block) | 6 tests incl. a REAL interrupted-process regression (SIGKILL in the post-unlink window: reconciled counter + reconciliation record must already be durable; B1 lock survives the kill; operator-assisted recovery then reruns cleanly) |
| R4 | Freeze integrity: first-run initialization keyed ONLY on `state.json` absence — with historical evidence present (buys.jsonl records) and state.json missing, the collector re-recorded the freeze from CURRENT files and orphaned the evidence behind a fresh cursor (repro: exit 0, freeze + state created, counter reset) | `historicalEvidenceExists()` gate BEFORE any first-run initialization: buys.jsonl (any size, incl. zero-byte), journal.json, outcomes.jsonl, quarantine or archive entries — any of them blocks with exit 2, quarantine receipt, and nothing (freeze record or state) is fabricated. RI-05 remains an explicit research blocker (unchanged, collector fails closed by design) | 8 tests: evidence kinds (buys non-zero/zero-byte, journal, outcomes, quarantine, archive), true-first-run control, RI-05 fail-closed control |
| R5 | Cache integrity: a cached COMPLETE record with a MISSING wallet address was reused as trusted evidence (repro: "cached (validated complete)"); garbage-object rows passed; a stale block range was reused; a status-"1" response with a MISSING result array was CACHED as complete history with rowCount 0 (repro: complete=true) | `loadValidatedCache` requires the record to BIND the wallet address (string, matching), cover the CURRENT block range (17000000..26200000), and — for complete records — contain only rows that are valid transaction rows (hash/timeStamp/blockNumber/from/to/contractAddress/value); `classifyProviderPage` mirrors R1 for the cache fetcher; strict UTF-8 on cache reads; quarantine copies are byte-exact buffers | 8 tests incl. a CALIBRATION test proving all 49 committed cache records satisfy the strengthened validator (no committed evidence is invalidated) |
| R6 | CI enforcement: the receipted prepared workflow content was CORRUPTED — `branches: ain]` (the `[m` of `[main]` lost upstream) — while claiming to be published "byte-identically"; CI's published status-ledger check reports SUCCESS while its own annotations prove the structural validator was SKIPPED (js-yaml unavailable, exit-2 loud skip) | Register §6.1 replaced by the CORRECTED receipt (fixed `[main]` filters, `npm ci` of locked dependencies, `STATUS_CHECK_STRICT=1`); `scripts/check-status-docs.sh` gains the STATUS_CHECK_STRICT contract (exit 2 fails the job in strict mode — missing dependencies never skip structural enforcement; exit 1 always fails); a ready-to-apply unified diff is receipted at `docs/security/f03-correction/docs-status-check-correction.patch` (verified to apply cleanly to the committed workflow). Workflow publication remains BLOCKED on the channel (no workflow scope) — honestly recorded, not claimed closed | 5 tests: receipt integrity (YAML parse + filters + npm ci + strict env), strict-mode exit-2 failure, non-strict loud-skip preserved, exit-1 propagation (invalid ledger fails in both modes), strict-mode control on the real repository |

Reproduction evidence: all six findings were reproduced pre-fix with the
harness conventions of `wp01sf2-collectors.test.js` — 14 defect
manifestations + 1 control (R1c legitimate empty still succeeds). The
published implementation (`26c11c9` + `bea4b67`) was then re-verified
against the same harness: all 14 defect cases flip to the contracted
fail-closed outcomes and the control stays green
(15/15 fix-verified against the published blobs).

Verification at the correction tree (Node 22.23.3, the `.nvmrc`
version):

| Check | Result |
| --- | --- |
| Unit (mocha) | 925 passing / 2 pending (unchanged) |
| Integration | 30 passing (unchanged) |
| Security | 217 passing (177 + 40 new f2-acceptance-correction tests; 3 pre-existing source-pins updated to pin the corrected implementation) |
| Playwright E2E | 36 passing |
| cf-worker (frozen dir) | 43/43 passing (receipt only) |
| Totals | **1,251 passing + 2 pending** (pre-correction receipt 1,211+2; delta +40 security) |
| Build + minify | pass; `dist/bundle.js` + `dist/bundle.min.js` byte-identical to the committed artifacts (SHA-256 re-verified after rebuild) |
| Scoring comparison vs `10ed3d9` | 0 decision-field differences (18 fixtures, fresh detached-worktree baseline run) |
| npm audit | root 0; cf-worker 1 moderate (DEP-01 GHSA-rfgr-cjwv-66j6 — deferred, Worker freeze respected, NOT resolved) |
| Gitleaks correction changeset | 0 findings (no-git scan of the correction diff files vs 922e9a4 — see `docs/security/evidence/gitleaks-changeset-scan.json`) |
| CodeQL (fresh DB, correction tree) | default 0 findings; extended 11 findings — identical rule\|file multiset to the accepted-baseline receipt, 0 at severity >= 7.0 (one line-number drift only) |
| Ledger structural validation | pass (0 errors / 0 warnings); strict-mode control passes |

Remaining limitations (honest):

- **R6 workflow publication is still BLOCKED on the channel** — the
  integration lacks the `workflow` scope, so the corrected runner
  content cannot be committed through it (re-confirmed at the
  correction head). The corrected patch is receipted for the maintainer
  (`docs/security/f03-correction/`); until it is applied through an
  authorized channel, CI continues to run freshness checks with the
  exit-2 loud-skip contract in non-strict mode.
- **DEP-01 is still OPEN** (cf-worker semver GHSA-rfgr-cjwv-66j6,
  deferred under the Worker freeze) — explicitly tracked, NOT resolved.
- **RI-05 (`freeze-record-input-drift`) is still OPEN** — owned by the
  research package; the collector fails closed on it by design.
- No production claim is made: this changeset is `built` + locally
  verified only; independent acceptance of THIS correction by the
  maintainer is still required before any production claim.

## 7. WP-01S — FINAL SEMANTIC INTEGRITY CLOSURE (this changeset, baseline 0a09f70)

An independent audit of the published implementation
(`0a09f70989a4e1a3c747a18430ef1d55faaff2bd`) reproduced five remaining
issues. Every code defect below was reproduced against the REAL
production entry points (child processes in fixture repositories with
mocked provider responses — the established harness conventions)
BEFORE its fix: **20/20 defect cases reproduced pre-fix** (7 provider
rows, 4 evidence loss, 9 cache semantics) and every case flips to the
contracted fail-closed outcome post-fix. The regression tests live in
`test/security/wp01s-final-integrity.test.js` (44 tests) driving the
actual scripts; committed research datasets are only READ, never
modified; the frozen methodology (PEPE/PAIR, freeze date, cohort,
attribution predicate, windows, thresholds, weights, Window 4) is
untouched and re-proven by the scoring comparison.

| # | Finding (reproduced) | Fix | Regression tests | Status |
| --- | --- | --- | --- | --- |
| S1 | Prospective provider rows: a page containing an EMPTY OBJECT row was treated as confirmed coverage (repro: exit 0, cursor 100→200, valid rows collected); a predicate-MATCHING transaction with a MISSING hash was written to the evidence file as `txHash: ""` (repro: exit 0, garbage record appended); missing block/amount/timestamp variants wrote `blockNumber: null`, omitted `pepAmount`, or silently dropped the matching row while still confirming coverage (repro: exit 0 each); non-canonical hashes and negative amounts were accepted | `scripts/oneoff/prospective-collect.js` — `classifyProviderPage` now validates EVERY row with `validateProviderTransactionRow` (canonical `0x`+64-hex hash, canonical `0x`+40-hex from/to/contractAddress, the requested PEPE token, non-negative integer block and timestamp, unsigned decimal amount); any invalid row is a provider error → exit 4, cursor NOT advanced, no malformed record written | 13 tests: 11 negative controls (empty object, missing hash/block/amount/timestamp, non-canonical hash, negative amount, fractional amount, negative block, non-canonical address, wrong token), whole-page rejection with valid rows preceding the invalid one, positive control (valid rows still collect and advance the cursor) | **Closed** |
| S2 | Historical evidence loss: a committed counter ABOVE the evidence record count was silently reconciled DOWNWARD while the advanced cursor was retained — buys.jsonl MISSING (repro: counter 2→0, exit 0), EMPTY 0-byte file (repro: 2→0, exit 0), reduced to 2 records (repro: 3→2, exit 0), and the interrupted-run RECOVERY path recomputed 2→1 (repro: exit 0) — evidence loss was indistinguishable from recovery | `scripts/oneoff/prospective-collect.js` — missing/empty/reduced evidence against a committed counter (state counter on the no-journal path, the journal's `stateBefore.buys_collected` on the interrupted-run path) fails closed (exit 2, `historical-evidence-loss` quarantine receipt with phase/committedCounter/evidenceCount) and the committed counter is NEVER lowered; SAFE interrupted-run recovery is explicitly distinguished (the collector only appends, so evidence AT OR AHEAD of the committed pre-run counter is the signature of appends that landed before a lost state write and still reconciles upward); the journal schema additionally requires a non-negative pre-run counter | 8 tests: missing evidence, empty evidence, reduced evidence, journal-path loss (journal preserved, counter intact), journal-path missing evidence, SAFE upward recovery still reconciles, journal missing pre-run counter → exit 2, zero-byte evidence with counter 0 stays legitimate (control) | **Closed** |
| S3 | Cache row semantics: `validateTransactionRow` checked presence only — a provider row with a NON-CANONICAL hash (`0xdeadbeef`) was CACHED as a complete history (repro: complete=true); negative block numbers (-5), fractional timestamps (1.5), negative/decimal amounts (-100 / "1000000000.5") were accepted (repro: complete=true each); rows for a DIFFERENT token, rows UNRELATED to the fetched wallet and rows OUTSIDE the scan range were cached as complete (repro: complete=true each); a cached COMPLETE record containing such rows was REUSED as trusted evidence (repro: "cached (validated complete)", no quarantine) | `scripts/oneoff/pull-treatment-trade-history.js` — `validateTransactionRow` strengthened to full structural validation (self-contained by design so the calibration test extracts the REAL production predicate); new `rowFailureReason` adds the request semantics — requested token, wallet association (from or to), scan range 17000000..26200000 — applied to every provider page before complete classification AND to every row of a cached COMPLETE record before reuse (unrelated/malformed rows invalidate the record: quarantined byte-exact and re-fetched, never reused) | 19 tests: 13 provider-page negative controls (each with its exact rejection reason), 3 cached-record negative controls (non-canonical hash, unrelated wallet, out-of-range → quarantine + refetch), 2 positive controls (trusted complete cache still reused byte-identically; valid provider page cached complete), S3 CALIBRATION over all 49 committed cache records (2,090 rows satisfy every strengthened rule — no committed evidence invalidated) | **Closed** |
| S4 | CI enforcement gate (F03, previously blocked on the channel): structural ledger validation still did not execute in CI — the published status-ledger check ran the freshness checks only, with the validator's exit-2 loud-skip contract swallowing the missing js-yaml | Activation attempted through the current channel: `push_files` with a workflow file in the tree was rejected with a fresh `403 Resource not accessible by integration` on `POST /git/trees` (2026-12-17, this session) — the integration still lacks the workflow scope. **The gate stays EXPLICITLY OPEN**: the corrected runner content remains receipted at `docs/security/f03-correction/` (byte-verified chain: register §6.1 yaml block == receipted file == patch output, sha256 67289f11…), `scripts/check-status-docs.sh` keeps the STATUS_CHECK_STRICT contract (exit 2 fails the job in strict mode; exit 1 always fails), and the ledger records the open gate. A regression test now pins the gate's NON-SILENT invariant: the corrected runner is published, OR the register and the ledger explicitly record the open gate — a silent intermediate state fails the suite | 2 tests: published-or-explicitly-open gate invariant (both branches asserted), strict-contract wiring pin on check-status-docs.sh | **BLOCKED (channel)** — honest open-gate state, re-confirmed this session |
| S5 | Evidence receipts: the changeset scan receipt mixed executed scans and preserved receipts without distinguishing them, and its manifest stopped at the previous revision | `docs/security/evidence/gitleaks-changeset-scan.json` restructured into an explicit `scans` array in which every entry carries `kind: "executed" \| "historical"`; the final-revision scan is EXECUTED (gitleaks 8.30.1, `detect --no-git`, repository config) against baseline `0a09f70…` with a per-file byte manifest; the earlier F2-era scans are preserved as `kind: "historical"` receipts; a regression test verifies the kind discipline AND every manifest byte size against the repository | 2 tests: receipt semantics (kinds, executed metadata, final-scan manifest coverage), manifest byte-size verification against the repository | **Closed** |

Verification at the final tree (Node 22.23.3, the `.nvmrc` version):

| Check | Result |
| --- | --- |
| Unit (mocha) | 925 passing / 2 pending (unchanged) |
| Integration | 30 passing (unchanged) |
| Security | 262 passing (217 + 44 new wp01s-final-integrity tests + 1 net-new counter-drift control; 2 pre-existing tests rewritten from the superseded downward-recompute contract to the S2 evidence-loss contract) |
| Playwright E2E | 36 passing |
| cf-worker (frozen dir) | 43/43 passing (receipt only; untouched) |
| Totals | **1,296 passing + 2 pending** (pre-wave receipt 1,251+2; delta +45 security) |
| Defect reproduction | 20/20 pre-fix, 0/20 post-fix (fail-closed) |
| Build + minify | pass; `dist/bundle.js` + `dist/bundle.min.js` byte-identical after rebuild (sha256 re-verified) |
| Scoring comparison vs `10ed3d9` | 0 decision-field differences (18 fixtures, fresh detached-worktree baseline run; only the runs' own `receivedAt` wall-clock values differ) |
| npm audit | root 0; cf-worker 1 moderate (DEP-01 GHSA-rfgr-cjwv-66j6 — deferred under the Worker freeze, NOT resolved) |
| Gitleaks final changeset | executed scan, 0 findings (see `docs/security/evidence/gitleaks-changeset-scan.json`, scan `wp01s-final-semantic-integrity`) |
| CodeQL | no fresh LOCAL scan at the final revision (CLI unavailable in this environment — recorded, not claimed); the receipt's prior scans remain pinned to their analyzed trees as historical receipts; the remote CodeQL workflow on PR #78 is the authoritative scanner for this revision |
| Ledger structural validation | pass (0 errors) under the strict contract |

Remaining limitations (honest):

- **S4/F03 is still BLOCKED on the publishing channel** — the current
  GitHub App integration lacks the workflow scope (fresh 403 on
  `POST /git/trees` with a workflow file in the tree, 2026-12-17). The
  gate is left EXPLICITLY OPEN with the corrected runner receipted for
  byte-identical publication; the ledger carries the same state. No
  publication is claimed.
- **DEP-01 is still OPEN** (cf-worker semver GHSA-rfgr-cjwv-66j6,
  deferred under the Worker freeze) — explicitly tracked, NOT resolved.
- **RI-05 (`freeze-record-input-drift`) is still OPEN** — owned by the
  research package; the collector fails closed on it by design.
- No fresh local CodeQL scan at the final revision (CLI unavailable) —
  the remote CodeQL workflow on PR #78 is authoritative; this is
  recorded rather than papered over.
- No production claim is made: this changeset is `built` + locally
  verified only; independent acceptance by the maintainer is still
  required before any production claim.

## 8. WP-01S — FINAL ACCEPTANCE GATE CLOSURE (this changeset, baseline 5ac1442)

The independent acceptance audit of the published closure
(`5ac144295f78d70a28f103899552173a59771c10`) reproduced TWO residual
defects plus the still-open mandatory CI gate. Both defects were
reproduced against the REAL production entry point (child processes in
fixture repositories with mocked provider responses) BEFORE the fix:
**3/3 defect cases reproduced pre-fix** (the post-commit interrupted-run
evidence loss, the out-of-range provider row, and the unrelated-wallet
row) and **0/3 after**. The regression tests live in
`test/security/wp01s-acceptance-gate.test.js` (15 tests) driving the
actual script; all accepted Wave 6 improvements are preserved (the
frozen methodology, attribution predicate, freeze hashes, Window 4 and
the S1-S5 contracts are untouched and re-proven).

| # | Finding (reproduced) | Fix | Regression tests | Status |
| --- | --- | --- | --- | --- |
| A1 | Journal recovery evidence-loss protection: the interrupted-run reconciliation protected only the journal's PRE-RUN counter. In a post-commit interrupted run (state write landed, journal removal lost) the LATEST committed counter exceeds the pre-run snapshot; with buys.jsonl absent (repro: journal.snapshot=0, committed counter=3, cursor=toBlock=200, evidence absent → **exit 0**, counter recomputed 3→0, cursor 200 retained, journal deleted, no receipt) the committed evidence was silently written off | `scripts/oneoff/prospective-collect.js` — the protection floor in `reconcileInterruptedRun` is now MAX(journal pre-run snapshot, latest committed counter): evidence below EITHER (or absent while either commits observations) is historical evidence loss → **exit 2**, the committed state is NOT rewritten (counter + cursor stand), the journal is preserved, and the `historical-evidence-loss` receipt names BOTH counters (`committedLatestCounter` + `committedPreRunCounter`); both legitimate recoveries keep working (pre-commit crash: appends landed, state write did not; post-commit crash: state write landed, journal removal lost, evidence intact) | 5 tests: the reproduced post-commit loss (exit 2, state unchanged, journal preserved, dual-counter diagnostic), reduced-evidence variant, snapshot-floor protection when it exceeds the latest counter, POSITIVE pre-commit recovery, POSITIVE post-commit recovery | **Closed** |
| A2 | Prospective provider request binding: the S1 row validation checked structure and token but not the REQUEST the page answers. A structurally valid matching buy from block 999 received during a scan of [101..200] was persisted as an observation while the run reported success (repro: **exit 0**, cursor 100→200, evidence row with blockNumber 999); a row for an UNRELATED wallet was likewise accepted (repro: exit 0) | `scripts/oneoff/prospective-collect.js` — new `providerRowBindingFailureReason` validates EVERY provider row against the REQUEST: requested wallet (from or to), requested PEPE token, and the INCLUSIVE requested block range [fromBlock..toBlock]; `providerNonNegativeInteger` now requires SAFELY representable block/timestamp values BEFORE numeric conversion, and the derived millisecond timestamp must also be exactly representable; violations are provider errors → **exit 4**, cursor unchanged, no observation written. The frozen attribution predicate and valid non-buy transfer behavior are unchanged (wallet-associated rows that are not buys are confirmed coverage and simply not recorded) | 10 tests: the reproduced block-999 defect (exit 4, cursor unchanged, no evidence), below-range row, unrelated-wallet row, unsafe block number, unsafe timestamp, safe-alone-but-ms-overflow timestamp, whole-page rejection with in-range rows preceding, POSITIVE inclusive edges (fromBlock and toBlock both collected), POSITIVE non-buy transfer behavior, frozen-predicate byte-identical pin | **Closed** |
| A3 | Mandatory structural CI (F03): publish the verified workflow patch through a channel possessing workflow permission | Publication attempted through the current channel's primary contents endpoint: **rejected with a fresh `403 refusing to allow a GitHub App to create or update workflow .github/workflows/docs-status-check.yml without workflows permission` on `PUT /repos/ibis01/weaver/contents/.github/workflows/docs-status-check.yml` (2026-12-17, this session)** — a DIFFERENT endpoint from the previously recorded `POST /git/trees` refusal, so the block is now confirmed on both content-write paths. Per the work package, no equivalent API writes were attempted after the refusal. The verified patch remained receipted at `docs/security/f03-correction/docs-status-check-correction.patch` (verified to apply cleanly to the committed workflow and to produce the corrected file byte-for-byte, sha256 67289f11…), the corrected runner copy sat beside it, `scripts/check-status-docs.sh` kept the STATUS_CHECK_STRICT contract, and the ledger recorded the open gate + handoff. **RESOLVED 2026-12-17**: the maintainer provided a publish channel possessing the `workflow` scope (a PAT for this repository); the receipted patch was applied to `.github/workflows/docs-status-check.yml` with `git apply` and the live runner is byte-identical to the receipted corrected file (sha256 67289f11… re-verified); the ledger bump ships in the same commit as the workflow publication (the status-check `SYSTEM_PATHS` contract requires the ledger to move with `.github/workflows/`); the S4 gate test auto-detects the published runner and now asserts the PUBLISHED branch (verified green post-publication) | publication verified locally: patch applies cleanly, byte-identity re-checked (`cmp` + sha256), S4 PUBLISHED-branch assertions green, strict ledger validation re-run — the remaining acceptance step is the actual structural validation in REMOTE CI on PR #78 (handoff item 3) | **Closed (PUBLISHED 2026-12-17)** — published through the maintainer-provided PAT channel; remote CI demonstration on PR #78 is the acceptance step |

Verification at the final tree (Node 22.23.3, the `.nvmrc` version):

| Check | Result |
| --- | --- |
| Unit (mocha) | 925 passing / 2 pending (unchanged) |
| Integration | 30 passing (unchanged) |
| Security | 277 passing (262 + 15 new wp01s-acceptance-gate tests; S1-S5 suites re-aligned where the A2 binding contract supersedes the superseded S1 positive-control semantics) |
| Playwright E2E | 36 passing |
| cf-worker (frozen dir) | 43/43 passing (receipt only; untouched) |
| Totals | **1,311 passing + 2 pending** (pre-gate receipt 1,296+2; delta +15 security) |
| Defect reproduction | 3/3 pre-fix (post-commit evidence loss, out-of-range row, unrelated-wallet row), 0/3 post-fix |
| 49 cache records | compatible: S3 + R5 calibration suites pass over all 49 committed records (2,090 rows) — the trade-history validator and its calibration are untouched by this changeset |
| Build + bundle identity | pass; `dist/bundle.js` (c2e4d08c…) and `dist/bundle.min.js` (5b62ecd0…) byte-identical after rebuild (sha256 re-verified) |
| Scoring comparison vs `5ac1442` | 0 decision-field differences (18 fixtures, fresh detached-worktree baseline run; only the runs' own `receivedAt` wall-clock values differ) — `docs/security/evidence/methodology-comparison.json` §acceptanceGateRescan |
| npm audit | unchanged: root 0; cf-worker 1 moderate (DEP-01 GHSA-rfgr-cjwv-66j6 — deferred under the Worker freeze, NOT resolved) |
| Gitleaks final changeset | executed scan, 0 findings (see `docs/security/evidence/gitleaks-changeset-scan.json`, scan `wp01s-acceptance-gate-closure`) |
| CodeQL | no fresh LOCAL scan at the final revision (CLI unavailable in this environment — recorded, not claimed); the remote CodeQL workflow on PR #78 is the authoritative scanner for this revision |
| Ledger structural validation | pass (0 errors) under the strict contract |
| S4 CI gate (F03) | **PUBLISHED 2026-12-17**: live `.github/workflows/docs-status-check.yml` byte-identical to the receipted corrected runner (sha256 67289f11…); S4 test auto-flips to the PUBLISHED branch and passes; strict ledger validation re-run (0 errors); remote CI demonstration on PR #78 remains the acceptance step |

Maintainer handoff (A3 — publication status):

1. DONE 2026-12-17: the receipted patch was applied to
   `.github/workflows/docs-status-check.yml` through a channel
   possessing the `workflow` scope (maintainer-provided PAT); the live
   runner is byte-identical to the receipted corrected file
   `docs/security/f03-correction/docs-status-check.yml`, sha256
   67289f11a23b29e01f653f800b9f12e7e14129b722be7138aad4a3f062577143
   (re-verified with `cmp` + sha256 after `git apply`).
2. DONE 2026-12-17 (same commit as the publication):
   `docs/status-ledger.yml` records the gate as PUBLISHED (§
   wp01sAcceptanceGateF03Publication) and `verifiedAt` is bumped; the
   S4 gate test auto-flips to the published branch and pins the full
   corrected runner (`[main]` filters, setup-node + `npm ci`,
   `STATUS_CHECK_STRICT: '1'`) — green locally post-publication.
3. REMAINING (acceptance, not publication): actual structural
   validation in remote CI with demonstrated failure on invalid ledger
   content — the strict contract in `scripts/check-status-docs.sh`
   (exit 1 invalid data, exit 2 cannot-execute both fail the job) is
   now published on this branch; the docs-status-check workflow runs
   on PR #78 (pull_request → main) and on main after merge.
