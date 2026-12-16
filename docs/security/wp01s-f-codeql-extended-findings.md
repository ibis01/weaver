# Extended CodeQL Suite — High-Severity Findings Register (S2-F)

Status: current record of WP-01S-F task S2-F. Reproduction: CodeQL CLI
2.27.7 (codeql-action bundle `codeql-bundle-v2.27.7`), javascript query
pack 2.5.2, database built from the branch tree at the pre-fix state
(head `d49490e825026fdb2eec20d3751fb3ac94b024f3`).

**Suite results, pre-fix tree:**

| Suite | Findings | High (security-severity ≥ 7.0) |
| --- | --- | --- |
| `javascript-code-scanning` (GitHub default, what `codeql.yml` publishes) | **0** | 0 — the nine R6 (WP-01S-R) remediations held |
| `javascript-security-extended` (extended suite) | 19 | **7** |

All seven high-severity findings sit in `scripts/oneoff/` — operator-run
research scripts outside the frozen surfaces (`cf-worker/`, `js/`,
`dist/`) and outside the runtime request path. The remaining 12 extended
findings (all below the high threshold) are assessed in §8.

## The seven high-severity findings

### F1 + F2 — js/insecure-temporary-file (CWE-377, CWE-378) — sev 7.0

- **Source locations:** `scripts/oneoff/windowed-net-check.js:159`,
  `scripts/oneoff/full-windowed-net-check.js:175` (pre-fix lines).
- **Pattern:** both scripts write their JSON result to a fixed,
  predictable path in the shared temp directory (`/tmp/windowed-net-check.json`,
  `/tmp/full-windowed-check.json`) via `fs.writeFileSync` — the file is
  created without exclusive semantics and follows symlinks.
- **Reachability / exploitability:** executed only when the operator runs
  the research script; not reachable from any network surface. On a
  multi-user host, a local attacker who can write to the shared temp dir
  can pre-plant the path as a symlink to a file owned by the operator and
  have the script overwrite that target, or groom the path to swap
  results (integrity of the research artifact). Classic CWE-377/378.
- **Operational impact:** local, pre-conditions require an attacker with
  local access to the operator machine; impact is corruption of analysis
  outputs or overwriting of an operator-owned file. No production or
  user-data exposure.
- **Remediation:** both scripts now write into a fresh private directory
  created with `fs.mkdtempSync(path.join(os.tmpdir(), '<prefix>-'))`
  (mode 0700, unpredictable name) and log the actual output path; the
  result file is written with mode 0600. The fixed `/tmp` paths are gone.
- **Regression evidence:** `test/security/oneoff-hardening.test.js` —
  "no longer writes a fixed /tmp path and uses a private temp dir" for
  both scripts (source pins) plus the vm parse check; post-fix extended
  suite re-run reports 0 high findings (see §9).

### F3–F6 — js/file-system-race (CWE-367) — sev 7.7 ×4 in prospective-collect.js

- **Source locations:** `scripts/oneoff/prospective-collect.js:110, 136,
  167, 206` (pre-fix lines).
- **Pattern (per site):**
  - `:110` — freeze record `existsSync(hashPath)` → `writeFileSync(hashPath)`:
    the freeze hash record (Gate 0d audit trail) could be silently
    overwritten if it appeared between check and write (e.g. two first
    runs in parallel).
  - `:136` — state initialization: `existsSync(statePath)` false-branch →
    `writeFileSync(statePath)`: two concurrent first runs could both
    pass the check and clobber.
  - `:167` — `existsSync(buysPath)` → `readFileSync` (dedupe set) →
    `openSync(buysPath, "a")`: the append handle rode on a stale
    existence check.
  - `:206` — read-modify-write of `state.json` (`readFileSync` at :124 →
    `writeFileSync` at :206): a concurrent rerun could interleave and
    the cursor (`last_scanned_block`) could be regressed or the file
    torn.
- **Reachability / exploitability:** operator-run script; exploitation
  requires local concurrent execution or a local file adversary. The
  realistic operational risk is **self-inflicted**: the script is
  explicitly re-run after partial failures (cursor-freeze logic), so
  overlapping runs are plausible; a clobbered freeze record or regressed
  cursor would silently corrupt the Gate 0d prospective-collection audit
  trail and data.
- **Operational impact:** integrity of the prospective research dataset
  and freeze evidence; no production/user exposure.
- **Remediation:**
  - freeze record: no `existsSync()` probe remains in `writeFreezeHashes` —
    the record is written with exclusive-create (`flag: "wx"`, mode 0600)
    and tolerates `EEXIST` by leaving the existing record untouched; the
    O_EXCL write IS the existence check (atomic), so the never-overwrite
    intent is enforced without a check-then-use window;
  - the hashed input files are read through `readBufferOrNull`
    (existence-free, byte-exact — sha256 semantics unchanged);
  - both `state.json` writes go through `scripts/oneoff/lib/atomic-fs.js`
    `atomicWriteFileSync` (unique O_EXCL temp file in the same directory,
    then `rename(2)`) — atomic replace, no torn file, no check-then-write;
  - the dedupe read uses `readTextFileOrNull` (existence-free read) and
    the append handle is opened unconditionally (`'a'` creates when
    missing) — the check-then-open window is gone;
  - the state read uses `readTextFileOrNull` (identical observable
    behavior to the `existsSync`+read pair).
- **Iteration record (verification-driven):** the first post-fix extended-suite
  re-run confirmed the original four sites fixed but surfaced one residual
  link in the same file (the `existsSync(hashPath)` early-return still
  referenced by the detector) — eliminated in a second pass by removing the
  probe entirely (exclusive-create semantics above).
- **Regression evidence:** behavioral tests of the helper in
  `test/security/oneoff-hardening.test.js` (atomic replace, no temp
  leftovers on success/failure, **refuses to follow a pre-planted
  symlink at the target**, ENOENT-tolerant reads incl. byte-exact buffer
  variant, non-ENOENT rethrow) and source pins asserting the absence of
  every old check-then-use pair (`statePath`, `buysPath`, `hashPath`).

### F7 — js/file-system-race (CWE-367) — sev 7.7 in pull-treatment-trade-history.js

- **Source location:** `scripts/oneoff/pull-treatment-trade-history.js:123`
  (pre-fix line; the same site also carries the below-threshold
  `js/http-to-file-access` flag, see §8).
- **Pattern:** `existsSync(outPath)` (:102, cache check) → network fetch →
  `writeFileSync(outPath)` (:123): the trade-history cache file could be
  clobbered through the stale check window by a concurrent rerun, and a
  crash mid-write leaves a torn JSON cache that later runs parse-fail on.
- **Reachability / exploitability:** operator-run; the same re-run-after-failure
  workflow makes concurrent instances realistic. Local adversary needed
  for deliberate exploitation.
- **Operational impact:** integrity of the per-wallet trade-history cache
  (Gate 0b inputs); torn cache files cause subsequent runs to crash.
- **Remediation:** three changes — (1) the write goes through
  `atomicWriteFileSync` (atomic, no torn cache, no check-then-write);
  (2) the cache check uses `readTextFileOrNull`; (3) defense in depth:
  the output path is derived from the local buyer list, so canonical
  Ethereum address validation (`scripts/oneoff/lib/eth-address.js`:
  lowercase `"0x"` + exactly 40 hex, plus a resolved-path containment
  check) now guards path construction — a corrupted or tampered list
  entry can never steer the write outside `data/trade-history/` (also
  addresses the CWE-434 half of the below-threshold flag).
  Acceptance-correction note: this guard was first published as a bare
  `/^[0-9a-f]{40}$/` assertion, which rejected the `0x`-prefixed
  addresses the committed dataset actually contains (P0 functional
  regression — the collector refused every real buyer); the canonical
  validator repaired admission while keeping the security shape (see
  `docs/security/wp01s-f-security-register.md` §4).
- **Regression evidence:** source pins in
  `test/security/oneoff-hardening.test.js` + helper behavior tests; see §9.

## §8 Extended-suite findings below the high threshold (documented, not suppressed)

| Rule | CWE | Sev | Locations | Assessment |
| --- | --- | --- | --- | --- |
| `js/file-access-to-http` | CWE-200 | 6.5 | check-eval-window-availability.js:59, full-windowed-net-check.js:53, prospective-collect.js:29, pull-entry-blocks-v1.js:20, pull-treatment-trade-history.js:48, windowed-net-check.js:36, pattern-check-v2.js:87 | **By design**: these scripts read wallet/address lists from `data/` and query Blockscout for them — file data flowing into outbound requests IS the research purpose. Inputs are repository-controlled artifacts; destinations are fixed allowlisted API hosts. No user input; no fix without destroying the tool. |
| `js/http-to-file-access` | CWE-912/CWE-434 | 6.3 | fetch-market-data.js:102, find-pepe-buyers-v2.js:210, find-pepe-buyers-v3.js:143, find-pepe-buyers.js:142, atomic-fs.js:34 (via pull-treatment-trade-history.js) | Archiving fetched API responses to local data files is the scripts' purpose. The original pull-treatment-trade-history.js flag (path derived from the buyer list) was RESOLVED by the canonical Ethereum address validation guard (`scripts/oneoff/lib/eth-address.js` — `"0x"` + 40 hex + resolved-path containment; the initial bare-hex form of this guard was a P0 functional regression and was repaired under the acceptance corrections). The remaining helper-level flag (`atomic-fs.js:34`) is the generic write primitive receiving caller-provided content, with the caller now shape-guarded. Residual risk accepted and documented (operator-only tooling, repository-controlled path components). |

These 11 below-threshold findings are not suppressed (no
`// codeql[...]` suppressions, no config removals); they are assessed as
intended behavior of operator-run research tooling. The default
code-scanning suite (the one that publishes to GitHub) reports 0
findings.

## §9 Post-fix verification (final tree)

| Check | Result |
| --- | --- |
| Extended suite on the final fixed tree (fresh database `db5`, all queries evaluated) | **11 findings, 0 high** (was 19 findings / 7 high pre-fix; the 7 high are remediated, 1 below-threshold flag resolved by the path guard) |
| Default suite on the final fixed tree | **0 findings** |
| `node --check` on all 5 touched files | pass |
| `test/security/oneoff-hardening.test.js` | 15 passing |
| Frozen surfaces (`cf-worker/`, `js/`, `dist/`) | untouched |
| WP-01 methodology (weights/thresholds/Window 4) | untouched |
