#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const crypto = require("node:crypto");
// WP-01S-F S2-F: hardened fs helpers (atomic writes, existence-free reads)
// removing the CWE-367 check-then-use patterns flagged by CodeQL.
// WP-01S-F acceptance correction B: crash-consistent exclusive-create
// freeze records, symlink-safe append handle, partial-write-safe writes
// and an inter-process run lock serializing collector invocations.
const {
  atomicWriteFileSync,
  atomicCreateExclusiveSync,
  openAppendOnlySync,
  writeAllSync,
  acquireFileLockSync,
  readTextFileOrNull,
  readBufferOrNull,
} = require("./lib/atomic-fs.js");

const PEPE = "0x6982508145454ce325ddbe47a25d4ec3d2311933";
const PAIR = "0xa43fe16908251ee70ef74718545e4fe6c5ccec9f";
const API_ES = "https://api.blockscout.com/1/api";
const KEY = process.env.BLOCKSCOUT_API_KEY || "";
const HEADERS = { accept: "application/json", "user-agent": "weaver-prospective/1.0" };
const SLEEP_MS = 1500;
const FREEZE_DATE = "2026-10-18T00:00:00Z";

function log(m) { process.stderr.write(m + "\n"); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function lower(s) { return (s || "").toLowerCase(); }
function authUrl(u) {
  if (!KEY) return u;
  return u + (u.includes("?") ? "&" : "?") + "apikey=" + encodeURIComponent(KEY);
}
function sha256(buf) { return crypto.createHash("sha256").update(buf).digest("hex"); }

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

function writeFreezeHashes() {
  const hashPath = "data/prospective/freeze-hashes.txt";
  // WP-01S-F S2-F (CWE-367): no existsSync() probes remain in this
  // function — the exclusive-create write below IS the existence check
  // (atomic O_CREAT|O_EXCL), so an existing freeze record can never be
  // clobbered through a check-then-use window.
  const files = [
    "data/pepe-buyer-list/v2.json",
    "scripts/oneoff/find-pepe-buyers-v5.js",
    "js/intelligence/smart-money/wallet-profiler.js",
    "docs/experiments/gate-0d-prospective-preregistration-2026-10-18.md",
  ];
  const lines = [
    "# Gate 0d freeze — SHA-256 at freeze",
    "# Freeze date: " + FREEZE_DATE,
    "# Recorded: " + new Date().toISOString(),
    "",
  ];
  for (const f of files) {
    const content = readBufferOrNull(f);
    if (content === null) { lines.push("MISSING " + f); continue; }
    lines.push(sha256(content) + "  " + f);
  }
  // WP-01S-F S2-F (CWE-367): no existsSync() probes remain in this
  // function. WP-01S-F acceptance correction B2 (crash consistency): the
  // record is created via link(2) of a fully written, fsynced temp file —
  // an atomic exclusive-create that tolerates EEXIST by leaving the
  // existing record untouched, and that can never expose a torn/partial
  // freeze record (the old O_EXCL writeFileSync could die mid-write and
  // leave a truncated record that every later run would accept as
  // canonical, because the EEXIST tolerance treats any existing file as
  // "already recorded").
  try {
    atomicCreateExclusiveSync(hashPath, lines.join("\n") + "\n");
  } catch (e) {
    if (e && e.code === "EEXIST") { log("freeze hashes already recorded; leaving the existing record untouched"); return; }
    throw e;
  }
  log("freeze hashes recorded");
}

async function collectOnce() {
  writeFreezeHashes();

  const statePath = "data/prospective/state.json";
  const buysPath = "data/prospective/buys.jsonl";

  let state;
  const stateRaw = readTextFileOrNull(statePath);
  if (stateRaw !== null) {
    state = JSON.parse(stateRaw);
  } else {
    log("initializing state (first run)");
    const currentBlock = await getLatestBlock();
    if (!currentBlock) { console.error("FATAL: cannot get latest block"); process.exit(1); }
    state = {
      freeze_block: currentBlock,
      freeze_date: FREEZE_DATE,
      last_scanned_block: currentBlock,
      first_run_at: new Date().toISOString(),
      buys_collected: 0,
    };
    atomicWriteFileSync(statePath, JSON.stringify(state, null, 2));
    log("state initialized at block " + currentBlock);
    log("no buys can exist yet (scanned = current). Run next week to collect.");
    return;
  }

  log("last scanned: " + state.last_scanned_block);
  const latestBlock = await getLatestBlock();
  if (!latestBlock) { console.error("FATAL: cannot get latest block"); process.exit(1); }
  log("current block: " + latestBlock);

  if (latestBlock <= state.last_scanned_block) {
    log("no new blocks; nothing to do");
    return;
  }

  const buyers = JSON.parse(fs.readFileSync("data/pepe-buyer-list/v2.json", "utf8")).buyers;
  log("scanning " + buyers.length + " wallets from " + (state.last_scanned_block + 1) + " to " + latestBlock);

  let newBuys = 0, errors = 0, dupesSkipped = 0;
  // Load known tx hashes so rescans (cursor frozen by a partial failure)
  // cannot append the same transaction twice. Read is existence-free
  // (WP-01S-F S2-F): the append handle below is opened unconditionally —
  // 'a' creates the file when missing, so no check-then-open race exists.
  const seen = new Set();
  const buysRaw = readTextFileOrNull(buysPath);
  if (buysRaw !== null) {
    for (const line of buysRaw.split("\n")) {
      const s = line.trim();
      if (!s) continue;
      try { const j = JSON.parse(s); if (j.txHash) seen.add(j.txHash); } catch (e) { /* skip malformed line */ }
    }
  }
  log("dedupe set loaded: " + seen.size + " known tx hashes");
  // WP-01S-F acceptance correction B4 (symlink safety): the append handle
  // is opened unconditionally ('a' semantics create the file when
  // missing, so no check-then-open race exists) and with O_NOFOLLOW —
  // a symlink planted at the buys path fails with ELOOP instead of
  // silently redirecting research output. Records go through
  // writeAllSync (B1 duplicate/partial protection: fs.writeSync may
  // write fewer bytes than requested; the loop guarantees a complete
  // line per record, so a crash can never leave a half line that the
  // dedupe parser above silently skips).
  const outFh = openAppendOnlySync(buysPath);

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
  fs.closeSync(outFh);

  if (errors === 0) state.last_scanned_block = latestBlock;
  state.last_run_at = new Date().toISOString();
  state.last_run_partial = errors > 0;
  state.last_run_errors = errors;
  state.buys_collected += newBuys;
  // WP-01S-F S2-F (CWE-367): atomic replace instead of write-through —
  // readers (and a concurrent rerun) never observe a torn state file and
  // the write no longer rides on the existsSync() check above.
  atomicWriteFileSync(statePath, JSON.stringify(state, null, 2));

  log("");
  log("new buys: " + newBuys + "  total: " + state.buys_collected + "  errors: " + errors);
  log("duplicates skipped by tx-hash dedupe: " + dupesSkipped);
  if (errors > 0) {
    log("PARTIAL COVERAGE — " + errors + " wallet fetch(es) failed; rows from successful wallets are kept (dedupe makes the next rescan safe) and the cursor is NOT advanced. last_run_partial=true recorded in state.json. This run MUST NOT be treated as a clean success.");
  }
}

async function main() {
  if (!KEY) { console.error("BLOCKSCOUT_API_KEY not set"); process.exit(1); }
  fs.mkdirSync("data/prospective", { recursive: true });
  // WP-01S-F acceptance correction B1 (concurrent collector runs):
  // serialize invocations with an exclusive-create run lock. Without it,
  // two overlapping runs interleave the state read-modify-write cycle
  // (last writer wins: cursor regression or buys_collected drift) and
  // duplicate appends (each run holds its own dedupe set until its state
  // write). Fail closed with an actionable error instead; a lock left by
  // a crashed run is taken over once it is older than the stale window.
  const releaseLock = acquireFileLockSync("data/prospective/collector.lock");
  try {
    await collectOnce();
  } finally {
    releaseLock();
  }
}

main().catch((e) => { console.error(e.stack || e); process.exit(1); });
