#!/usr/bin/env node
"use strict";

/**
 * pull-treatment-trade-history.js
 *
 * Fetches PEPE transfer history for every wallet in
 * data/pepe-buyer-list/v2.json and caches to
 * data/trade-history/{wallet}.json.
 *
 * This is a prerequisite for Gate 0b.2 (descriptives) and 0b.3
 * (event-level analysis), neither of which can run without per-wallet
 * buy timestamps.
 *
 * Read-only. No writes outside data/trade-history/.
 *
 * Env: BLOCKSCOUT_API_KEY
 *
 * WP-01S-F2 B2 (finding F02 — concurrent cache evidence replacement):
 * the complete read-fetch-validate-write transaction for each wallet is
 * now serialized by a per-wallet exclusive-create lock and governed by
 * an evidence-preserving write policy:
 *
 *   - Competing runs can no longer interleave the cached-check and the
 *     cache write for the same wallet: the transaction (read cache →
 *     decide → fetch → validate → write) holds a per-wallet lock, so
 *     the last writer can no longer silently win a lost update.
 *   - Cached records are VALIDATED before reuse (schema + internal
 *     consistency: complete is boolean, rows is an array, rowCount
 *     matches rows.length, the record BINDS THE CORRECT WALLET ADDRESS,
 *     covers the CURRENT block range, and — for complete records — every
 *     row is a valid transaction row). An inconsistent or malformed
 *     cache file is quarantined (original bytes preserved) and
 *     re-fetched instead of being trusted.
 *   - COMPLETE cached evidence is never replaced by an INCOMPLETE
 *     fetch: an incomplete provider response cannot overwrite a
 *     complete history (atomic replacement alone did not prevent this
 *     lost-update/evidence-regression).
 *   - Provider responses are validated before being represented as
 *     complete history: a response containing rows that are not valid
 *     transaction rows, a missing or non-array result on a status-"1"
 *     response, or an ambiguous empty result (e.g. a rate-limit response
 *     carrying an empty array) is classified incomplete, never complete.
 */

const fs = require("node:fs");
const path = require("node:path");
// WP-01S-F S2-F: hardened fs helpers (atomic writes, existence-free reads)
// removing the CWE-367 check-then-use pattern flagged by CodeQL.
// WP-01S-F2 B1/B3/B4: fail-closed run lock, fsynced atomic writes,
// output-directory trust validation.
const {
  atomicWriteFileSync,
  readBufferOrNull,
  acquireFileLockSync,
  validateRealDirectorySync,
  strictUtf8Decode,
} = require("./lib/atomic-fs.js");
// WP-01S-F acceptance correction A (P0 regression): canonical Ethereum
// address validation — the S2-F inline guard (/^[0-9a-f]{40}$/) rejected
// the "0x"-prefixed addresses that data/pepe-buyer-list/v2.json actually
// contains, refusing every real buyer. resolveTradeHistoryPath admits
// the committed address format and derives the cache path in one step;
// address format, cache filenames and upstream request semantics are
// unchanged for every valid entry.
const { resolveTradeHistoryPath } = require("./lib/eth-address.js");

const PEPE = "0x6982508145454ce325ddbe47a25d4ec3d2311933";
const API_ES = "https://api.blockscout.com/1/api";
const KEY = process.env.BLOCKSCOUT_API_KEY || "";
const HEADERS = { accept: "application/json", "user-agent": "weaver-trade-history/1.0" };
const SLEEP_MS = 1500;

// From PEPE listing (2023-04-14) to data cutoff (2026-10-15).
// Wide range on purpose: a wallet that traded PEPE in 2023 has
// legitimate history that should be counted.
const START_BLOCK = 17000000;
const END_BLOCK   = 26200000;

const TRADE_HISTORY_DIR = "data/trade-history";
const QUARANTINE_DIR = TRADE_HISTORY_DIR + "/quarantine";

function log(m) { process.stderr.write(m + "\n"); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function authUrl(u) {
  if (!KEY) return u;
  return u + (u.includes("?") ? "&" : "?") + "apikey=" + encodeURIComponent(KEY);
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
 * WP-01S-F2 independent-acceptance correction (finding R5 — cache
 * integrity): a row may be represented as part of a COMPLETE history
 * only when it is a valid transaction row — the fields the research
 * consumers actually read (hash, timeStamp, blockNumber, from, to,
 * contractAddress, value) must be present and well-formed. This
 * validator is applied to provider responses before they may be cached
 * as complete AND to cached complete records before they are reused.
 *
 * WP-01S final semantic integrity closure (S3 — cache row semantics):
 * the validator is strengthened from presence checks to full
 * structural + semantic validation, calibrated against all 49
 * committed cache records (they satisfy every rule):
 *   - hash: "0x" + exactly 64 hex characters;
 *   - from/to/contractAddress: canonical "0x" + 40 hex addresses;
 *   - blockNumber/timeStamp: non-negative integers (number or
 *     decimal string — no signs, no fractions);
 *   - value: an UNSIGNED token amount (uint256 decimal string —
 *     no sign, no fraction, no exponent);
 * plus, per row, the request semantics (rowFailureReason):
 *   - the row's token is the REQUESTED PEPE contract;
 *   - the row is ASSOCIATED with the fetched wallet (from or to);
 *   - the row's block is INSIDE the scan range 17000000..26200000.
 * A provider page or cached complete record containing an unrelated
 * or malformed row can no longer be classified (or reused) as a
 * complete history.
 */
function nonNegativeIntegerValue(v) {
  if (typeof v === "number") return Number.isSafeInteger(v) && v >= 0;
  return typeof v === "string" && /^\d+$/.test(v) && v.length > 0;
}

function validateTransactionRow(row) {
  // Self-contained by design: the calibration test extracts THIS
  // function (+ nonNegativeIntegerValue) from the production source and
  // runs it against the committed cache records, so it must not depend
  // on module-level constants.
  if (!row || typeof row !== "object" || Array.isArray(row)) return false;
  if (typeof row.hash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(row.hash)) return false;
  if (typeof row.from !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(row.from)) return false;
  if (typeof row.to !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(row.to)) return false;
  if (typeof row.contractAddress !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(row.contractAddress)) return false;
  if (!nonNegativeIntegerValue(row.timeStamp)) return false;
  if (!nonNegativeIntegerValue(row.blockNumber)) return false;
  // Unsigned token amount: a uint256 decimal string (or a non-negative
  // safe integer). Signed values, fractions and exponents are rejected.
  if (typeof row.value === "number") { if (!(Number.isSafeInteger(row.value) && row.value >= 0)) return false; }
  else if (typeof row.value !== "string" || !/^\d+$/.test(row.value)) return false;
  return true;
}

/**
 * S3: structural validity PLUS the request semantics. Returns null
 * when the row may be part of THIS wallet's requested PEPE history
 * over the scan range, or a short reason naming the violation.
 */
function rowFailureReason(row, wallet) {
  if (!validateTransactionRow(row)) return "not-a-valid-transaction-row";
  if (row.contractAddress.toLowerCase() !== PEPE) return "not-the-requested-token";
  const w = String(wallet || "").toLowerCase();
  if (row.from.toLowerCase() !== w && row.to.toLowerCase() !== w) return "unrelated-to-wallet";
  const blockNumber = typeof row.blockNumber === "number" ? row.blockNumber : Number(row.blockNumber);
  if (!(blockNumber >= START_BLOCK && blockNumber <= END_BLOCK)) return "outside-scan-range";
  return null;
}

// WP-01S-F2 independent-acceptance correction (finding R5, aligned with
// the collector's R1 rule): only an EXPLICITLY confirmed empty result
// (empty array AND a no-transfers message) may be treated as complete
// coverage. A rate-limit response carrying an empty array is ambiguous —
// it is classified incomplete and the fetch is retried/reported.
const CONFIRMED_EMPTY_MESSAGES = [
  "no transactions found",
  "no token transfers found",
  "no transfers found",
  "no txs found",
];

// S3: the page classifier receives the queried wallet so every row can
// be validated against the request semantics (token, association, scan
// range) BEFORE the page may be classified as coverage.
function classifyProviderPage(d, page, wallet) {
  if (!d || typeof d !== "object" || Array.isArray(d)) {
    return { verdict: "provider-error", reason: "malformed-response-page-" + page };
  }
  if (d.status === "1") {
    if (!Array.isArray(d.result)) {
      return { verdict: "provider-error", reason: "missing-or-non-array-result-page-" + page };
    }
    for (let i = 0; i < d.result.length; i++) {
      const rowReason = rowFailureReason(d.result[i], wallet);
      if (rowReason !== null) {
        return { verdict: "provider-error", reason: "row-" + i + "-" + rowReason + "-page-" + page };
      }
    }
    return { verdict: "rows", rows: d.result };
  }
  if (Array.isArray(d.result) && d.result.length === 0) {
    const msg = String(d.message || "").toLowerCase();
    if (CONFIRMED_EMPTY_MESSAGES.some((m) => msg.includes(m))) {
      return { verdict: "empty-confirmed" };
    }
  }
  return { verdict: "provider-error", reason: "api-status-" + d.status + "-page-" + page };
}

/**
 * B2: read and validate the cached record for a wallet before reuse.
 * Returns one of:
 *   { state: "absent" }
 *   { state: "complete", record }        — trusted complete evidence
 *   { state: "incomplete", record }      — parseable but not complete
 *   { state: "invalid", record }         — inconsistent record (quarantined)
 * Validation rejects records where `complete` is not a boolean, `rows`
 * is not an array, `rowCount` disagrees with `rows.length`, the record
 * does not bind the wallet address (missing/non-string/mismatched), the
 * record covers a different block range than the current fetch range,
 * or — for complete records — any row is not a valid transaction row.
 */
function loadValidatedCache(outPath, addr) {
  const cachedRaw = readBufferOrNull(outPath);
  if (cachedRaw === null) return { state: "absent" };
  let cachedText;
  try {
    // R2-aligned strict UTF-8: a cache file with invalid byte sequences
    // is corrupt evidence, not reusable text.
    cachedText = strictUtf8Decode(cachedRaw);
  } catch (e) {
    return { state: "invalid", record: null, parseError: true, rawBytes: cachedRaw };
  }
  let record;
  try {
    record = JSON.parse(cachedText);
  } catch (e) {
    return { state: "invalid", record: null, parseError: true, rawBytes: cachedRaw };
  }
  const problems = [];
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    problems.push("record is not an object");
  } else {
    if (typeof record.complete !== "boolean") problems.push("complete is not a boolean");
    if (!Array.isArray(record.rows)) problems.push("rows is not an array");
    else if (record.rowCount !== record.rows.length) problems.push("rowCount (" + record.rowCount + ") disagrees with rows.length (" + record.rows.length + ")");
    // WP-01S-F2 independent-acceptance correction (finding R5 — cache
    // integrity): the cached record MUST bind the correct wallet
    // address. A record with a missing or non-string address was
    // previously accepted; it is now invalid.
    if (typeof record.address !== "string") {
      problems.push("cached record does not bind the wallet address (missing or non-string address)");
    } else if (record.address.toLowerCase() !== addr) {
      problems.push("cached address " + record.address + " does not match wallet " + addr);
    }
    // R5 continued: the cached record must cover the SAME block range
    // the current fetch would use — a complete history over a stale or
    // different range is not complete coverage of this range.
    if (record.startBlock !== START_BLOCK || record.endBlock !== END_BLOCK) {
      problems.push("cached record covers a different block range (" + record.startBlock + ".." + record.endBlock + ") than the current fetch range (" + START_BLOCK + ".." + END_BLOCK + ")");
    }
    // R5 continued + S3: a COMPLETE record may only be reused when every
    // row is a valid transaction row of the REQUESTED token, associated
    // with THIS wallet, INSIDE the scan range. Unrelated or malformed
    // rows invalidate the record (quarantined, never reused).
    if (record.complete === true && Array.isArray(record.rows)) {
      for (let i = 0; i < record.rows.length; i++) {
        const rowReason = rowFailureReason(record.rows[i], addr);
        if (rowReason === "not-a-valid-transaction-row") {
          problems.push("cached row " + i + " is not a valid transaction row");
        } else if (rowReason !== null) {
          problems.push("cached row " + i + " " + rowReason + " (not part of this wallet's requested history)");
        }
      }
    }
  }
  if (problems.length > 0) return { state: "invalid", record: record, problems, rawBytes: cachedRaw };
  return record.complete === true
    ? { state: "complete", record }
    : { state: "incomplete", record, rawBytes: cachedRaw };
}

function quarantineCache(addr, outPath, cachedRaw, problems) {
  fs.mkdirSync(QUARANTINE_DIR, { recursive: true });
  validateRealDirectorySync(QUARANTINE_DIR);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const safeAddr = addr.replace(/[^0-9a-z]/g, "");
  const rawPath = QUARANTINE_DIR + "/cache-" + safeAddr + "-" + stamp + ".quarantined";
  const metaPath = QUARANTINE_DIR + "/cache-" + safeAddr + "-" + stamp + ".meta.json";
  // Byte-for-byte preservation: cachedRaw is the ORIGINAL buffer read
  // from the cache file (R2/R5 correction) — never a re-encoded string.
  atomicWriteFileSync(rawPath, cachedRaw);
  atomicWriteFileSync(metaPath, JSON.stringify({
    kind: "trade-history-cache-invalid",
    quarantinedAt: new Date().toISOString(),
    cachePath: outPath,
    wallet: addr,
    problems: problems || ["cache is not valid JSON"],
  }, null, 2) + "\n");
  log("    QUARANTINE: invalid cache preserved at " + rawPath + " (original file left untouched until replacement)");
  return rawPath;
}

async function fetchAllTransfers(wallet) {
  const rows = [];
  for (let page = 1; page <= 10; page++) {
    const url = API_ES + "?module=account&action=tokentx"
      + "&address=" + wallet
      + "&contractaddress=" + PEPE
      + "&startblock=" + START_BLOCK
      + "&endblock=" + END_BLOCK
      + "&sort=asc&page=" + page + "&offset=1000";
    const d = await fetchJson(url);
    if (!d) return { rows, complete: false, reason: "fetch-failed-page-" + page };
    // R5 + S3: strict page classification — only explicitly confirmed
    // coverage (structurally and semantically valid rows of the
    // requested token, associated with this wallet, inside the scan
    // range; or an empty array with a no-transfers message) may be
    // classified complete.
    const verdict = classifyProviderPage(d, page, wallet);
    if (verdict.verdict === "provider-error") return { rows, complete: false, reason: verdict.reason };
    if (verdict.verdict === "empty-confirmed") return { rows, complete: true, reason: null };
    rows.push(...verdict.rows);
    if (verdict.rows.length < 1000) return { rows, complete: true, reason: null };
    await sleep(SLEEP_MS);
  }
  return { rows, complete: false, reason: "page-cap" };
}

async function main() {
  if (!KEY) { console.error("BLOCKSCOUT_API_KEY not set"); process.exit(1); }

  fs.mkdirSync(TRADE_HISTORY_DIR, { recursive: true });
  // WP-01S-F2 B4/F06: the output directory is a trust boundary — every
  // component must be a real directory (no symlinked components), so a
  // planted symlink cannot redirect research writes.
  validateRealDirectorySync(TRADE_HISTORY_DIR);

  const buyers = JSON.parse(fs.readFileSync("data/pepe-buyer-list/v2.json", "utf8")).buyers;
  log("pulling trade history for " + buyers.length + " wallets");

  let ok = 0, failed = 0, skipped = 0, preserved = 0, contention = 0;

  for (let i = 0; i < buyers.length; i++) {
    // WP-01S-F acceptance correction A (defense in depth for the
    // CWE-367/CWE-434 flags): the output path is derived from the local
    // buyer list — canonical Ethereum validation ("0x" + 40 hex) plus a
    // resolved-path containment check means a corrupted or tampered
    // list entry can never steer a write outside data/trade-history/.
    const resolved = resolveTradeHistoryPath(TRADE_HISTORY_DIR, buyers[i].address);
    if (!resolved.ok) {
      log("[" + (i+1) + "/" + buyers.length + "] refusing malformed address entry (" + resolved.reason + ")");
      failed++;
      continue;
    }
    const addr = resolved.addr;
    const outPath = resolved.outPath;

    // B2/F02: hold the per-wallet transaction lock for the WHOLE
    // read-fetch-validate-write transaction. A competing run for the
    // same wallet fails closed (its work would be a lost update); the
    // lock is never time-expired or auto-broken (B1).
    const txLockPath = path.join(TRADE_HISTORY_DIR, "." + addr + ".lock");
    let releaseTxLock;
    try {
      releaseTxLock = acquireFileLockSync(txLockPath);
    } catch (e) {
      if (e && e.code === "ELOCKED") {
        log("[" + (i+1) + "/" + buyers.length + "] " + addr.slice(0, 10) + "  cache transaction in progress elsewhere — skipping (fail-closed, no lost update)");
        contention++;
        continue;
      }
      throw e;
    }

    try {
      // B2: validate the cached record before reuse. A malformed or
      // inconsistent cache is quarantined (bytes preserved) and
      // re-fetched instead of trusted; a trusted complete cache short-
      // circuits the fetch entirely.
      const cached = loadValidatedCache(outPath, addr);
      if (cached.state === "invalid") {
        quarantineCache(addr, outPath, cached.rawBytes, cached.problems);
      } else if (cached.state === "complete") {
        log("[" + (i+1) + "/" + buyers.length + "] " + addr.slice(0, 10) + "  cached (validated complete, " + cached.record.rows.length + " rows)");
        skipped++;
        continue;
      }

      log("[" + (i+1) + "/" + buyers.length + "] " + addr.slice(0, 10));
      const res = await fetchAllTransfers(addr);
      // R5 + S3 defense in depth: fetchAllTransfers already rejects
      // invalid pages; every row is re-validated (structure + request
      // semantics) before the record may be classified complete.
      const rowsValid = Array.isArray(res.rows) && res.rows.every((r) => rowFailureReason(r, addr) === null);
      const complete = res.complete && rowsValid;

      // B2 evidence-preserving write policy: COMPLETE evidence is never
      // replaced by an INCOMPLETE fetch. (loadValidatedCache already
      // short-circuited trusted complete caches above; the check below
      // guards a cache that was incomplete-but-parseable or just
      // quarantined at read time and re-fetched now.)
      if (cached.state !== "absent" && cached.state !== "invalid" &&
          cached.record && cached.record.complete === true && !complete) {
        log("    preserving COMPLETE cached history over INCOMPLETE refetch (" + res.reason + ")");
        preserved++;
        continue;
      }

      const out = {
        address: addr,
        fetchedAt: new Date().toISOString(),
        startBlock: START_BLOCK,
        endBlock: END_BLOCK,
        complete: complete,
        reason: rowsValid ? res.reason : "row-not-part-of-the-requested-history",
        rowCount: res.rows.length,
        rows: res.rows,
      };
      // WP-01S-F S2-F (CWE-367) + WP-01S-F2 B3: atomic replace with
      // fsynced payload + parent-directory fsync — readers and
      // competing runs never observe a torn cache file, and the write
      // is durable across application crashes.
      atomicWriteFileSync(outPath, JSON.stringify(out));
      log("    " + res.rows.length + " rows" + (complete ? "" : "  INCOMPLETE: " + out.reason));

      if (complete) ok++;
      else failed++;
    } finally {
      releaseTxLock();
    }

    await sleep(SLEEP_MS);
  }

  log("");
  log("=== summary ===");
  log("  complete:   " + ok);
  log("  incomplete: " + failed);
  log("  cached:     " + skipped);
  log("  preserved:  " + preserved + " (complete evidence kept over incomplete refetch)");
  log("  contention: " + contention + " (per-wallet transactions held elsewhere)");
  log("  total:      " + buyers.length);
}

main().catch((e) => { console.error(e.stack || e); process.exit(1); });
