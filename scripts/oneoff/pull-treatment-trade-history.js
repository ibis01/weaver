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
 *     matches rows.length, address matches the wallet). An inconsistent
 *     or malformed cache file is quarantined (original bytes preserved)
 *     and re-fetched instead of being trusted.
 *   - COMPLETE cached evidence is never replaced by an INCOMPLETE
 *     fetch: an incomplete provider response cannot overwrite a
 *     complete history (atomic replacement alone did not prevent this
 *     lost-update/evidence-regression).
 *   - Provider responses are validated before being represented as
 *     complete history: a response containing non-object rows is
 *     classified incomplete, never complete.
 */

const fs = require("node:fs");
const path = require("node:path");
// WP-01S-F S2-F: hardened fs helpers (atomic writes, existence-free reads)
// removing the CWE-367 check-then-use pattern flagged by CodeQL.
// WP-01S-F2 B1/B3/B4: fail-closed run lock, fsynced atomic writes,
// output-directory trust validation.
const {
  atomicWriteFileSync,
  readTextFileOrNull,
  acquireFileLockSync,
  validateRealDirectorySync,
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
 * Validate a provider response before it may be represented as
 * complete history (B2): every row must be a non-null object. Anything
 * else marks the response incomplete — a corrupted/partial provider
 * payload can never be cached as complete.
 */
function validateProviderRows(rows) {
  if (!Array.isArray(rows)) return { ok: false, reason: "rows-not-an-array" };
  for (let i = 0; i < rows.length; i++) {
    if (!rows[i] || typeof rows[i] !== "object" || Array.isArray(rows[i])) {
      return { ok: false, reason: "row-" + i + "-not-an-object" };
    }
  }
  return { ok: true };
}

/**
 * B2: read and validate the cached record for a wallet before reuse.
 * Returns one of:
 *   { state: "absent" }
 *   { state: "complete", record }        — trusted complete evidence
 *   { state: "incomplete", record }      — parseable but not complete
 *   { state: "invalid", record }         — inconsistent record (quarantined)
 * Validation rejects records where `complete` is not a boolean, `rows`
 * is not an array, `rowCount` disagrees with `rows.length`, or the
 * recorded `address` does not match the wallet.
 */
function loadValidatedCache(outPath, addr) {
  const cachedRaw = readTextFileOrNull(outPath);
  if (cachedRaw === null) return { state: "absent" };
  let record;
  try {
    record = JSON.parse(cachedRaw);
  } catch (e) {
    return { state: "invalid", record: null, parseError: true };
  }
  const problems = [];
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    problems.push("record is not an object");
  } else {
    if (typeof record.complete !== "boolean") problems.push("complete is not a boolean");
    if (!Array.isArray(record.rows)) problems.push("rows is not an array");
    else if (record.rowCount !== record.rows.length) problems.push("rowCount (" + record.rowCount + ") disagrees with rows.length (" + record.rows.length + ")");
    if (record.address !== undefined && typeof record.address === "string" && record.address !== addr) {
      problems.push("cached address " + record.address + " does not match wallet " + addr);
    }
  }
  if (problems.length > 0) return { state: "invalid", record: record, problems };
  return record.complete === true
    ? { state: "complete", record }
    : { state: "incomplete", record };
}

function quarantineCache(addr, outPath, cachedRaw, problems) {
  fs.mkdirSync(QUARANTINE_DIR, { recursive: true });
  validateRealDirectorySync(QUARANTINE_DIR);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const safeAddr = addr.replace(/[^0-9a-z]/g, "");
  const rawPath = QUARANTINE_DIR + "/cache-" + safeAddr + "-" + stamp + ".quarantined";
  const metaPath = QUARANTINE_DIR + "/cache-" + safeAddr + "-" + stamp + ".meta.json";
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
    if (d.status !== "1") {
      const msg = String(d.message || "").toLowerCase();
      if (msg.includes("no") && msg.includes("transaction")) return { rows, complete: true, reason: null };
      return { rows, complete: false, reason: "api-status-" + d.status };
    }
    const pageRows = d.result || [];
    rows.push(...pageRows);
    if (pageRows.length < 1000) return { rows, complete: true, reason: null };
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
      const cachedRaw = readTextFileOrNull(outPath);
      const cached = loadValidatedCache(outPath, addr);
      if (cached.state === "invalid") {
        quarantineCache(addr, outPath, cachedRaw, cached.problems);
      } else if (cached.state === "complete") {
        log("[" + (i+1) + "/" + buyers.length + "] " + addr.slice(0, 10) + "  cached (validated complete, " + cached.record.rows.length + " rows)");
        skipped++;
        continue;
      }

      log("[" + (i+1) + "/" + buyers.length + "] " + addr.slice(0, 10));
      const res = await fetchAllTransfers(addr);
      const rowVerdict = validateProviderRows(res.rows);
      const complete = res.complete && rowVerdict.ok;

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
        reason: rowVerdict.ok ? res.reason : rowVerdict.reason,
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
