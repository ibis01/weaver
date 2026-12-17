'use strict';

/**
 * WP-01S-F2 INDEPENDENT ACCEPTANCE CORRECTION — regression tests for the
 * six material findings independently reproduced against the published
 * implementation (head 922e9a4).
 *
 * Each finding was REPRODUCED against the real production entry points
 * before its fix was implemented; every test here drives the REAL script
 * in a child process against a fixture repository with mocked provider
 * responses (the established harness conventions of
 * wp01sf2-collectors.test.js) — source-text pins are secondary, and
 * committed research datasets are only READ (copied into fixtures or
 * calibrated against), never modified.
 *
 * Findings and the observable contract each test pins:
 *
 *   R1 provider coverage integrity — a rate-limit response carrying an
 *      EMPTY result array, a status-"1" response with a missing/non-array
 *      result, or a page with non-object rows is NEVER confirmed
 *      coverage: the wallet fetch fails (exit 4) and the cursor does not
 *      advance. Only an EXPLICITLY confirmed empty result (empty array
 *      AND a no-transfers message) is coverage.
 *   R2 JSONL integrity — a legitimate ZERO-BYTE evidence file is
 *      accepted; evidence bytes are decoded with STRICT UTF-8 (invalid
 *      sequences fail closed instead of silently becoming U+FFFD); the
 *      quarantine copy preserves the ORIGINAL bytes byte-for-byte.
 *   R3 persistence integrity — appended evidence is fsynced BEFORE the
 *      cursor advance; the journal's scan range must be consistent with
 *      its own pre-run snapshot; state relationships (counter >= 0,
 *      cursor >= freeze_block) are validated; the reconciled state is
 *      persisted BEFORE the journal is removed (real SIGKILL
 *      interrupted-process regression test).
 *   R4 freeze integrity — first-run initialization is PROHIBITED whenever
 *      ANY historical research evidence exists (buys.jsonl at any size,
 *      journal.json, outcomes.jsonl, quarantine or archive entries), not
 *      only when state.json is missing. Historical freeze records are
 *      never regenerated; RI-05 stays an explicit research blocker.
 *   R5 cache integrity — a cached COMPLETE record must bind the correct
 *      wallet address, cover the CURRENT block range, and contain only
 *      valid transaction rows; provider responses with missing/ambiguous
 *      results are never cached as complete. The 49 committed cache
 *      records must still satisfy the validator (calibration).
 *   R6 CI enforcement — the corrected docs-status-check runner content
 *      (fixed branch filters, npm ci of locked dependencies, mandatory
 *      structural validation) is receipted intact in the register; the
 *      check-status-docs.sh STATUS_CHECK_STRICT contract fails CI when
 *      the validator cannot execute or the ledger is invalid.
 */

const { expect } = require('chai');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync, spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const COLLECTOR = path.join(ROOT, 'scripts', 'oneoff', 'prospective-collect.js');
const TRADE_HISTORY = path.join(ROOT, 'scripts', 'oneoff', 'pull-treatment-trade-history.js');
const REGISTER = path.join(ROOT, 'docs', 'security', 'wp01s-f-security-register.md');

const PEPE = '0x6982508145454ce325ddbe47a25d4ec3d2311933';
const PAIR = '0xa43fe16908251ee70ef74718545e4fe6c5ccec9f';

const WALLET_A = '0x' + 'a'.repeat(40);
const WALLET_B = '0x' + 'b'.repeat(40);

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function buyRow(txHash, wallet, blockNumber, ts) {
  return {
    to: wallet,
    from: PAIR,
    contractAddress: PEPE,
    timeStamp: String(Math.floor(ts / 1000)),
    hash: txHash,
    blockNumber: String(blockNumber),
    value: '1000000000',
  };
}

function observation(wallet, txHash, blockNumber, ts) {
  return JSON.stringify({
    wallet, txHash, blockNumber,
    timestamp: ts,
    timestampIso: new Date(ts).toISOString(),
    pepAmount: '1000000000',
    collectedAt: '2026-11-01T00:00:00.000Z',
  });
}

const FREEZE_REQUIRED = [
  'data/pepe-buyer-list/v2.json',
  'scripts/oneoff/find-pepe-buyers-v5.js',
  'js/intelligence/smart-money/wallet-profiler.js',
  'docs/experiments/gate-0d-prospective-preregistration-2026-10-18.md',
];

const MOCK_FETCH_STUB = [
  "'use strict';",
  'const fs = require("node:fs");',
  'const scenario = JSON.parse(fs.readFileSync(process.env.MOCK_SCENARIO, "utf8"));',
  'const sleep = (ms) => new Promise((r) => setTimeout(r, ms));',
  'function respond(body, status) {',
  '  const s = status || 200;',
  '  return { ok: s >= 200 && s < 300, status: s, json: async () => body };',
  '}',
  'global.fetch = async (url) => {',
  '  const u = new URL(String(url));',
  '  const mod = u.searchParams.get("module");',
  '  const action = u.searchParams.get("action");',
  '  if (mod === "block") {',
  '    if (scenario.blockDelayMs) await sleep(scenario.blockDelayMs);',
  '    if (scenario.blockBody) return respond(scenario.blockBody);',
  '    return respond({ status: "1", result: { blockNumber: String(scenario.latestBlock) } });',
  '  }',
  '  if (mod === "account" && action === "tokentx") {',
  '    const addr = String(u.searchParams.get("address")).toLowerCase();',
  '    const w = (scenario.wallets || {})[addr];',
  '    if (!w) return respond({ status: "1", result: [] });',
  '    if (w.httpStatus) return respond(null, w.httpStatus);',
  '    if (w.omitResult) return respond({ status: "1", message: w.message || "" });',
  '    if (w.rawBody) return respond(w.rawBody);',
  '    if (w.status) return respond({ status: w.status, message: w.message || "", result: w.rows || [] });',
  '    return respond({ status: "1", result: w.rows || [] });',
  '  }',
  '  return respond({ status: "0", message: "unknown module" });',
  '};',
].join('\n');

function makeFixture({ buyers, state, freezeRecord, journal, buysBytes, outcomes, quarantine } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'f2-correction-'));
  const fixtureBuyers = buyers || [{ address: WALLET_A }, { address: WALLET_B }];
  fs.mkdirSync(path.join(dir, 'data', 'pepe-buyer-list'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'data', 'pepe-buyer-list', 'v2.json'),
    JSON.stringify({ generatedAt: '2026-10-18T00:00:00Z', buyers: fixtureBuyers }, null, 2));
  for (const rel of ['scripts/oneoff/find-pepe-buyers-v5.js',
                     'js/intelligence/smart-money/wallet-profiler.js',
                     'docs/experiments/gate-0d-prospective-preregistration-2026-10-18.md']) {
    const dst = path.join(dir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(ROOT, rel), dst);
  }
  const pdir = path.join(dir, 'data', 'prospective');
  fs.mkdirSync(pdir, { recursive: true });
  if (state !== undefined) {
    fs.writeFileSync(path.join(pdir, 'state.json'), JSON.stringify(state, null, 2));
  }
  if (freezeRecord !== undefined && freezeRecord !== null) {
    fs.writeFileSync(path.join(pdir, 'freeze-hashes.txt'), freezeRecord);
  }
  if (journal !== undefined) {
    fs.writeFileSync(path.join(pdir, 'journal.json'), JSON.stringify(journal, null, 2) + '\n');
  }
  if (buysBytes !== undefined) {
    fs.writeFileSync(path.join(pdir, 'buys.jsonl'), buysBytes);
  }
  if (outcomes !== undefined) {
    fs.writeFileSync(path.join(pdir, 'outcomes.jsonl'), outcomes);
  }
  if (quarantine !== undefined) {
    fs.mkdirSync(path.join(pdir, 'quarantine'), { recursive: true });
    fs.writeFileSync(path.join(pdir, 'quarantine', 'seeded.quarantined'), quarantine);
  }
  fs.writeFileSync(path.join(dir, 'mock-fetch.js'), MOCK_FETCH_STUB);
  return dir;
}

function buildFreezeRecord(dir) {
  const lines = ['# Gate 0d freeze', '# Freeze date: 2026-10-18T00:00:00Z', ''];
  for (const rel of FREEZE_REQUIRED) {
    lines.push(sha256Hex(fs.readFileSync(path.join(dir, rel))) + '  ' + rel);
  }
  return lines.join('\n') + '\n';
}

function writeScenario(dir, scenario) {
  fs.writeFileSync(path.join(dir, 'mock-scenario.json'), JSON.stringify(scenario));
}

function runScript(dir, scriptPath, extraEnv, nodeOptions) {
  const bootstrap =
    'require(' + JSON.stringify(path.join(dir, 'mock-fetch.js')) + ');' +
    'require(' + JSON.stringify(scriptPath) + ');';
  return spawnSync(process.execPath, ['-e', bootstrap], {
    cwd: dir, encoding: 'utf8',
    env: Object.assign({}, process.env, {
      BLOCKSCOUT_API_KEY: 'test-key',
      MOCK_SCENARIO: path.join(dir, 'mock-scenario.json'),
    }, extraEnv || {}, nodeOptions ? { NODE_OPTIONS: nodeOptions } : {}),
  });
}

function runCollector(dir, extraEnv, nodeOptions) {
  return runScript(dir, COLLECTOR, extraEnv, nodeOptions);
}

function runTradeHistory(dir, extraEnv) {
  return runScript(dir, TRADE_HISTORY, extraEnv);
}

function readFixture(dir, rel) {
  try { return fs.readFileSync(path.join(dir, rel), 'utf8'); } catch (e) { return null; }
}

function readFixtureBytes(dir, rel) {
  try { return fs.readFileSync(path.join(dir, rel)); } catch (e) { return null; }
}

function readFixtureJson(dir, rel) {
  const raw = readFixture(dir, rel);
  if (raw === null) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

function quarantineEntries(dir, kind) {
  const q = path.join(dir, 'data', 'prospective', 'quarantine');
  try {
    return fs.readdirSync(q).filter((f) => f.startsWith(kind) && f.endsWith('.quarantined'));
  } catch (e) { return []; }
}

function quarantineCacheEntries(dir, kind) {
  const q = path.join(dir, 'data', 'trade-history', 'quarantine');
  try {
    return fs.readdirSync(q).filter((f) => f.startsWith(kind) && f.endsWith('.quarantined'));
  } catch (e) { return []; }
}

const STATE_OK = () => ({
  freeze_block: 100, freeze_date: '2026-10-18T00:00:00Z',
  last_scanned_block: 100, first_run_at: '2026-10-18T01:00:00Z',
  buys_collected: 0, last_run_at: '2026-11-01T00:00:00Z',
  last_run_partial: false, last_run_errors: 0,
});

function fixtureWithValidFreeze(opts = {}) {
  const d = makeFixture(Object.assign({ freezeRecord: null }, opts));
  fs.writeFileSync(path.join(d, 'data', 'prospective', 'freeze-hashes.txt'), buildFreezeRecord(d));
  return d;
}

// ────────────────────────────────────────────────────────────────────
// R1 — provider coverage integrity
// ────────────────────────────────────────────────────────────────────

describe('F2 acceptance correction R1 — provider coverage integrity (prospective-collect.js)', function () {
  this.timeout(60000);
  let dir;
  beforeEach(function () { dir = fixtureWithValidFreeze({ state: STATE_OK() }); });
  afterEach(function () { fs.rmSync(dir, { recursive: true, force: true }); });

  it('rate-limit response with an EMPTY result array is NOT confirmed coverage: exit 4, cursor NOT advanced', function () {
    writeScenario(dir, {
      latestBlock: 200,
      wallets: {
        [WALLET_A]: { status: '0', message: 'Max rate limit reached. Please visit the docs.', rows: [] },
        [WALLET_B]: { rows: [] },
      },
    });
    const r = runCollector(dir);
    expect(r.status).to.equal(4, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('OUTCOME: partial-provider-failure exit=4');
    const state = readFixtureJson(dir, 'data/prospective/state.json');
    expect(state.last_scanned_block).to.equal(100);
    expect(state.last_run_partial).to.equal(true);
    expect(state.last_run_errors).to.equal(1);
    expect(state.last_run_outcome).to.equal('partial-provider-failure');
  });

  it('status-"1" response with a MISSING result array is NOT confirmed coverage: exit 4, cursor NOT advanced', function () {
    writeScenario(dir, {
      latestBlock: 200,
      wallets: { [WALLET_A]: { omitResult: true }, [WALLET_B]: { rows: [] } },
    });
    const r = runCollector(dir);
    expect(r.status).to.equal(4, 'stderr: ' + r.stderr);
    const state = readFixtureJson(dir, 'data/prospective/state.json');
    expect(state.last_scanned_block).to.equal(100);
  });

  it('status-"1" response with a NON-ARRAY result is NOT confirmed coverage: exit 4', function () {
    writeScenario(dir, {
      latestBlock: 200,
      wallets: { [WALLET_A]: { rawBody: { status: '1', result: 'unexpected-scalar' } }, [WALLET_B]: { rows: [] } },
    });
    const r = runCollector(dir);
    expect(r.status).to.equal(4, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('missing-or-non-array-result-page-1');
  });

  it('a page containing non-object rows is NOT confirmed coverage: exit 4', function () {
    writeScenario(dir, {
      latestBlock: 200,
      wallets: { [WALLET_A]: { rows: [null] }, [WALLET_B]: { rows: [] } },
    });
    const r = runCollector(dir);
    expect(r.status).to.equal(4, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('row-0-not-an-object-page-1');
  });

  it('an ambiguous empty result (status "0", empty array, unrecognized message) is NOT coverage: exit 4', function () {
    writeScenario(dir, {
      latestBlock: 200,
      wallets: {
        [WALLET_A]: { status: '0', message: '', rows: [] },
        [WALLET_B]: { rows: [] },
      },
    });
    const r = runCollector(dir);
    expect(r.status).to.equal(4, 'stderr: ' + r.stderr);
  });

  it('an EXPLICITLY confirmed empty result ("No transactions found") is still complete coverage: exit 0, cursor advances', function () {
    writeScenario(dir, {
      latestBlock: 200,
      wallets: {
        [WALLET_A]: { status: '0', message: 'No transactions found', rows: [] },
        [WALLET_B]: { status: '0', message: 'No token transfers found', rows: [] },
      },
    });
    const r = runCollector(dir);
    expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('OUTCOME: complete-success exit=0');
    const state = readFixtureJson(dir, 'data/prospective/state.json');
    expect(state.last_scanned_block).to.equal(200);
    expect(state.last_run_partial).to.equal(false);
  });

  it('a valid confirmed-empty wallet alongside a failing wallet: exit 4, valid partial observations kept, cursor stays', function () {
    writeScenario(dir, {
      latestBlock: 200,
      wallets: {
        [WALLET_A]: { rows: [buyRow('0x' + '9'.repeat(64), WALLET_A, 150, 1699999100000)] },
        [WALLET_B]: { status: '0', message: 'Max calls reached', rows: [] },
      },
    });
    const r = runCollector(dir);
    expect(r.status).to.equal(4, 'stderr: ' + r.stderr);
    const state = readFixtureJson(dir, 'data/prospective/state.json');
    expect(state.last_scanned_block).to.equal(100);
    expect(state.buys_collected).to.equal(1);
    const buys = readFixture(dir, 'data/prospective/buys.jsonl');
    expect(buys).to.include('0x' + '9'.repeat(64));
  });

  it('a malformed/ambiguous block response is a provider failure, not a usable block number: exit 4', function () {
    writeScenario(dir, { blockBody: { status: '1', result: null }, wallets: {} });
    const r = runCollector(dir);
    expect(r.status).to.equal(4, 'stderr: ' + r.stderr);
    const state = readFixtureJson(dir, 'data/prospective/state.json');
    expect(state.last_scanned_block).to.equal(100);
  });
});

// ────────────────────────────────────────────────────────────────────
// R2 — JSONL integrity
// ────────────────────────────────────────────────────────────────────

describe('F2 acceptance correction R2 — JSONL integrity (prospective-collect.js)', function () {
  this.timeout(60000);
  let dir;
  beforeEach(function () { dir = fixtureWithValidFreeze({ state: STATE_OK() }); });
  afterEach(function () { fs.rmSync(dir, { recursive: true, force: true }); });

  it('a legitimate ZERO-BYTE evidence file is accepted (exit 0, no quarantine)', function () {
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'buys.jsonl'), '');
    writeScenario(dir, { latestBlock: 100, wallets: {} }); // no new blocks
    const r = runCollector(dir);
    expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('OUTCOME: no-new-blocks exit=0');
    expect(quarantineEntries(dir, 'buys-jsonl-malformed').length).to.equal(0);
    const state = readFixtureJson(dir, 'data/prospective/state.json');
    expect(state.buys_collected).to.equal(0);
  });

  it('zero-byte evidence is accepted on a collection run as well (0 new observations is a complete success)', function () {
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'buys.jsonl'), '');
    writeScenario(dir, {
      latestBlock: 200,
      wallets: {
        [WALLET_A]: { status: '0', message: 'No transactions found', rows: [] },
        [WALLET_B]: { status: '0', message: 'No transactions found', rows: [] },
      },
    });
    const r = runCollector(dir);
    expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('OUTCOME: complete-success exit=0');
    expect(readFixtureBytes(dir, 'data/prospective/buys.jsonl').length).to.equal(0);
  });

  it('invalid UTF-8 bytes fail closed (exit 5) and the quarantine copy preserves the ORIGINAL bytes byte-for-byte', function () {
    const original = Buffer.concat([
      Buffer.from(observation(WALLET_A, '0x' + '1'.repeat(64), 105, 1699999000000) + '\n', 'utf8'),
      Buffer.from('{"key": \xff}\n', 'latin1'),
    ]);
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'buys.jsonl'), original);
    writeScenario(dir, { latestBlock: 100, wallets: {} });
    const r = runCollector(dir);
    expect(r.status).to.equal(5, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('invalid UTF-8');
    const q = quarantineEntries(dir, 'buys-jsonl-malformed');
    expect(q.length).to.equal(1);
    expect(fs.readFileSync(path.join(dir, 'data', 'prospective', 'quarantine', q[0])).equals(original)).to.equal(true);
    // Original evidence untouched.
    expect(readFixtureBytes(dir, 'data/prospective/buys.jsonl').equals(original)).to.equal(true);
  });

  it('an invalid-UTF-8 line that WOULD parse after silent decoding is still rejected (no U+FFFD laundering)', function () {
    const original = Buffer.concat([
      Buffer.from(observation(WALLET_A, '0x' + '1'.repeat(64), 105, 1699999000000) + '\n', 'utf8'),
      Buffer.from('{"wallet":"' + WALLET_A + '","txHash":"0x' + 'f'.repeat(64) + '","corrupt":"\xff\xfe"}\n', 'latin1'),
    ]);
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'buys.jsonl'), original);
    writeScenario(dir, { latestBlock: 100, wallets: {} });
    const r = runCollector(dir);
    expect(r.status).to.equal(5, 'stderr: ' + r.stderr);
    const q = quarantineEntries(dir, 'buys-jsonl-malformed');
    expect(q.length).to.equal(1);
    expect(fs.readFileSync(path.join(dir, 'data', 'prospective', 'quarantine', q[0])).equals(original)).to.equal(true);
  });

  it('malformed JSON (valid UTF-8) still fails closed with a byte-exact quarantine copy', function () {
    const original = Buffer.from(
      observation(WALLET_A, '0x' + '1'.repeat(64), 105, 1699999000000) + '\n' +
      '{"torn": true\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'buys.jsonl'), original);
    writeScenario(dir, { latestBlock: 100, wallets: {} });
    const r = runCollector(dir);
    expect(r.status).to.equal(5, 'stderr: ' + r.stderr);
    const q = quarantineEntries(dir, 'buys-jsonl-malformed');
    expect(q.length).to.equal(1);
    expect(fs.readFileSync(path.join(dir, 'data', 'prospective', 'quarantine', q[0])).equals(original)).to.equal(true);
  });
});

// ────────────────────────────────────────────────────────────────────
// R3 — persistence integrity
// ────────────────────────────────────────────────────────────────────

const R3_FSYNC_SHIM = [
  "'use strict';",
  'const fs = require("node:fs");',
  'let obsFd = null, obsWriteSeq = 0, fsyncOnObsFd = 0, checked = false;',
  'const origWrite = fs.writeSync, origFsync = fs.fsyncSync;',
  'fs.writeSync = function (fd, data) {',
  '  let s = null;',
  '  try { s = typeof data === "string" ? data : (Buffer.isBuffer(data) ? data.toString("utf8", 0, Math.min(data.length, 256)) : null); } catch (e) {}',
  '  if (s && s.includes(String.fromCharCode(34) + "txHash" + String.fromCharCode(34))) { obsFd = fd; obsWriteSeq++; }',
  '  if (s && s.includes(String.fromCharCode(34) + "last_scanned_block" + String.fromCharCode(34)) && obsWriteSeq > 0 && !checked) {',
  '    checked = true;',
  '    fs.writeFileSync(process.env.R3A_MARKER, JSON.stringify({ obsWriteSeq, fsyncOnObsFdBeforeStateWrite: fsyncOnObsFd, violated: fsyncOnObsFd === 0 }));',
  '  }',
  '  return origWrite.call(fs, fd, data, ...[].slice.call(arguments, 2));',
  '};',
  'fs.fsyncSync = function (fd) { if (fd === obsFd) fsyncOnObsFd++; return origFsync.call(fs, fd); };',
].join('\n');

describe('F2 acceptance correction R3 — persistence integrity (prospective-collect.js)', function () {
  this.timeout(90000);
  let dir;
  beforeEach(function () { dir = fixtureWithValidFreeze({ state: STATE_OK() }); });
  afterEach(function () { fs.rmSync(dir, { recursive: true, force: true }); });

  it('appended evidence is fsynced BEFORE the cursor-advance state write (ordering observed on the real process)', function () {
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'buys.jsonl'),
      observation(WALLET_A, '0x' + '1'.repeat(64), 105, 1699999000000) + '\n');
    writeScenario(dir, {
      latestBlock: 200,
      wallets: {
        [WALLET_A]: { rows: [buyRow('0x' + '2'.repeat(64), WALLET_A, 120, 1699999500000)] },
        [WALLET_B]: { rows: [] },
      },
    });
    const shim = path.join(dir, 'r3-fsync-shim.js');
    fs.writeFileSync(shim, R3_FSYNC_SHIM);
    const marker = path.join(dir, 'r3-fsync-marker.json');
    const r = runCollector(dir, { R3A_MARKER: marker }, '--require ' + JSON.stringify(shim));
    expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
    expect(fs.existsSync(marker), 'fsync-order marker must exist').to.equal(true);
    const m = JSON.parse(fs.readFileSync(marker, 'utf8'));
    expect(m.obsWriteSeq).to.be.at.least(1);
    expect(m.violated, 'state write must not precede the evidence fsync').to.equal(false);
    expect(m.fsyncOnObsFdBeforeStateWrite).to.be.at.least(1);
    const state = readFixtureJson(dir, 'data/prospective/state.json');
    expect(state.last_scanned_block).to.equal(200);
    expect(state.buys_collected).to.equal(2);
  });

  it('REAL interrupted-process regression: the reconciled state survives a SIGKILL in the post-unlink window (reconciliation is durable)', function () {
    // Seed: a legitimate interrupted run — evidence AHEAD of the
    // committed counter (2 records appended, the state write lost; S2
    // classifies evidence at or ahead of the pre-run counter as SAFE
    // interrupted-run recovery, while evidence BEHIND the counter is
    // historical evidence loss and is rejected). The on-disk state still
    // carries the pre-run committed counter (1), matching the journal's
    // own stateBefore snapshot. The provider delays the block call 4s so
    // the child sits right after reconciliation.
    const state = STATE_OK();
    state.buys_collected = 1;
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'state.json'), JSON.stringify(state, null, 2));
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'buys.jsonl'),
      observation(WALLET_A, '0x' + '1'.repeat(64), 105, 1699999000000) + '\n' +
      observation(WALLET_B, '0x' + '7'.repeat(64), 130, 1699999700000) + '\n');
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'journal.json'), JSON.stringify({
      schema: 'weaver-collect-journal/v1', runId: 'crashed.abc', openedAt: '2026-11-01T01:00:00Z',
      fromBlock: 101, toBlock: 200,
      stateBefore: { last_scanned_block: 100, buys_collected: 1 }, status: 'open',
    }, null, 2) + '\n');
    writeScenario(dir, { latestBlock: 200, blockDelayMs: 4000, wallets: {} });

    const bootstrap =
      'require(' + JSON.stringify(path.join(dir, 'mock-fetch.js')) + ');' +
      'require(' + JSON.stringify(COLLECTOR) + ');';
    const child = spawn(process.execPath, ['-e', bootstrap], {
      cwd: dir, stdio: ['ignore', 'pipe', 'pipe'],
      env: Object.assign({}, process.env, {
        BLOCKSCOUT_API_KEY: 'test-key', MOCK_SCENARIO: path.join(dir, 'mock-scenario.json'),
      }),
    });
    const journalPath = path.join(dir, 'data', 'prospective', 'journal.json');
    const t0 = Date.now();
    let journalSeen = fs.existsSync(journalPath);
    let killed = false;
    while (Date.now() - t0 < 8000) {
      const exists = fs.existsSync(journalPath);
      if (journalSeen && !exists) { child.kill('SIGKILL'); killed = true; break; }
      journalSeen = journalSeen || exists;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
    expect(killed, 'journal must be observed disappearing (reconciliation reached) within 8s').to.equal(true);
    // The reconciled state must ALREADY be durable: counter recomputed
    // from evidence (upward: 2 evidence records vs committed 1),
    // reconciliation record persisted.
    const persisted = readFixtureJson(dir, 'data/prospective/state.json');
    expect(persisted.buys_collected, 'recomputed counter must be persisted before the journal is removed').to.equal(2);
    expect(persisted.last_run_reconciliation, 'reconciliation record must be persisted before the journal is removed').to.be.an('object');
    expect(persisted.last_run_reconciliation.counterBefore).to.equal(1);
    expect(persisted.last_run_reconciliation.counterAfter).to.equal(2);
    // B1 invariant: the SIGKILLed owner's run lock SURVIVES (fail-closed,
    // never auto-broken). The next run fails closed with the documented
    // operator-assisted recovery, which this test then performs.
    const r0 = runCollector(dir);
    expect(r0.status).to.equal(3, 'stderr: ' + r0.stderr);
    expect(r0.stderr).to.include('OUTCOME: lock-contention exit=3');
    expect(fs.existsSync(path.join(dir, 'data', 'prospective', 'collector.lock'))).to.equal(true);
    // Operator-assisted recovery (as documented in the ELOCKED
    // diagnostic): the owning process is verified gone (we killed it),
    // then the lockfile is removed by hand; the rerun then proceeds
    // cleanly — the reconciliation kept the cursor at 100 (coverage NOT
    // confirmed), so this run rescans 101..200 and completes successfully.
    fs.rmSync(path.join(dir, 'data', 'prospective', 'collector.lock'));
    writeScenario(dir, { latestBlock: 200, wallets: {} });
    const r2 = runCollector(dir);
    expect(r2.status).to.equal(0, 'stderr: ' + r2.stderr);
    expect(r2.stderr).to.include('OUTCOME: complete-success exit=0');
    const state2 = readFixtureJson(dir, 'data/prospective/state.json');
    expect(state2.last_scanned_block).to.equal(200);
    expect(state2.buys_collected).to.equal(2);
  });

  it('a journal range inconsistent with its pre-run snapshot is invalid research state: exit 2, journal quarantined', function () {
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'buys.jsonl'),
      observation(WALLET_A, '0x' + '1'.repeat(64), 105, 1699999000000) + '\n');
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'journal.json'), JSON.stringify({
      schema: 'weaver-collect-journal/v1', runId: 'badrange.abc', openedAt: '2026-11-01T01:00:00Z',
      fromBlock: 500, toBlock: 200,
      stateBefore: { last_scanned_block: 100, buys_collected: 0 }, status: 'open',
    }, null, 2) + '\n');
    writeScenario(dir, { latestBlock: 200, wallets: {} });
    const r = runCollector(dir);
    expect(r.status).to.equal(2, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('range is inconsistent');
    expect(quarantineEntries(dir, 'journal-invalid-range').length).to.equal(1);
    // The invalid journal was NOT silently consumed: state untouched.
    const state = readFixtureJson(dir, 'data/prospective/state.json');
    expect(state.last_scanned_block).to.equal(100);
  });

  it('a journal range that is not ordered (fromBlock > toBlock) is invalid research state: exit 2', function () {
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'buys.jsonl'),
      observation(WALLET_A, '0x' + '1'.repeat(64), 105, 1699999000000) + '\n');
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'journal.json'), JSON.stringify({
      schema: 'weaver-collect-journal/v1', runId: 'unordered.abc', openedAt: '2026-11-01T01:00:00Z',
      fromBlock: 101, toBlock: 90,
      stateBefore: { last_scanned_block: 100, buys_collected: 0 }, status: 'open',
    }, null, 2) + '\n');
    writeScenario(dir, { latestBlock: 200, wallets: {} });
    const r = runCollector(dir);
    expect(r.status).to.equal(2, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('not ordered');
    expect(quarantineEntries(dir, 'journal-invalid-range').length).to.equal(1);
  });

  it('a negative buys_collected counter is invalid research state: exit 2, state quarantined', function () {
    const state = STATE_OK();
    state.buys_collected = -5;
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'state.json'), JSON.stringify(state, null, 2));
    writeScenario(dir, { latestBlock: 100, wallets: {} });
    const r = runCollector(dir);
    expect(r.status).to.equal(2, 'stderr: ' + r.stderr);
    expect(quarantineEntries(dir, 'state-json-invalid').length).to.equal(1);
  });

  it('a cursor BEHIND the freeze block is invalid research state: exit 2, state quarantined', function () {
    const state = STATE_OK();
    state.last_scanned_block = 50; // freeze_block: 100
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'state.json'), JSON.stringify(state, null, 2));
    writeScenario(dir, { latestBlock: 100, wallets: {} });
    const r = runCollector(dir);
    expect(r.status).to.equal(2, 'stderr: ' + r.stderr);
    expect(quarantineEntries(dir, 'state-json-invalid').length).to.equal(1);
  });
});

// ────────────────────────────────────────────────────────────────────
// R4 — freeze integrity
// ────────────────────────────────────────────────────────────────────

describe('F2 acceptance correction R4 — freeze integrity (prospective-collect.js)', function () {
  this.timeout(60000);
  let dir;
  beforeEach(function () {
    dir = makeFixture({ freezeRecord: null }); // no state, no freeze
  });
  afterEach(function () { fs.rmSync(dir, { recursive: true, force: true }); });

  function expectBlockedByHistory(r, kind) {
    expect(r.status).to.equal(2, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('historical research evidence exists');
    expect(r.stderr).to.include('OUTCOME: invalid-research-state exit=2');
    expect(quarantineEntries(dir, 'first-run-blocked-by-historical-evidence').length).to.equal(1);
    // Nothing was fabricated: no freeze record, no state.
    expect(fs.existsSync(path.join(dir, 'data', 'prospective', 'freeze-hashes.txt'))).to.equal(false);
    expect(fs.existsSync(path.join(dir, 'data', 'prospective', 'state.json'))).to.equal(false);
    if (kind) expect(r.stderr).to.include(kind);
  }

  it('non-zero-byte buys.jsonl present without state: first-run initialization is PROHIBITED (exit 2)', function () {
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'buys.jsonl'),
      observation(WALLET_A, '0x' + '1'.repeat(64), 105, 1699999000000) + '\n');
    writeScenario(dir, { latestBlock: 150, wallets: {} });
    expectBlockedByHistory(runCollector(dir), 'buys.jsonl');
  });

  it('ZERO-BYTE buys.jsonl present without state is still historical evidence (exit 2)', function () {
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'buys.jsonl'), '');
    writeScenario(dir, { latestBlock: 150, wallets: {} });
    expectBlockedByHistory(runCollector(dir), 'buys.jsonl');
  });

  it('journal.json present without state: blocked (exit 2)', function () {
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'journal.json'), JSON.stringify({
      schema: 'weaver-collect-journal/v1', runId: 'orphan.abc', openedAt: '2026-11-01T01:00:00Z',
      fromBlock: 101, toBlock: 200,
      stateBefore: { last_scanned_block: 100, buys_collected: 0 }, status: 'open',
    }, null, 2) + '\n');
    writeScenario(dir, { latestBlock: 150, wallets: {} });
    expectBlockedByHistory(runCollector(dir), 'journal.json');
  });

  it('outcomes.jsonl present without state: blocked (exit 2)', function () {
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'outcomes.jsonl'),
      '{"txHash":"0x' + '1'.repeat(64) + '","outcome":"buy"}\n');
    writeScenario(dir, { latestBlock: 150, wallets: {} });
    expectBlockedByHistory(runCollector(dir), 'outcomes.jsonl');
  });

  it('quarantine entries present without state: blocked (exit 2)', function () {
    fs.mkdirSync(path.join(dir, 'data', 'prospective', 'quarantine'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'quarantine', 'prior.quarantined'), 'prior evidence');
    writeScenario(dir, { latestBlock: 150, wallets: {} });
    expectBlockedByHistory(runCollector(dir));
  });

  it('archive entries present without state: blocked (exit 2)', function () {
    fs.mkdirSync(path.join(dir, 'data', 'prospective', 'archive'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'data', 'prospective', 'archive', 'pre-reconciliation.jsonl'), 'archived evidence');
    writeScenario(dir, { latestBlock: 150, wallets: {} });
    expectBlockedByHistory(runCollector(dir));
  });

  it('a TRUE first run (no evidence at all) still records the freeze and initializes state (control)', function () {
    writeScenario(dir, { latestBlock: 150, wallets: {} });
    const r = runCollector(dir);
    expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('freeze hashes recorded');
    expect(r.stderr).to.include('state initialized at block 150');
    const record = fs.readFileSync(path.join(dir, 'data', 'prospective', 'freeze-hashes.txt'), 'utf8');
    for (const rel of FREEZE_REQUIRED) {
      const expected = sha256Hex(fs.readFileSync(path.join(dir, rel)));
      expect(record).to.include(expected + '  ' + rel);
    }
  });

  it('RI-05 stays a research blocker: a freeze record whose pinned input changed still fails closed (exit 2, record preserved)', function () {
    // state.json EXISTS but the freeze record pins stale hashes — the
    // collector must fail closed and NEVER regenerate the record.
    const d = makeFixture({ state: STATE_OK(), freezeRecord: null });
    const stale = buildFreezeRecord(d).replace(sha256Hex(fs.readFileSync(path.join(d, 'js/intelligence/smart-money/wallet-profiler.js'))), '0'.repeat(64));
    fs.writeFileSync(path.join(d, 'data', 'prospective', 'freeze-hashes.txt'), stale);
    writeScenario(d, { latestBlock: 100, wallets: {} });
    const r = runCollector(d);
    expect(r.status).to.equal(2, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('freeze record failed validation');
    expect(r.stderr).to.include('NOT regenerated');
    expect(fs.readFileSync(path.join(d, 'data', 'prospective', 'freeze-hashes.txt'), 'utf8')).to.equal(stale);
    fs.rmSync(d, { recursive: true, force: true });
  });
});

// ────────────────────────────────────────────────────────────────────
// R5 — cache integrity
// ────────────────────────────────────────────────────────────────────

function thFixture({ cacheBytes } = {}) {
  const d = makeFixture({ buyers: [{ address: WALLET_A }] });
  fs.mkdirSync(path.join(d, 'data', 'trade-history'), { recursive: true });
  if (cacheBytes !== undefined) {
    fs.writeFileSync(path.join(d, 'data', 'trade-history', WALLET_A + '.json'), cacheBytes);
  }
  return d;
}

const VALID_ROW = () => buyRow('0x' + '3'.repeat(64), WALLET_A, 23000000, 1699999000000);

describe('F2 acceptance correction R5 — cache integrity (pull-treatment-trade-history.js)', function () {
  this.timeout(60000);
  let dir;
  afterEach(function () { if (dir) fs.rmSync(dir, { recursive: true, force: true }); dir = null; });

  it('a cached COMPLETE record WITHOUT the wallet address is quarantined and re-fetched (never reused)', function () {
    const rec = { fetchedAt: '2026-10-17T22:28:06.499Z', startBlock: 17000000, endBlock: 26200000,
      complete: true, reason: null, rowCount: 1, rows: [VALID_ROW()] };
    const original = JSON.stringify(rec);
    dir = thFixture({ cacheBytes: original });
    writeScenario(dir, { latestBlock: 1, wallets: { [WALLET_A]: { rows: [VALID_ROW()] } } });
    const r = runTradeHistory(dir);
    expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
    expect(r.stderr).to.not.include('cached (validated complete');
    expect(r.stderr).to.include('QUARANTINE: invalid cache preserved at');
    const q = quarantineCacheEntries(dir, 'cache-');
    expect(q.length).to.equal(1);
    expect(fs.readFileSync(path.join(dir, 'data', 'trade-history', 'quarantine', q[0]), 'utf8')).to.equal(original);
    // The structured receipt names the failure precisely.
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'trade-history', 'quarantine', q[0].replace('.quarantined', '.meta.json')), 'utf8'));
    expect(meta.problems.join(' ')).to.include('does not bind the wallet address');
    const replaced = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'trade-history', WALLET_A + '.json'), 'utf8'));
    expect(replaced.address).to.equal(WALLET_A);
    expect(replaced.complete).to.equal(true);
  });

  it('a cached COMPLETE record whose rows are not valid transaction rows is quarantined and re-fetched', function () {
    const rec = { address: WALLET_A, fetchedAt: '2026-10-17T22:28:06.499Z', startBlock: 17000000,
      endBlock: 26200000, complete: true, reason: null, rowCount: 1, rows: [{ foo: 'bar' }] };
    const original = JSON.stringify(rec);
    dir = thFixture({ cacheBytes: original });
    writeScenario(dir, { latestBlock: 1, wallets: { [WALLET_A]: { rows: [VALID_ROW()] } } });
    const r = runTradeHistory(dir);
    expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
    expect(quarantineCacheEntries(dir, 'cache-').length).to.equal(1);
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'trade-history', 'quarantine', quarantineCacheEntries(dir, 'cache-')[0].replace('.quarantined', '.meta.json')), 'utf8'));
    expect(meta.problems.join(' ')).to.include('is not a valid transaction row');
    const replaced = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'trade-history', WALLET_A + '.json'), 'utf8'));
    expect(replaced.complete).to.equal(true);
    expect(validateRowShape(replaced.rows[0])).to.equal(true);
  });

  it('a cached COMPLETE record over a DIFFERENT block range is quarantined and re-fetched', function () {
    const rec = { address: WALLET_A, fetchedAt: '2026-10-17T22:28:06.499Z', startBlock: 16000000,
      endBlock: 26200000, complete: true, reason: null, rowCount: 1, rows: [VALID_ROW()] };
    dir = thFixture({ cacheBytes: JSON.stringify(rec) });
    writeScenario(dir, { latestBlock: 1, wallets: { [WALLET_A]: { rows: [VALID_ROW()] } } });
    const r = runTradeHistory(dir);
    expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
    expect(quarantineCacheEntries(dir, 'cache-').length).to.equal(1);
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'trade-history', 'quarantine', quarantineCacheEntries(dir, 'cache-')[0].replace('.quarantined', '.meta.json')), 'utf8'));
    expect(meta.problems.join(' ')).to.include('different block range');
    const replaced = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'trade-history', WALLET_A + '.json'), 'utf8'));
    expect(replaced.startBlock).to.equal(17000000);
    expect(replaced.endBlock).to.equal(26200000);
    expect(replaced.complete).to.equal(true);
  });

  it('a provider response with status "1" and a MISSING result array is never cached as complete', function () {
    dir = thFixture();
    writeScenario(dir, { latestBlock: 1, wallets: { [WALLET_A]: { omitResult: true } } });
    const r = runTradeHistory(dir);
    expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('INCOMPLETE: missing-or-non-array-result-page-1');
    const cached = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'trade-history', WALLET_A + '.json'), 'utf8'));
    expect(cached.complete).to.equal(false);
    expect(cached.rowCount).to.equal(0);
  });

  it('a rate-limit response carrying an empty result array is never cached as complete', function () {
    dir = thFixture();
    writeScenario(dir, {
      latestBlock: 1,
      wallets: { [WALLET_A]: { status: '0', message: 'Max rate limit reached', rows: [] } },
    });
    const r = runTradeHistory(dir);
    expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
    const cached = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'trade-history', WALLET_A + '.json'), 'utf8'));
    expect(cached.complete).to.equal(false);
    expect(cached.reason).to.include('api-status-0');
  });

  it('a provider response with garbage-object rows is never cached as complete', function () {
    dir = thFixture();
    writeScenario(dir, { latestBlock: 1, wallets: { [WALLET_A]: { rows: [{ not: 'a transaction' }] } } });
    const r = runTradeHistory(dir);
    expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
    const cached = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'trade-history', WALLET_A + '.json'), 'utf8'));
    expect(cached.complete).to.equal(false);
    expect(cached.reason).to.equal('row-0-not-a-valid-transaction-row-page-1');
  });

  it('a valid trusted complete cache is still reused without refetch (control)', function () {
    const rec = { address: WALLET_A, fetchedAt: '2026-10-17T22:28:06.499Z', startBlock: 17000000,
      endBlock: 26200000, complete: true, reason: null, rowCount: 1, rows: [VALID_ROW()] };
    dir = thFixture({ cacheBytes: JSON.stringify(rec) });
    writeScenario(dir, { latestBlock: 1, wallets: { [WALLET_A]: { rows: [VALID_ROW()] } } });
    const r = runTradeHistory(dir);
    expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('cached (validated complete, 1 rows)');
    expect(quarantineCacheEntries(dir, 'cache-').length).to.equal(0);
  });

  it('CALIBRATION: every committed trade-history cache record satisfies the strengthened validator', function () {
    // The 49 committed cache records were validated against the strict
    // rules before the rules were adopted: this test keeps the validator
    // and the committed evidence in lockstep (a future tightening that
    // would mass-quarantine committed evidence fails here first).
    const cacheDir = path.join(ROOT, 'data', 'trade-history');
    const files = fs.readdirSync(cacheDir).filter((f) => /^0x[0-9a-f]{40}\.json$/.test(f));
    expect(files.length, 'committed cache files present').to.be.at.least(49);
    const validateTransactionRow = extractProductionValidator();
    let checked = 0;
    for (const f of files) {
      const raw = fs.readFileSync(path.join(cacheDir, f));
      const rec = JSON.parse(raw.toString('utf8')); // committed evidence is strict UTF-8 by construction
      const addr = f.slice(0, -5);
      expect(rec.address, f).to.equal(addr);
      expect(rec.startBlock, f).to.equal(17000000);
      expect(rec.endBlock, f).to.equal(26200000);
      expect(Array.isArray(rec.rows), f).to.equal(true);
      expect(rec.rowCount, f).to.equal(rec.rows.length);
      for (let i = 0; i < rec.rows.length; i++) {
        expect(validateTransactionRow(rec.rows[i]), f + ' row ' + i).to.equal(true);
      }
      if (rec.complete === true) checked++;
    }
    expect(checked, 'committed complete records').to.be.at.least(49);
  });
});

// Extract the REAL validateTransactionRow (+ its helper) from the
// production script source so the calibration test exercises the actual
// production predicate, not a test-local copy. The production function
// is self-contained by design (it must not reference module-level
// constants) precisely so this extraction stays faithful.
function extractProductionValidator() {
  const src = fs.readFileSync(TRADE_HISTORY, 'utf8');
  function extractFn(name) {
    const start = src.indexOf('function ' + name + '(');
    expect(start, name + ' present in production source').to.be.at.least(0);
    let depth = 0, opened = false;
    for (let j = src.indexOf('{', start); j < src.length; j++) {
      if (src[j] === '{') { depth++; opened = true; }
      else if (src[j] === '}') { depth--; if (opened && depth === 0) return src.slice(start, j + 1); }
    }
    throw new Error('unbalanced source for ' + name);
  }
  const body = extractFn('nonNegativeIntegerValue') + '\n' + extractFn('validateTransactionRow');
  return new Function(body + '\nreturn validateTransactionRow;')();
}
function validateRowShape(row) {
  // Local shape check used alongside the extracted production validator.
  return row && typeof row === 'object' && !Array.isArray(row) &&
    typeof row.hash === 'string' && row.hash.length > 0 &&
    row.timeStamp !== undefined && row.blockNumber !== undefined &&
    typeof row.from === 'string' && typeof row.to === 'string';
}

// ────────────────────────────────────────────────────────────────────
// R6 — CI enforcement
// ────────────────────────────────────────────────────────────────────

describe('F2 acceptance correction R6 — CI enforcement', function () {
  this.timeout(60000);

  it('the corrected docs-status-check runner receipt in the register is intact, valid YAML with uncorrupted branch filters', function () {
    const register = fs.readFileSync(REGISTER, 'utf8');
    const sectionStart = register.indexOf('### 6.1');
    expect(sectionStart, 'register §6.1 present').to.be.at.least(0);
    const blockStart = register.indexOf('```yaml', sectionStart);
    const blockEnd = register.indexOf('```', blockStart + 7);
    expect(blockStart, '§6.1 yaml block present').to.be.at.least(0);
    const yamlSource = register.slice(blockStart + 7, blockEnd);
    // The previously receipted content was corrupted ("branches: ain]" —
    // the "[m" of "[main]" was swallowed); publishing it byte-identically
    // would have produced a workflow that never triggers.
    expect(yamlSource).to.include('branches: [main]');
    expect(yamlSource).to.not.include('branches: ain]');
    const yaml = require('js-yaml').load(yamlSource);
    expect(yaml.name).to.equal('Docs Status Check');
    expect(yaml['on']).to.be.an('object');
    expect(yaml['on'].push.branches).to.deep.equal(['main']);
    expect(yaml['on']['pull_request'].branches).to.deep.equal(['main']);
    const runs = yaml.jobs['status-ledger'].steps.map((s) => s.run || '');
    expect(runs.join('\n')).to.include('npm ci');
    const setupNode = yaml.jobs['status-ledger'].steps.find((s) => s.uses && s.uses.startsWith('actions/setup-node@'));
    expect(setupNode, 'setup-node step present').to.be.an('object');
    expect(setupNode['with']['node-version-file']).to.equal('.nvmrc');
    const verifyStep = yaml.jobs['status-ledger'].steps.find((s) => s.run && s.run.includes('check-status-docs.sh'));
    expect(verifyStep, 'explicit structural validation step').to.be.an('object');
    expect(String(verifyStep.env.STATUS_CHECK_STRICT)).to.equal('1');
  });

  it('check-status-docs.sh STATUS_CHECK_STRICT: validator that cannot execute (exit 2) FAILS the job (missing dependencies never skip structural enforcement)', function () {
    const fx = makeStrictFixture();
    try {
      // No node_modules in the fixture → the validator exits 2 (js-yaml
      // unavailable) → the shell must FAIL under strict mode.
      const r = spawnSync('bash', ['scripts/check-status-docs.sh'], {
        cwd: fx.dir, encoding: 'utf8',
        env: Object.assign({}, process.env, { STATUS_CHECK_STRICT: '1' }),
      });
      expect(r.status, 'stdout: ' + r.stdout + ' stderr: ' + r.stderr).to.equal(2);
      expect(r.stdout + r.stderr).to.include('STATUS_CHECK_STRICT');
      expect(r.stdout + r.stderr).to.include('js-yaml unavailable');
    } finally {
      fs.rmSync(fx.dir, { recursive: true, force: true });
    }
  });

  it('check-status-docs.sh without STATUS_CHECK_STRICT: the same exit-2 environment remains a loud skip (local-dev contract preserved)', function () {
    const fx = makeStrictFixture();
    try {
      const env = Object.assign({}, process.env);
      delete env.STATUS_CHECK_STRICT;
      const r = spawnSync('bash', ['scripts/check-status-docs.sh'], {
        cwd: fx.dir, encoding: 'utf8', env,
      });
      expect(r.status, 'stdout: ' + r.stdout + ' stderr: ' + r.stderr).to.equal(0);
      expect(r.stdout + r.stderr).to.include('structural ledger validation skipped');
    } finally {
      fs.rmSync(fx.dir, { recursive: true, force: true });
    }
  });

  it('check-status-docs.sh propagates validator exit 1: invalid ledger data fails CI in both modes', function () {
    const fx = makeStrictFixture({ makeLedgerInvalid: true, linkNodeModules: true });
    try {
      for (const strict of ['1', undefined]) {
        const env = Object.assign({}, process.env);
        if (strict === undefined) delete env.STATUS_CHECK_STRICT; else env.STATUS_CHECK_STRICT = strict;
        const r = spawnSync('bash', ['scripts/check-status-docs.sh'], {
          cwd: fx.dir, encoding: 'utf8', env,
        });
        expect(r.status, 'strict=' + strict + ' stdout: ' + r.stdout + ' stderr: ' + r.stderr).to.equal(1);
      }
    } finally {
      fs.rmSync(fx.dir, { recursive: true, force: true });
    }
  });

  it('the real repository still passes the ledger check in strict mode (control)', function () {
    // The freshness half of check-status-docs.sh requires FULL git
    // history (git cat-file/merge-base against the recorded main
    // commit). On shallow checkouts (e.g. the test-and-build workflow's
    // depth-1 clone, where historical commits are absent BY DESIGN) this
    // control skips EXPLICITLY instead of failing for an environment
    // reason — the same documented convention as the S5 CLI smoke test
    // (EV-03): an explicit skip, never a silent pass or a weakened gate.
    // The strict structural half is separately pinned by the fixture
    // tests above, which build their own full-history git repos.
    if (fs.existsSync(path.join(ROOT, '.git', 'shallow'))) {
      this.skip();
    }
    const r = spawnSync('bash', ['scripts/check-status-docs.sh'], {
      cwd: ROOT, encoding: 'utf8',
      env: Object.assign({}, process.env, { STATUS_CHECK_STRICT: '1' }),
    });
    expect(r.status, 'stdout: ' + r.stdout + ' stderr: ' + r.stderr).to.equal(0);
    expect(r.stdout).to.include('status ledger OK');
  });
});

/**
 * Build a minimal git fixture that check-status-docs.sh can run against:
 * the script + validator copies, a ledger whose repositoryCommit points
 * at the fixture's own history, and (optionally) a link to the real
 * node_modules so the validator CAN execute.
 */
function makeStrictFixture({ makeLedgerInvalid = false, linkNodeModules = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'f2-ci-strict-'));
  const git = (...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'scripts', 'check-status-docs.sh'), path.join(dir, 'scripts', 'check-status-docs.sh'));
  fs.copyFileSync(path.join(ROOT, 'scripts', 'validate-status-ledger.js'), path.join(dir, 'scripts', 'validate-status-ledger.js'));
  const ledgerPath = path.join(dir, 'docs', 'status-ledger.yml');
  const ledgerBody = (commit) => [
    'schema: weaver-status-ledger/v1',
    'repositoryCommit: ' + commit,
    'verifiedAt: 2026-12-16T00:00:00Z',
    'deployment:',
    '  methodologyVersion: wp01-v1',
    'evidence: {}',
    'gates: {}',
    'trialWindows: []',
    'openBlockers: []',
    'evidenceLinks: []',
    '',
  ].join('\n');
  fs.writeFileSync(ledgerPath, ledgerBody('0'.repeat(40)));
  git('init', '-q');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'user.name', 'fixture');
  git('add', '-A');
  git('commit', '-q', '-m', 'fixture seed');
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).stdout.trim();
  // Ledger invalid → the validator reports exit 1 even when it CAN run.
  fs.writeFileSync(ledgerPath, makeLedgerInvalid
    ? ledgerBody(head) + '\nunexpected_root_key: true\n'
    : ledgerBody(head));
  git('add', '-A');
  git('commit', '-q', '-m', 'fixture ledger bump');
  if (linkNodeModules) {
    fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  }
  return { dir };
}
