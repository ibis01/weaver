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
 *   5. The journal is removed after the state write. A journal found on
 *      startup therefore always means "a previous run did not reach its
 *      clean end" and triggers deterministic reconciliation (below).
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

async function getLatestBlock() {
  // tokentx on PEPE endpoint returns latest block info in meta if available
  // Simpler: use the standard getblocknobytime or a known endpoint. We use
  // the block number from the last PEPE transfer globally as proxy.
  // Fallback: use current time -> block approximation via getblocknobytime.
  const nowSec = Math.floor(Date.now() / 1000);
  const url = API_ES + "?module=block&action=getblocknobytime&timestamp=" + nowSec + "&closest=before";
  const d = await fetchJson(url);
  if (!d || d.status !== "1") return null;
  const n = Number(d.result && d.result.blockNumber);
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
      if (d.status !== "1") {
      // Treat as empty-success when the payload is a valid empty array,
      // regardless of message text. Blockscout's empty-result message
      // varies ("No transactions found", "No token transfers found",
      // missing message entirely).
      if (Array.isArray(d.result) && d.result.length === 0) {
        return { rows, error: null };
      }
      const msg = String(d.message || "").toLowerCase();
      if (msg.includes("no") &&
          (msg.includes("transaction") || msg.includes("token transfer"))) {
        return { rows, error: null };
      }
      return { rows, error: "api-status-" + d.status };
    }
    const pageRows = d.result || [];
    rows.push(...pageRows);
    if (pageRows.length < 1000) return { rows, error: null };
    await sleep(SLEEP_MS);
  }
  return { rows, error: "page-cap" };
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
 * Returns { records, warnings }; throws OutcomeError on malformed
 * evidence.
 */
function loadObservationsStrict() {
  const raw = readTextFileOrNull(BUYS_PATH);
  if (raw === null) return { records: [], truncatedTail: false };
  const endsWithNewline = raw.endsWith("\n");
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
    quarantineArtifact("buys-jsonl-malformed", raw, {
      reason: reasons.join("; "),
      malformedLines: malformed.map((m) => ({ lineNo: m.lineNo, truncated: !!m.truncated })),
    });
    throw new OutcomeError(
      "quarantined-evidence",
      "FATAL: malformed/truncated evidence in " + BUYS_PATH + " (" + reasons.join("; ") + "). " +
      "Original evidence preserved untouched; quarantine copy written. " +
      "Resolve through the research package, then rerun (C4/RI-04)."
    );
  }
  return { records, truncatedTail: false };
}

/**
 * C2/RI-02 — journal reconciliation. A journal present at startup means
 * the previous run did not reach its clean end. Returns the trusted
 * cursor; recomputes the counter from evidence; throws OutcomeError on
 * irreconcilable state.
 */
function reconcileInterruptedRun(journalRaw, state, evidenceRecords) {
  let journal;
  try {
    journal = JSON.parse(journalRaw);
  } catch (e) {
    quarantineArtifact("journal-corrupt", journalRaw, { reason: "journal.json is not valid JSON" });
    throw new OutcomeError("invalid-research-state", "FATAL: " + JOURNAL_PATH + " is corrupt (not valid JSON). Quarantined; resolve through the research package.");
  }
  if (!journal || typeof journal !== "object" || journal.schema !== "weaver-collect-journal/v1" ||
      !Number.isSafeInteger(journal.fromBlock) || !Number.isSafeInteger(journal.toBlock) ||
      !journal.stateBefore || !Number.isSafeInteger(journal.stateBefore.last_scanned_block)) {
    quarantineArtifact("journal-invalid", journalRaw, { reason: "journal.json failed schema validation" });
    throw new OutcomeError("invalid-research-state", "FATAL: " + JOURNAL_PATH + " failed schema validation. Quarantined.");
  }

  const before = journal.stateBefore.last_scanned_block;
  const toBlock = journal.toBlock;
  const cursor = state.last_scanned_block;

  // Counter: evidence is authoritative (explicit inconsistency detection).
  const evidenceCount = evidenceRecords.length;
  const counterBefore = state.buys_collected;
  const counterConsistent = counterBefore === evidenceCount;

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
  try { fs.unlinkSync(JOURNAL_PATH); } catch (/* already gone */ _) { /* ignore */ }
  return state.last_scanned_block;
}

async function collectOnce() {
  const stateRaw = readTextFileOrNull(STATE_PATH);
  const stateExists = stateRaw !== null;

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
        !Number.isSafeInteger(state.buys_collected)) {
      quarantineArtifact("state-json-invalid", stateRaw, { reason: "state.json failed schema validation" });
      throw new OutcomeError("invalid-research-state", "FATAL: " + STATE_PATH + " failed schema validation (missing cursor/counter). Quarantined.");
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
  const { records: evidenceRecords } = loadObservationsStrict();

  // C2/RI-02: reconcile an interrupted previous run, if any.
  const journalRaw = readTextFileOrNull(JOURNAL_PATH);
  if (journalRaw !== null) {
    reconcileInterruptedRun(journalRaw, state, evidenceRecords);
  } else {
    // Even without an interrupted run, detect explicit counter drift.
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
        if (!Number.isFinite(ts)) continue;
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
  } finally {
    fs.closeSync(outFh);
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
