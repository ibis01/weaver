#!/usr/bin/env node
"use strict";

/**
 * prospective-collect.js — Gate 0d prospective buyer observation run.
 *
 * RESEARCH METHODOLOGY (FROZEN — WP-01S-F2 C5): the PEPE/PAIR contract
 * addresses, the freeze date, the buyer cohort (data/pepe-buyer-list/
 * v2.json), the buy-attribution predicate (to=buyer, from=PAIR,
 * contractAddress=PEPE), the observation windows and the preregistered
 * protocol are unchanged by the WP-01S-F2 security remediation. Only
 * the persistence/failure machinery around the frozen methodology
 * changed, per the independently verified findings RI-01..RI-04.
 *
 * WP-01S-F2 outcome and exit-code contract (C3/RI-03) — a partial
 * collection can no longer report success to an external scheduler:
 *
 *   exit 0  complete-success            full coverage of [from..to]; may
 *                                       contain 0 new observations
 *   exit 0  no-new-blocks               chain head == cursor; trivially
 *                                       full coverage
 *   exit 1  fatal-failure               unexpected error (bug, environment)
 *   exit 2  invalid-research-state      freeze record missing/invalid,
 *                                       state.json or journal corrupt,
 *                                       irreconcilable counters/cursor
 *   exit 3  lock-contention             another run holds collector.lock
 *   exit 4  partial-provider-failure    provider fetch(es) failed; valid
 *                                       partial observations kept, cursor
 *                                       NOT advanced
 *   exit 5  quarantined-evidence        malformed/truncated evidence in
 *                                       buys.jsonl; originals preserved in
 *                                       quarantine, run fails closed
 *
 * Every run prints `OUTCOME: <name> exit=<code>` on stderr as the last
 * line so schedulers and humans see one authoritative verdict.
 *
 * Persistence protocol (C2/RI-02) — bounded, recoverable, no new
 * dependency:
 *   1. Runs are serialized by an exclusive-create run lock (B1:
 *      fail-closed, no time-based takeover).
 *   2. Before the first append, a write-ahead journal
 *      (data/prospective/journal.json, atomic + fsynced) records the
 *      intended scan range and the pre-run state snapshot.
 *   3. Observations append to buys.jsonl (tx-hash dedupe makes rescans
 *      idempotent).
 *   4. The cursor advances ONLY when every wallet fetch succeeded
 *      (confirmed complete coverage), and only in the fsynced atomic
 *      state write.
 *   5. The journal is removed ONLY AFTER the (fsynced) state write —
 *      both on the clean path and on the interrupted-run reconciliation
 *      path (WP-01S-F2 acceptance correction, finding R3: the
 *      reconciled state is persisted before the journal is removed). A
 *      journal found on startup therefore ALWAYS means "a previous run
 *      did not reach its clean end" and triggers deterministic
 *      reconciliation (below).
 *
 * Reconciliation on restart (deterministic; C2):
 *   - Evidence (buys.jsonl) is authoritative for the counter:
 *     buys_collected is recomputed from the record count on any
 *     inconsistency (explicit detection of drifted counters).
 *   - The cursor is trusted only at its two legal post-crash positions:
 *     == stateBefore.last_scanned_block (run crashed/partial: rescan is
 *     safe, dedupe prevents duplicates) or == journal.toBlock (run
 *     finished its loop and the state write landed: coverage confirmed).
 *     Anything else is invalid research state (exit 2).
 *   - The journal is then removed; historical evidence and the prior
 *     reconciliation record are never modified.
 *
 * Failure-injection tests kill the child at each persistence boundary
 * and assert recovery (test/security/oneoff-hardening.test.js).
 *
 * WP-01S final semantic integrity closure (this changeset, head after
 * 0a09f70) — two additional fail-closed contracts, each reproduced
 * against the published implementation BEFORE the fix:
 *
 *   S1 provider row integrity — a provider page is confirmed coverage
 *      only when EVERY row is a structurally and semantically valid
 *      transaction object (canonical 0x-hashed hash, canonical
 *      addresses, the requested PEPE token, non-negative integer block
 *      and timestamp, unsigned decimal amount). Any invalid row (empty
 *      object, missing hash/block/amount/timestamp, non-canonical
 *      values, wrong token) is a provider error: exit 4, cursor NOT
 *      advanced, no malformed record written to the evidence file.
 *   S2 historical evidence loss — a committed counter above the
 *      evidence record count is evidence loss, never reconciled away:
 *      missing, empty or reduced evidence fails closed (exit 2) with a
 *      quarantine receipt and the counter is NOT lowered while the
 *      cursor is retained. SAFE interrupted-run recovery (evidence at
 *      or ahead of the journal's committed pre-run counter) is
 *      explicitly distinguished: the collector only appends, so
 *      evidence ahead of the counter is the signature of appends that
 *      landed before a lost state write, and the counter is recomputed
 *      upward from evidence as before.
 *
 * WP-01S final ACCEPTANCE GATE closure (this changeset, head after
 * 5ac1442) — two residual defects independently reproduced against the
 * published closure:
 *
 *   A1 journal recovery evidence-loss protection — the interrupted-run
 *      reconciliation protected only the journal's PRE-RUN counter
 *      (stateBefore.buys_collected). In a post-commit interrupted run
 *      the state write had ALREADY landed (the journal removal was
 *      lost), so the LATEST committed counter could exceed the pre-run
 *      snapshot; when the evidence file was then lost, reconciliation
 *      lowered the committed counter to the absent evidence count,
 *      retained the advanced cursor, removed the journal and reported
 *      success (exit 0). The protection floor is now
 *      MAX(pre-run snapshot, latest committed counter): evidence below
 *      EITHER is historical evidence loss — exit 2, the committed state
 *      is left untouched, the journal is preserved, and the diagnostic
 *      names both counters. Both legitimate recoveries still work: the
 *      pre-commit crash (appends landed, state write did not) and the
 *      post-commit crash (state write landed, journal removal lost,
 *      evidence intact) reconcile exactly as before.
 *   A2 provider request binding — the S1 row validation checked
 *      structure and token but not the REQUEST the page answers: a
 *      structurally valid matching buy from block 999 received during a
 *      scan of [101..200] was persisted as an observation while the run
 *      reported success (exit 0, cursor advanced). Every provider row
 *      is now validated against the REQUESTED wallet (from or to), the
 *      REQUESTED token and the INCLUSIVE requested block range
 *      [fromBlock..toBlock]; block and timestamp values must be safely
 *      representable BEFORE numeric conversion (the derived millisecond
 *      timestamp too). Rows below or above the requested range,
 *      unrelated-wallet rows and unsafe-numeric rows are provider
 *      errors: exit 4, cursor unchanged, no observation written. The
 *      frozen attribution predicate (to=buyer, from=PAIR,
 *      contractAddress=PEPE) and the valid non-buy transfer behavior
 *      (wallet-associated transfers that are not buys are confirmed
 *      coverage but never recorded as observations) are unchanged.
 */

const fs = require("node:fs");
const crypto = require("node:crypto");
// WP-01S-F S2-F + acceptance-correction B + WP-01S-F2: hardened fs
// helpers (atomic + fsynced writes, existence-free reads, crash-
// consistent exclusive-create freeze records, symlink-safe appends,
// fail-closed run lock, output-directory trust validation).
const {
  atomicWriteFileSync,
  atomicCreateExclusiveSync,
  openAppendOnlySync,
  writeAllSync,
  acquireFileLockSync,
  readTextFileOrNull,
  readBufferOrNull,
  validateRealDirectorySync,
  fsyncDirSync,
  strictUtf8Decode,
} = require("./lib/atomic-fs.js");
// WP-01S-F2 C1/RI-01: freeze-record parsing and validation.
const {
  parseFreezeRecord,
  validateFreezeRecord,
  sha256Hex,
} = require("./lib/freeze-record.js");

// ── FROZEN research methodology (C5: do not change) ─────────────
const PEPE = "0x6982508145454ce325ddbe47a25d4ec3d2311933";
const PAIR = "0xa43fe16908251ee70ef74718545e4fe6c5ccec9f";
const API_ES = "https://api.blockscout.com/1/api";
const KEY = process.env.BLOCKSCOUT_API_KEY || "";
const HEADERS = { accept: "application/json", "user-agent": "weaver-prospective/1.0" };
const SLEEP_MS = 1500;
const FREEZE_DATE = "2026-10-18T00:00:00Z";
// The preregistered mandatory research inputs pinned by the freeze
// record (unchanged list — the freeze record grammar pins exactly these).
const FREEZE_REQUIRED_FILES = [
  "data/pepe-buyer-list/v2.json",
  "scripts/oneoff/find-pepe-buyers-v5.js",
  "js/intelligence/smart-money/wallet-profiler.js",
  "docs/experiments/gate-0d-prospective-preregistration-2026-10-18.md",
];
// ── end frozen methodology ───────────────────────────────

const PROSPECTIVE_DIR = "data/prospective";
const STATE_PATH = PROSPECTIVE_DIR + "/state.json";
const BUYS_PATH = PROSPECTIVE_DIR + "/buys.jsonl";
const FREEZE_PATH = PROSPECTIVE_DIR + "/freeze-hashes.txt";
const JOURNAL_PATH = PROSPECTIVE_DIR + "/journal.json";
// The attempt ledger written by prospective-score.js — historical
// research evidence for the first-run gate below.
const OUTCOMES_PATH = PROSPECTIVE_DIR + "/outcomes.jsonl";
const QUARANTINE_DIR = PROSPECTIVE_DIR + "/quarantine";
const LOCK_PATH = PROSPECTIVE_DIR + "/collector.lock";

const OUTCOME_EXIT_CODES = {
  "complete-success": 0,
  "no-new-blocks": 0,
  "fatal-failure": 1,
  "invalid-research-state": 2,
  "lock-contention": 3,
  "partial-provider-failure": 4,
  "quarantined-evidence": 5,
};

class OutcomeError extends Error {
  constructor(outcome, message, meta) {
    super(message);
    this.outcome = outcome;
    this.meta = meta || {};
  }
}

function log(m) { process.stderr.write(m + "\n"); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function lower(s) { return (s || "").toLowerCase(); }
function authUrl(u) {
  if (!KEY) return u;
  return u + (u.includes("?") ? "&" : "?") + "apikey=" + encodeURIComponent(KEY);
}

/**
 * Quarantine an artifact (C4/RI-04): preserve the original bytes
 * verbatim in data/prospective/quarantine/ plus a structured receipt.
 * The ORIGINAL file is never modified or deleted by this helper —
 * quarantine preserves, the caller decides the run outcome.
 */
function quarantineArtifact(kind, raw, meta) {
  fs.mkdirSync(QUARANTINE_DIR, { recursive: true });
  validateRealDirectorySync(QUARANTINE_DIR);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const base = kind + "-" + stamp;
  const rawPath = QUARANTINE_DIR + "/" + base + ".quarantined";
  const metaPath = QUARANTINE_DIR + "/" + base + ".meta.json";
  atomicWriteFileSync(rawPath, raw);
  atomicWriteFileSync(metaPath, JSON.stringify(Object.assign({ kind, quarantinedAt: new Date().toISOString() }, meta), null, 2) + "\n");
  log("QUARANTINE: " + kind + " preserved at " + rawPath + " (original evidence untouched)");
  return rawPath;
}

async function fetchJson(url, tries = 4) {
  for (let i = 0; i < tries; i++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      const res = await fetch(authUrl(url), { headers: HEADERS, signal: ctrl.signal });
      clearTimeout(timer);
      if (res.status === 429 && i + 1 < tries) { await sleep(3000 * Math.pow(2, i)); continue; }
      if (res.status === 402) { log("    402 credits"); return null; }
      if (!res.ok) { log("    HTTP " + res.status); return null; }
      return await res.json();
    } catch (e) {
      clearTimeout(timer);
      if (i + 1 === tries) { log("    err: " + e.message); return null; }
      await sleep(3000 * Math.pow(2, i));
    }
  }
  return null;
}

/**
 * WP-01S-F2 independent-acceptance correction (finding R1 — provider
 * coverage integrity): every provider response must be either EXPLICITLY
 * confirmed coverage or a provider error. A rate-limit response carrying
 * an EMPTY result array (status "0" + result [] without a no-transfers
 * message), a status-"1" response whose result array is missing or not
 * an array, or a page containing non-object rows is NEVER treated as
 * confirmed coverage — the wallet fetch fails, the run ends
 * partial-provider-failure, and the cursor cannot advance past the
 * unconfirmed range.
 *
 * WP-01S final semantic integrity closure (S1 — provider row
 * integrity): a page is confirmed coverage ONLY when EVERY row is a
 * structurally and semantically valid transaction object. Empty
 * objects, objects with missing or non-canonical hashes, missing or
 * negative blocks/timestamps, missing or signed/decimal amounts, and
 * rows for a token other than the requested PEPE contract are
 * REJECTED: the page is a provider error, the wallet fetch fails, and
 * the cursor cannot advance past the unconfirmed range. Previously an
 * empty object was silently skipped and a predicate-matching row with
 * a missing hash/block/amount was written to the evidence file as a
 * malformed record (txHash "", blockNumber null, missing pepAmount)
 * while the run reported success.
 */
const CONFIRMED_EMPTY_MESSAGES = [
  "no transactions found",
  "no token transfers found",
  "no transfers found",
  "no txs found",
];

// Transaction hash: "0x" + exactly 64 hex characters.
const PROVIDER_TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/;
// Canonical Ethereum address: "0x" + exactly 40 hex characters.
const PROVIDER_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/**
 * A2: a non-negative integer that is SAFELY REPRESENTABLE as a JS
 * number. A decimal string beyond Number.MAX_SAFE_INTEGER loses
 * precision the moment the collector converts it (Number(v)) — the
 * CONVERTED value, not the raw string, is what reaches the evidence
 * file — so an unrepresentable value is rejected BEFORE any numeric
 * conversion.
 */
function providerNonNegativeInteger(v) {
  if (typeof v === "number") return Number.isSafeInteger(v) && v >= 0;
  if (typeof v !== "string" || !/^\d+$/.test(v) || v.length === 0) return false;
  const n = Number(v);
  return Number.isSafeInteger(n) && n >= 0;
}

function providerUnsignedAmount(v) {
  // Token amounts are uint256 decimal strings from the provider; a
  // signed, fractional or missing amount is never a valid amount.
  if (typeof v === "number") return Number.isSafeInteger(v) && v >= 0;
  return typeof v === "string" && /^\d+$/.test(v) && v.length > 0;
}

/**
 * S1: structural + semantic validation of ONE provider transaction
 * row. Returns null when the row is a valid transaction object for the
 * requested query, or a short reason string naming the violation.
 */
function validateProviderTransactionRow(row) {
  if (!row || typeof row !== "object" || Array.isArray(row)) return "not-an-object";
  if (typeof row.hash !== "string" || !PROVIDER_TX_HASH_RE.test(row.hash)) return "invalid-hash";
  if (typeof row.from !== "string" || !PROVIDER_ADDRESS_RE.test(row.from)) return "invalid-from-address";
  if (typeof row.to !== "string" || !PROVIDER_ADDRESS_RE.test(row.to)) return "invalid-to-address";
  if (typeof row.contractAddress !== "string" || !PROVIDER_ADDRESS_RE.test(row.contractAddress)) return "invalid-contract-address";
  if (row.contractAddress.toLowerCase() !== PEPE) return "not-the-requested-token";
  if (!providerNonNegativeInteger(row.blockNumber)) return "invalid-block-number";
  if (!providerNonNegativeInteger(row.timeStamp)) return "invalid-timestamp";
  // A2: the collector persists Number(timeStamp) * 1000 as the
  // millisecond timestamp — the DERIVED value must also be exactly
  // representable BEFORE the conversion happens, or the evidence record
  // would carry an imprecise timestamp and a nonsensical ISO string.
  if (!Number.isSafeInteger(Number(row.timeStamp) * 1000)) return "invalid-timestamp";
  if (!providerUnsignedAmount(row.value)) return "invalid-amount";
  return null;
}

/**
 * A2 — provider REQUEST binding: structural validity PLUS the request
 * semantics. The page answers a specific query (address=<wallet>,
 * contractaddress=<PEPE>, startblock=<fromBlock>, endblock=<toBlock>);
 * a row the collector cannot bind to that request is never confirmed
 * coverage:
 *   - the row must be ASSOCIATED with the requested wallet (from or
 *     to) — a row for unrelated addresses cannot be attributed to the
 *     wallet whose history this scan fetches;
 *   - the row's block must be INSIDE the requested INCLUSIVE range
 *     [fromBlock..toBlock] — a matching buy from block 999 received
 *     while scanning [101..200] is outside the coverage the cursor
 *     would claim, and advancing past it would certify coverage the
 *     provider never returned.
 * Returns null when the row may take part in THIS scan, or a short
 * reason naming the violation. The frozen attribution predicate
 * (to=buyer, from=PAIR, contractAddress=PEPE) applied later in the
 * collection loop is unchanged: wallet-associated rows that are not
 * buys remain confirmed coverage and are simply not recorded.
 */
function providerRowBindingFailureReason(row, wallet, fromBlock, toBlock) {
  const structural = validateProviderTransactionRow(row);
  if (structural !== null) return structural;
  const w = String(wallet || "").toLowerCase();
  if (row.from.toLowerCase() !== w && row.to.toLowerCase() !== w) return "unrelated-to-requested-wallet";
  const blockNumber = typeof row.blockNumber === "number" ? row.blockNumber : Number(row.blockNumber);
  if (blockNumber < fromBlock) return "below-requested-block-range";
  if (blockNumber > toBlock) return "above-requested-block-range";
  return null;
}

function classifyProviderPage(d, page, wallet, fromBlock, toBlock) {
  if (!d || typeof d !== "object" || Array.isArray(d)) {
    return { verdict: "provider-error", reason: "malformed-response-page-" + page };
  }
  if (d.status === "1") {
    if (!Array.isArray(d.result)) {
      return { verdict: "provider-error", reason: "missing-or-non-array-result-page-" + page };
    }
    for (let i = 0; i < d.result.length; i++) {
      // A2: every row is validated against the REQUEST this page
      // answers (requested wallet, requested token, inclusive requested
      // block range) in addition to the structural S1 validation.
      const rowError = providerRowBindingFailureReason(d.result[i], wallet, fromBlock, toBlock);
      if (rowError !== null) {
        return { verdict: "provider-error", reason: "row-" + i + "-" + rowError + "-page-" + page };
      }
    }
    return { verdict: "rows", rows: d.result };
  }
  // status !== "1": only an EXPLICITLY confirmed empty result (empty
  // array AND a no-transfers message) may be treated as coverage.
  if (Array.isArray(d.result) && d.result.length === 0) {
    const msg = String(d.message || "").toLowerCase();
    if (CONFIRMED_EMPTY_MESSAGES.some((m) => msg.includes(m))) {
      return { verdict: "empty-confirmed" };
    }
  }
  return { verdict: "provider-error", reason: "api-status-" + d.status + "-page-" + page };
}

async function getLatestBlock() {
  // tokentx on PEPE endpoint returns latest block info in meta if available
  // Simpler: use the standard getblocknobytime or a known endpoint. We use
  // the block number from the last PEPE transfer globally as proxy.
  // Fallback: use current time -> block approximation via getblocknobytime.
  // R1: a malformed or ambiguous block response is a provider failure,
  // never a usable block number.
  const nowSec = Math.floor(Date.now() / 1000);
  const url = API_ES + "?module=block&action=getblocknobytime&timestamp=" + nowSec + "&closest=before";
  const d = await fetchJson(url);
  if (!d || typeof d !== "object" || Array.isArray(d) || d.status !== "1" ||
      !d.result || typeof d.result !== "object" || Array.isArray(d.result)) {
    return null;
  }
  const raw = d.result.blockNumber;
  const n = (typeof raw === "number" && Number.isSafeInteger(raw)) ? raw :
    (typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : NaN);
  return Number.isSafeInteger(n) ? n : null;
}

async function fetchBuys(wallet, fromBlock, toBlock) {
  const rows = [];
  for (let page = 1; page <= 10; page++) {
    const url = API_ES + "?module=account&action=tokentx"
      + "&address=" + wallet
      + "&contractaddress=" + PEPE
      + "&startblock=" + fromBlock
      + "&endblock=" + toBlock
      + "&sort=asc&page=" + page + "&offset=1000";
    const d = await fetchJson(url);
    if (!d) return { rows, error: "fetch-failed-page-" + page };
    const verdict = classifyProviderPage(d, page, wallet, fromBlock, toBlock);
    if (verdict.verdict === "provider-error") return { rows, error: verdict.reason };
    if (verdict.verdict === "empty-confirmed") return { rows, error: null };
    rows.push(...verdict.rows);
    if (verdict.rows.length < 1000) return { rows, error: null };
    await sleep(SLEEP_MS);
  }
  return { rows, error: "page-cap" };
}

/**
 * WP-01S-F2 independent-acceptance correction (finding R4 — freeze
 * integrity): first-run initialization is PROHIBITED whenever ANY
 * historical research evidence exists. A missing state.json alongside
 * evidence means the state was lost or removed — a first-run init would
 * re-record the freeze from CURRENT files (historical freeze records are
 * never regenerated) and orphan the evidence behind a fresh cursor.
 * Evidence: buys.jsonl (ANY size, including zero-byte — a prior run
 * created it), journal.json, outcomes.jsonl, quarantine entries and
 * archive entries.
 */
function historicalEvidenceExists() {
  if (readBufferOrNull(BUYS_PATH) !== null) return BUYS_PATH;
  if (readBufferOrNull(JOURNAL_PATH) !== null) return JOURNAL_PATH;
  if (readBufferOrNull(OUTCOMES_PATH) !== null) return OUTCOMES_PATH;
  for (const dir of [QUARANTINE_DIR, PROSPECTIVE_DIR + "/archive"]) {
    try {
      if (fs.readdirSync(dir).filter((n) => !n.startsWith(".")).length > 0) return dir;
    } catch (e) { /* directory absent — no evidence there */ }
  }
  return null;
}

/**
 * C1/RI-01 — freeze-record gate.
 *
 * - Record exists: parse it, require every mandatory research input to
 *   be pinned, and bind each recorded hash to the CURRENT bytes of the
 *   frozen input. Any inconsistency is a hard blocker: the run is
 *   quarantined and exits invalid-research-state; the original record
 *   is preserved untouched. The freeze date, cohort and methodology are
 *   never regenerated to make validation pass.
 * - Record absent and NO state exists (true first run at preregistration
 *   time): create the record exactly as the preregistration flow always
 *   did (crash-consistent exclusive create).
 * - Record absent but research state EXISTS: historical evidence is
 *   insufficient — the run is quarantined and blocked. Never silently
 *   regenerate a historical freeze record from current files.
 */
function ensureFreezeRecord(stateExists) {
  const raw = readTextFileOrNull(FREEZE_PATH);
  if (raw === null) {
    if (stateExists) {
      quarantineArtifact(
        "freeze-record-missing-with-research-state",
        "(record absent; nothing to preserve)\n",
        { reason: "research state exists but the preregistration freeze record is absent — historical evidence insufficient; run blocked" }
      );
      throw new OutcomeError(
        "invalid-research-state",
        "FATAL: research state exists but " + FREEZE_PATH + " is missing. " +
        "A historical freeze record cannot be regenerated from current files " +
        "(C1/RI-01). Resolve through the research package, not by re-recording."
      );
    }
    const files = FREEZE_REQUIRED_FILES;
    const lines = [
      "# Gate 0d freeze — SHA-256 at freeze",
      "# Freeze date: " + FREEZE_DATE,
      "# Recorded: " + new Date().toISOString(),
      "",
    ];
    let missingInput = null;
    for (const f of files) {
      const content = readBufferOrNull(f);
      if (content === null) { missingInput = f; break; }
      lines.push(sha256Hex(content) + "  " + f);
    }
    if (missingInput) {
      throw new OutcomeError(
        "invalid-research-state",
        "FATAL: cannot preregister — mandatory research input missing on first run: " + missingInput
      );
    }
    // WP-01S-F S2-F (CWE-367) + B2 crash consistency: atomic
    // exclusive-create; EEXIST tolerates a concurrent preregistration.
    try {
      atomicCreateExclusiveSync(FREEZE_PATH, lines.join("\n") + "\n");
    } catch (e) {
      if (e && e.code === "EEXIST") { log("freeze hashes already recorded; leaving the existing record untouched"); return; }
      throw e;
    }
    log("freeze hashes recorded");
    return;
  }

  // Record exists: validate before any collection (C1/RI-01).
  const parsed = parseFreezeRecord(raw);
  const currentHash = (p) => {
    const buf = readBufferOrNull(p);
    return buf === null ? null : sha256Hex(buf);
  };
  const verdict = validateFreezeRecord(parsed, { requiredFiles: FREEZE_REQUIRED_FILES, currentHash });
  if (!verdict.ok) {
    quarantineArtifact("freeze-record-invalid", raw, {
      reason: "freeze record failed validation against current frozen inputs",
      errors: verdict.errors,
    });
    throw new OutcomeError(
      "invalid-research-state",
      "FATAL: freeze record failed validation (" + verdict.errors.length + " error(s)). " +
      "Original record preserved untouched. The freeze date, cohort and methodology " +
      "are NOT regenerated to make validation pass (C1/RI-01); resolve through the " +
      "research package. First error: " + verdict.errors[0]
    );
  }
  log("freeze record validated: " + parsed.records.length + " inputs pinned and hash-bound");
}

/**
 * C4/RI-04 — strict evidence load. Every non-empty line of buys.jsonl
 * must be a complete JSON object. Malformed or truncated records (a
 * missing trailing newline means the last record may be torn) are
 * reported and quarantined — the original evidence file is never
 * modified — and the run fails closed. No silent skipping.
 *
 * WP-01S-F2 independent-acceptance correction (finding R2 — JSONL
 * integrity):
 *   - a legitimate ZERO-BYTE evidence file is accepted (zero records —
 *     a prior run created the file and appended nothing);
 *   - the evidence bytes are decoded with STRICT UTF-8 validation —
 *     invalid byte sequences fail closed instead of being silently
 *     replaced by U+FFFD and accepted as text;
 *   - the quarantine copy is written from the ORIGINAL BYTES, never
 *     from the decoded string, so preservation is byte-for-byte.
 *
 * Returns { records, existed, truncatedTail }; throws OutcomeError on
 * malformed evidence.
 */
function loadObservationsStrict() {
  const rawBytes = readBufferOrNull(BUYS_PATH);
  if (rawBytes === null) return { records: [], existed: false, truncatedTail: false };
  if (rawBytes.length === 0) return { records: [], existed: true, truncatedTail: false };
  let raw;
  try {
    raw = strictUtf8Decode(rawBytes);
  } catch (e) {
    quarantineArtifact("buys-jsonl-malformed", rawBytes, {
      reason: "evidence is not valid UTF-8 (strict decode failed: " + (e && e.message ? e.message : "unknown") + ")",
    });
    throw new OutcomeError(
      "quarantined-evidence",
      "FATAL: malformed evidence in " + BUYS_PATH + " (invalid UTF-8 — the byte stream is not decodable and is preserved byte-for-byte in quarantine). " +
      "Original evidence preserved untouched. Resolve through the research package, then rerun (C4/RI-04)."
    );
  }
  const endsWithNewline = rawBytes[rawBytes.length - 1] === 0x0a;
  const lines = raw.split("\n");
  const records = [];
  const malformed = [];
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i].trim();
    if (!s) continue;
    try {
      const j = JSON.parse(s);
      if (!j || typeof j !== "object" || Array.isArray(j)) {
        malformed.push({ lineNo: i + 1, raw: lines[i] });
        continue;
      }
      records.push(j);
    } catch (e) {
      malformed.push({ lineNo: i + 1, raw: lines[i] });
    }
  }
  if (malformed.length > 0 || !endsWithNewline) {
    const truncatedTail = !endsWithNewline;
    const fragment = truncatedTail ? lines[lines.length - 1] : "";
    if (truncatedTail && fragment.trim() !== "") {
      malformed.push({ lineNo: lines.length, raw: fragment, truncated: true });
    }
    const reasons = [];
    if (malformed.length > 0) reasons.push(malformed.length + " malformed line(s) at " + malformed.map((m) => m.lineNo).join(","));
    if (truncatedTail) reasons.push("file does not end with a newline — last record may be torn");
    // Byte-for-byte preservation: quarantine the ORIGINAL buffer, not
    // the decoded string (R2).
    quarantineArtifact("buys-jsonl-malformed", rawBytes, {
      reason: reasons.join("; "),
      malformedLines: malformed.map((m) => ({ lineNo: m.lineNo, truncated: !!m.truncated })),
    });
    throw new OutcomeError(
      "quarantined-evidence",
      "FATAL: malformed/truncated evidence in " + BUYS_PATH + " (" + reasons.join("; ") + "). " +
      "Original evidence preserved untouched, byte-for-byte; quarantine copy written. " +
      "Resolve through the research package, then rerun (C4/RI-04)."
    );
  }
  return { records, existed: true, truncatedTail: false };
}

/**
 * C2/RI-02 — journal reconciliation. A journal present at startup means
 * the previous run did not reach its clean end. Returns the trusted
 * cursor; recomputes the counter from evidence; throws OutcomeError on
 * irreconcilable state.
 *
 * WP-01S final semantic integrity closure (S2 — historical evidence
 * loss): SAFE interrupted-run recovery is distinguished from
 * HISTORICAL EVIDENCE LOSS by the direction of the counter delta. The
 * collector only ever APPENDS records, so during a legitimate
 * interrupted run the evidence file is always AT OR AHEAD of the
 * committed pre-run counter (appends landed, the state write did not)
 * — recomputing the counter UPWARD from evidence is safe. Evidence
 * BEHIND the committed counter (or a missing/empty evidence file while
 * the journal's pre-run snapshot commits observations) means the
 * historical evidence was lost or truncated between runs: the run
 * fails closed (exit 2) with a quarantine receipt and the committed
 * counter is NEVER lowered while the cursor is retained.
 *
 * WP-01S final acceptance gate closure (A1 — journal recovery
 * evidence-loss protection): "the committed counter" is BOTH the
 * journal's pre-run snapshot AND the latest committed counter in
 * state.json — a post-commit interrupted run leaves the latest counter
 * AHEAD of the pre-run snapshot (the state write landed, the journal
 * removal did not), and evidence lost after that commit must never be
 * reconciled away against the smaller pre-run snapshot. The floor is
 * MAX(snapshot, latest); both legitimate pre-commit and post-commit
 * recoveries keep reconciling upward from evidence.
 */
function reconcileInterruptedRun(journalRaw, state, evidence) {
  let journal;
  try {
    journal = JSON.parse(journalRaw);
  } catch (e) {
    quarantineArtifact("journal-corrupt", journalRaw, { reason: "journal.json is not valid JSON" });
    throw new OutcomeError("invalid-research-state", "FATAL: " + JOURNAL_PATH + " is corrupt (not valid JSON). Quarantined; resolve through the research package.");
  }
  if (!journal || typeof journal !== "object" || journal.schema !== "weaver-collect-journal/v1" ||
      !Number.isSafeInteger(journal.fromBlock) || !Number.isSafeInteger(journal.toBlock) ||
      !journal.stateBefore || !Number.isSafeInteger(journal.stateBefore.last_scanned_block) ||
      !Number.isSafeInteger(journal.stateBefore.buys_collected) || journal.stateBefore.buys_collected < 0) {
    quarantineArtifact("journal-invalid", journalRaw, { reason: "journal.json failed schema validation" });
    throw new OutcomeError("invalid-research-state", "FATAL: " + JOURNAL_PATH + " failed schema validation. Quarantined.");
  }
  // WP-01S-F2 independent-acceptance correction (finding R3 — journal
  // range validation): the journal's scan range must be consistent with
  // its own pre-run snapshot — fromBlock is the first UNscanned block,
  // and the range must be ordered. An inconsistent range is corrupt
  // state, not a resumable run.
  if (journal.fromBlock !== journal.stateBefore.last_scanned_block + 1) {
    quarantineArtifact("journal-invalid-range", journalRaw, {
      reason: "journal.fromBlock (" + journal.fromBlock + ") must equal stateBefore.last_scanned_block + 1 (" + (journal.stateBefore.last_scanned_block + 1) + ")",
    });
    throw new OutcomeError("invalid-research-state",
      "FATAL: " + JOURNAL_PATH + " range is inconsistent with its pre-run state snapshot " +
      "(fromBlock=" + journal.fromBlock + ", stateBefore.last_scanned_block=" + journal.stateBefore.last_scanned_block + "). Quarantined.");
  }
  if (journal.fromBlock > journal.toBlock) {
    quarantineArtifact("journal-invalid-range", journalRaw, {
      reason: "journal range is not ordered (fromBlock " + journal.fromBlock + " > toBlock " + journal.toBlock + ")",
    });
    throw new OutcomeError("invalid-research-state",
      "FATAL: " + JOURNAL_PATH + " range is not ordered (fromBlock=" + journal.fromBlock + " > toBlock=" + journal.toBlock + "). Quarantined.");
  }

  const before = journal.stateBefore.last_scanned_block;
  const toBlock = journal.toBlock;
  const cursor = state.last_scanned_block;

  // S2 — historical evidence loss vs safe interrupted-run recovery.
  // A1 (WP-01S final acceptance gate closure) — the protection floor is
  // BOTH committed counters: the journal's PRE-RUN snapshot
  // (stateBefore.buys_collected) AND the LATEST committed counter
  // (state.buys_collected). In a post-commit interrupted run the state
  // write had already landed (only the journal removal was lost), so the
  // latest committed counter can legitimately EXCEED the pre-run
  // snapshot — and it must be protected too: evidence below either
  // counter (or absent while either commits observations) is historical
  // evidence loss, never recovery.
  const committedBefore = journal.stateBefore.buys_collected;
  const committedLatest = state.buys_collected;
  const committedFloor = Math.max(committedBefore, committedLatest);
  const evidenceCount = evidence.records.length;
  if (committedFloor > 0 && (!evidence.existed || evidenceCount < committedFloor)) {
    quarantineArtifact("historical-evidence-loss",
      evidence.existed
        ? "(evidence file present but reduced below a committed counter; the ORIGINAL evidence file is left untouched)\n"
        : "(evidence file absent; nothing to preserve)\n",
      {
        reason: evidence.existed
          ? "evidence record count (" + evidenceCount + ") is BELOW a committed counter (latest committed " + committedLatest + ", pre-run snapshot " + committedBefore + ") during interrupted-run reconciliation — historical evidence was lost or truncated, not recovered"
          : "evidence file " + BUYS_PATH + " is absent while a committed counter commits observations (latest committed " + committedLatest + ", pre-run snapshot " + committedBefore + ") — historical evidence was lost",
        phase: "interrupted-run-reconciliation",
        committedCounter: committedFloor,
        committedLatestCounter: committedLatest,
        committedPreRunCounter: committedBefore,
        evidenceCount: evidenceCount,
        evidenceExisted: evidence.existed,
      });
    throw new OutcomeError(
      "invalid-research-state",
      "FATAL: HISTORICAL EVIDENCE LOSS (not a safe interrupted-run recovery). The latest committed counter is " +
      committedLatest + " observation(s) and the interrupted run's pre-run snapshot commits " + committedBefore +
      ", but the evidence file is " +
      (evidence.existed ? "reduced to " + evidenceCount + " record(s)" : "absent") +
      ". The collector only ever appends, so evidence can never legitimately fall behind a committed counter. " +
      "The committed state is NOT rewritten (counter " + committedLatest + " and cursor " + state.last_scanned_block +
      " stand), the journal is preserved, and the run fails closed; resolve through the research package."
    );
  }

  // Counter: evidence is authoritative (explicit inconsistency detection).
  const counterBefore = state.buys_collected;
  const counterConsistent = counterBefore === evidenceCount;
  if (evidenceCount > committedBefore) {
    log("RECONCILE: safe interrupted-run recovery — evidence (" + evidenceCount + ") is at or ahead of the committed pre-run counter (" + committedBefore + "); the collector only appends, counter recomputed from evidence");
  }

  // Cursor: only two legal post-crash positions.
  if (cursor === toBlock) {
    // Previous run finished its loop with zero errors and the state write
    // landed (coverage to toBlock confirmed) — only the journal removal
    // was lost. Accept the cursor.
    log("RECONCILE: previous run reached clean end (cursor==" + toBlock + " confirmed); journal removal was lost — accepting cursor, recomputing counter");
  } else if (cursor === before) {
    // Previous run crashed before the state write or ended partial with a
    // frozen cursor — coverage of [before+1..toBlock] is NOT confirmed.
    // The cursor stays; the rescan is made idempotent by the tx-hash
    // dedupe (no duplicate counting after interruption).
    log("RECONCILE: previous run interrupted — cursor stays at " + before + " (coverage beyond it is NOT confirmed); rescan with dedupe is safe");
  } else {
    quarantineArtifact("journal-irreconcilable", journalRaw, {
      reason: "cursor at an impossible post-crash position",
      cursor: cursor, stateBefore: before, toBlock: toBlock,
    });
    throw new OutcomeError(
      "invalid-research-state",
      "FATAL: irreconcilable cursor after interrupted run (cursor=" + cursor +
      ", stateBefore=" + before + ", journal.toBlock=" + toBlock + "). Quarantined."
    );
  }

  state.last_run_reconciliation = {
    at: new Date().toISOString(),
    journalRunId: journal.runId || null,
    interruptedRun: { fromBlock: journal.fromBlock, toBlock: toBlock, stateBefore: journal.stateBefore },
    cursorBefore: cursor,
    cursorAccepted: cursor === toBlock ? toBlock : before,
    counterBefore: counterBefore,
    counterAfter: evidenceCount,
    counterWasConsistent: counterConsistent,
  };
  if (!counterConsistent) {
    log("RECONCILE: buys_collected counter drift detected (state " + counterBefore + " vs evidence " + evidenceCount + ") — recomputed from evidence");
  }
  state.buys_collected = evidenceCount;
  // WP-01S-F2 independent-acceptance correction (finding R3 —
  // reconciliation durability): the JOURNAL IS NOT REMOVED HERE. The
  // reconciled state (cursor acceptance, counter recompute, reconciliation
  // record) is persisted by the caller BEFORE the journal is removed —
  // the same "journal outlives the state write" invariant the main loop
  // follows. Removing the journal first would let a crash in the
  // following window destroy the interrupted-run audit trail while the
  // reconciled state was never written.
  return state.last_scanned_block;
}

async function collectOnce() {
  const stateRaw = readTextFileOrNull(STATE_PATH);
  const stateExists = stateRaw !== null;

  // WP-01S-F2 independent-acceptance correction (finding R4 — freeze
  // integrity): first-run initialization is PROHIBITED whenever ANY
  // historical research evidence exists — not only when state.json is
  // present. A missing state.json alongside evidence means the state
  // was lost or removed; a first-run init here would re-record the
  // freeze from CURRENT files and orphan the evidence behind a fresh
  // cursor. This check MUST precede ensureFreezeRecord so no freeze
  // record is ever created for a run that is blocked by history.
  if (!stateExists) {
    const evidencePath = historicalEvidenceExists();
    if (evidencePath !== null) {
      quarantineArtifact("first-run-blocked-by-historical-evidence",
        "(historical research evidence present at " + evidencePath + "; nothing else to preserve)\n",
        { reason: "historical research evidence exists but state.json is absent — first-run initialization is prohibited (C1/RI-01)" }
      );
      throw new OutcomeError(
        "invalid-research-state",
        "FATAL: historical research evidence exists (" + evidencePath + ") but " + STATE_PATH +
        " is missing. First-run initialization is PROHIBITED while any historical evidence " +
        "exists (C1/RI-01): the freeze record would be re-recorded from current files and the " +
        "evidence would be orphaned behind a fresh cursor. Resolve through the research package."
      );
    }
  }

  // C1/RI-01: freeze-record gate before anything else.
  ensureFreezeRecord(stateExists);

  let state;
  if (stateRaw !== null) {
    try {
      state = JSON.parse(stateRaw);
    } catch (e) {
      quarantineArtifact("state-json-corrupt", stateRaw, { reason: "state.json is not valid JSON" });
      throw new OutcomeError("invalid-research-state", "FATAL: " + STATE_PATH + " is corrupt (not valid JSON). Quarantined; original preserved.");
    }
    if (!state || typeof state !== "object" || !Number.isSafeInteger(state.last_scanned_block) ||
        !Number.isSafeInteger(state.buys_collected) || !Number.isSafeInteger(state.freeze_block) ||
        state.buys_collected < 0 || state.last_scanned_block < state.freeze_block) {
      // WP-01S-F2 independent-acceptance correction (finding R3 — state
      // relationship validation): a negative counter or a cursor BEHIND
      // the freeze block is corrupt research state, not a resumable
      // position — accept neither.
      quarantineArtifact("state-json-invalid", stateRaw, { reason: "state.json failed schema/relationship validation (requires safe-integer freeze_block/cursor/counter, counter >= 0, cursor >= freeze_block)" });
      throw new OutcomeError("invalid-research-state", "FATAL: " + STATE_PATH + " failed schema/relationship validation. Quarantined.");
    }
  } else {
    log("initializing state (first run)");
    const currentBlock = await getLatestBlock();
    if (!currentBlock) {
      throw new OutcomeError("partial-provider-failure", "FATAL: cannot get latest block (provider unreachable) — preregistration state not initialized");
    }
    state = {
      freeze_block: currentBlock,
      freeze_date: FREEZE_DATE,
      last_scanned_block: currentBlock,
      first_run_at: new Date().toISOString(),
      buys_collected: 0,
    };
    atomicWriteFileSync(STATE_PATH, JSON.stringify(state, null, 2));
    log("state initialized at block " + currentBlock);
    log("no buys can exist yet (scanned = current). Run next week to collect.");
    return "complete-success";
  }

  // C4/RI-04: strict evidence load (fail-closed on malformed evidence).
  const evidence = loadObservationsStrict();
  const evidenceRecords = evidence.records;
  const evidenceExisted = evidence.existed;

  // C2/RI-02: reconcile an interrupted previous run, if any.
  const journalRaw = readTextFileOrNull(JOURNAL_PATH);
  if (journalRaw !== null) {
    reconcileInterruptedRun(journalRaw, state, evidence);
    // WP-01S-F2 independent-acceptance correction (finding R3 —
    // reconciliation durability): the reconciled state (cursor
    // acceptance, counter recompute, reconciliation record) is persisted
    // and durable BEFORE the journal is removed. The journal's presence
    // therefore keeps meaning "the previous run did not reach its clean
    // end" for EVERY crash window.
    atomicWriteFileSync(STATE_PATH, JSON.stringify(state, null, 2));
    try { fs.unlinkSync(JOURNAL_PATH); } catch (/* already gone */ _) { /* ignore */ }
  } else {
    // S2 — historical evidence loss: with NO interrupted-run journal, a
    // committed counter above the evidence record count means evidence
    // was lost or truncated BETWEEN runs (there is no interrupted run
    // whose safe recovery could explain it). Missing or empty evidence
    // while the state commits observations is loss as well. The run
    // fails closed with a quarantine receipt; the committed counter is
    // NEVER silently lowered while the advanced cursor is retained.
    if (state.buys_collected > 0 && (!evidenceExisted || evidenceRecords.length < state.buys_collected)) {
      quarantineArtifact("historical-evidence-loss",
        evidenceExisted
          ? "(evidence file present but reduced below the committed counter; the ORIGINAL evidence file is left untouched)\n"
          : "(evidence file absent; nothing to preserve)\n",
        {
          reason: evidenceExisted
            ? "evidence record count (" + evidenceRecords.length + ") is BELOW the committed counter (" + state.buys_collected + ") with no interrupted-run journal — historical evidence was lost or truncated between runs"
            : "evidence file " + BUYS_PATH + " is absent while the committed counter is " + state.buys_collected + " — historical evidence was lost",
          phase: "startup-without-journal",
          committedCounter: state.buys_collected,
          evidenceCount: evidenceRecords.length,
          evidenceExisted: evidenceExisted,
        });
      throw new OutcomeError(
        "invalid-research-state",
        "FATAL: HISTORICAL EVIDENCE LOSS — state commits " + state.buys_collected + " observation(s) but the evidence file is " +
        (evidenceExisted ? "reduced to " + evidenceRecords.length + " record(s)" : "missing or empty") +
        ". A committed counter is never silently lowered while an advanced cursor is retained, and a missing, empty or reduced " +
        "evidence file is never reconciled away. Only a journal-marked interrupted run with evidence AT OR AHEAD of the committed " +
        "counter is safe recovery. Resolve through the research package."
      );
    }
    // Even without an interrupted run, detect explicit counter drift.
    // Only an UPWARD drift is reconciled (evidence ahead of the counter:
    // records were appended before a lost state write — evidence is
    // authoritative); a downward drift is rejected above as evidence
    // loss (S2).
    if (state.buys_collected !== evidenceRecords.length) {
      log("RECONCILE: buys_collected counter drift detected (state " + state.buys_collected + " vs evidence " + evidenceRecords.length + ") — recomputed from evidence");
      state.last_run_reconciliation = {
        at: new Date().toISOString(),
        journalRunId: null,
        reason: "counter drift without interrupted-run journal",
        counterBefore: state.buys_collected,
        counterAfter: evidenceRecords.length,
        counterWasConsistent: false,
      };
      state.buys_collected = evidenceRecords.length;
      // R3: persist the recompute immediately — the reconciliation
      // record must survive a crash before the next state write.
      atomicWriteFileSync(STATE_PATH, JSON.stringify(state, null, 2));
    }
  }

  log("last scanned: " + state.last_scanned_block);
  const latestBlock = await getLatestBlock();
  if (!latestBlock) {
    state.last_run_at = new Date().toISOString();
    state.last_run_outcome = "partial-provider-failure";
    atomicWriteFileSync(STATE_PATH, JSON.stringify(state, null, 2));
    throw new OutcomeError("partial-provider-failure", "FATAL: cannot get latest block — coverage incomplete, cursor NOT advanced");
  }
  log("current block: " + latestBlock);

  if (latestBlock <= state.last_scanned_block) {
    state.last_run_at = new Date().toISOString();
    state.last_run_outcome = "no-new-blocks";
    state.last_run_partial = false;
    state.last_run_errors = 0;
    atomicWriteFileSync(STATE_PATH, JSON.stringify(state, null, 2));
    log("no new blocks; nothing to do");
    return "no-new-blocks";
  }

  const buyers = JSON.parse(fs.readFileSync("data/pepe-buyer-list/v2.json", "utf8")).buyers;
  log("scanning " + buyers.length + " wallets from " + (state.last_scanned_block + 1) + " to " + latestBlock);

  // C2/RI-02: open the write-ahead journal BEFORE the first append.
  const runId = process.pid + "." + crypto.randomBytes(6).toString("hex");
  atomicWriteFileSync(JOURNAL_PATH, JSON.stringify({
    schema: "weaver-collect-journal/v1",
    runId,
    openedAt: new Date().toISOString(),
    fromBlock: state.last_scanned_block + 1,
    toBlock: latestBlock,
    stateBefore: {
      last_scanned_block: state.last_scanned_block,
      buys_collected: state.buys_collected,
    },
    status: "open",
  }, null, 2) + "\n");

  const seen = new Set();
  for (const rec of evidenceRecords) {
    if (rec && rec.txHash) seen.add(rec.txHash);
  }
  log("dedupe set loaded: " + seen.size + " known tx hashes");
  // WP-01S-F acceptance correction B4 (symlink safety) + WP-01S-F2 B4
  // (fail closed when O_NOFOLLOW is unavailable): the append handle is
  // opened unconditionally with O_NOFOLLOW; records go through
  // writeAllSync so a crash can never leave a half line.
  const outFh = openAppendOnlySync(BUYS_PATH);

  let newBuys = 0, errors = 0, dupesSkipped = 0;
  try {
    for (let i = 0; i < buyers.length; i++) {
      const addr = buyers[i].address.toLowerCase();
      process.stderr.write("[" + (i+1) + "/" + buyers.length + "] " + addr.slice(0, 10) + " ");
      const res = await fetchBuys(addr, state.last_scanned_block + 1, latestBlock);
      if (res.error) { log("ERR " + res.error); errors++; continue; }
      let added = 0;
      for (const r of res.rows) {
        if (lower(r.to) !== addr) continue;
        if (lower(r.from) !== PAIR) continue;
        if (lower(r.contractAddress) !== PEPE) continue;
        const ts = Number(r.timeStamp) * 1000;
        // A2 defense in depth: validation already guarantees the derived
        // millisecond timestamp is exactly representable; the write guard
        // never substitutes a float for the persisted timestamp.
        if (!Number.isSafeInteger(ts)) continue;
        const txHash = lower(r.hash);
        if (seen.has(txHash)) { dupesSkipped++; continue; }
        seen.add(txHash);
        writeAllSync(outFh, JSON.stringify({
          wallet: addr,
          txHash,
          blockNumber: Number(r.blockNumber),
          timestamp: ts,
          timestampIso: new Date(ts).toISOString(),
          pepAmount: r.value,
          collectedAt: new Date().toISOString(),
        }) + "\n");
        added++;
      }
      log(added + " new");
      newBuys += added;
      await sleep(SLEEP_MS);
    }
    // WP-01S-F2 independent-acceptance correction (finding R3 —
    // persistence integrity): the appended evidence is synchronized to
    // disk BEFORE the cursor may advance. A state write claiming
    // coverage of [cursor+1..latest] without durable evidence could
    // lose observations to a power loss while the cursor reports them
    // as collected.
    fs.fsyncSync(outFh);
  } finally {
    fs.closeSync(outFh);
  }
  // R3 continued: when this run CREATED the evidence file, its directory
  // entry must also be synchronized — an fsynced payload behind a
  // directory entry that never reached disk can still vanish on power
  // loss. If the platform/filesystem refuses the directory fsync, fail
  // closed BEFORE the cursor advance; the journal is left in place and
  // the next run reconciles and rescans safely (tx-hash dedupe).
  const evidenceDirFsync = fsyncDirSync(PROSPECTIVE_DIR);
  if (!evidenceExisted && !evidenceDirFsync) {
    throw new OutcomeError("fatal-failure",
      "FATAL: " + BUYS_PATH + " was created during this run but its directory entry could not be " +
      "fsynced (fsyncDirSync refused by the filesystem). The cursor must not advance past evidence " +
      "whose durable existence cannot be guaranteed (B3). The journal is left in place; the next " +
      "run reconciles and rescans safely (tx-hash dedupe).");
  }

  if (errors === 0) state.last_scanned_block = latestBlock;
  state.last_run_at = new Date().toISOString();
  state.last_run_partial = errors > 0;
  state.last_run_errors = errors;
  state.last_run_outcome = errors > 0 ? "partial-provider-failure" : "complete-success";
  state.buys_collected = evidenceRecords.length + newBuys;
  // WP-01S-F S2-F (CWE-367) + WP-01S-F2 B3 (fsync before rename, parent
  // directory fsync after): the cursor advance is crash-durable — a
  // cursor beyond confirmed coverage can no longer be published by a
  // partially-fsynced state write.
  atomicWriteFileSync(STATE_PATH, JSON.stringify(state, null, 2));

  // C2/RI-02: clean end — remove the journal AFTER the state write.
  try { fs.unlinkSync(JOURNAL_PATH); } catch (/* already gone */ _) { /* ignore */ }

  log("");
  log("new buys: " + newBuys + "  total: " + state.buys_collected + "  errors: " + errors);
  log("duplicates skipped by tx-hash dedupe: " + dupesSkipped);
  if (errors > 0) {
    log("PARTIAL COVERAGE — " + errors + " wallet fetch(es) failed; rows from successful wallets are kept (dedupe makes the next rescan safe) and the cursor is NOT advanced. last_run_partial=true recorded in state.json. This run MUST NOT be treated as a clean success.");
    return "partial-provider-failure";
  }
  return "complete-success";
}

async function main() {
  if (!KEY) { console.error("BLOCKSCOUT_API_KEY not set"); process.exit(1); }
  fs.mkdirSync(PROSPECTIVE_DIR, { recursive: true });
  // WP-01S-F2 B4/F06: the output directory is a trust boundary — every
  // component must be a real directory (no symlinked components).
  validateRealDirectorySync(PROSPECTIVE_DIR);
  // WP-01S-F acceptance correction B1 + WP-01S-F2 B1 (fail-closed lock,
  // no time-based takeover): serialize invocations; concurrent runs and
  // crashed-run locks fail closed with the documented operator recovery
  // procedure instead of racing a takeover.
  const releaseLock = acquireFileLockSync(LOCK_PATH);
  let outcome;
  try {
    outcome = await collectOnce();
  } finally {
    releaseLock();
  }
  return outcome;
}

main().then((outcome) => {
  const code = OUTCOME_EXIT_CODES[outcome] !== undefined ? OUTCOME_EXIT_CODES[outcome] : 1;
  log("OUTCOME: " + outcome + " exit=" + code);
  process.exit(code);
}).catch((e) => {
  if (e && e.outcome) {
    const code = OUTCOME_EXIT_CODES[e.outcome] !== undefined ? OUTCOME_EXIT_CODES[e.outcome] : 1;
    log("FATAL[" + e.outcome + "]: " + (e.message || e));
    log("OUTCOME: " + e.outcome + " exit=" + code);
    process.exit(code);
  }
  if (e && e.code === "ELOCKED") {
    log("FATAL[lock-contention]: " + (e.message || e));
    log("OUTCOME: lock-contention exit=3");
    process.exit(3);
  }
  console.error(e.stack || e);
  log("OUTCOME: fatal-failure exit=1");
  process.exit(1);
});
