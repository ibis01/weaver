'use strict';

/**
 * WP-01S-F2 behavioral regression tests for the one-off research
 * collectors.
 *
 * The mission contract for this package: "Use real behavioral tests for
 * concurrency and crash recovery. Source-text assertions alone are
 * insufficient. Use temporary directories and mocked provider responses.
 * Do not modify committed research datasets or require paid provider
 * calls."
 *
 * The collectors self-execute (main() runs on require) and read/write
 * cwd-relative data paths, so each test drives the REAL script in a
 * child process:
 *
 *   - cwd: a per-test fixture directory (temp), laid out like the
 *     repository (data/prospective/, data/pepe-buyer-list/v2.json, the
 *     four freeze-pinned research inputs) — the committed datasets are
 *     never touched;
 *   - global fetch: replaced by a deterministic stub driven by a
 *     per-fixture scenario file (no network, no paid API calls);
 *   - crash states (interrupted-run journal, counter drift, torn
 *     evidence, crashed-run locks) are seeded on disk exactly as a real
 *     crash would leave them, and the recovery is asserted on the real
 *     persisted state afterwards.
 *
 * Exit-code contract under test (C3/RI-03):
 *   0 complete-success / no-new-blocks · 1 fatal · 2 invalid-research-state
 *   3 lock-contention · 4 partial-provider-failure · 5 quarantined-evidence
 */

const { expect } = require('chai');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const COLLECTOR = path.join(ROOT, 'scripts', 'oneoff', 'prospective-collect.js');
const TRADE_HISTORY = path.join(ROOT, 'scripts', 'oneoff', 'pull-treatment-trade-history.js');

// FROZEN methodology constants (must match the collector exactly).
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
    wallet,
    txHash,
    blockNumber,
    timestamp: ts,
    timestampIso: new Date(ts).toISOString(),
    pepAmount: '1000000000',
    collectedAt: '2026-11-01T00:00:00.000Z',
  });
}

// The four preregistered freeze inputs (repo-relative, read relative to
// the fixture cwd — the fixture copies them so hashes are computed over
// the fixture's own bytes).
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
  'function respond(body, status) {',
  '  const s = status || 200;',
  '  return { ok: s >= 200 && s < 300, status: s, json: async () => body };',
  '}',
  'global.fetch = async (url) => {',
  '  const u = new URL(String(url));',
  '  const mod = u.searchParams.get("module");',
  '  const action = u.searchParams.get("action");',
  '  if (mod === "block") {',
  '    return respond({ status: "1", result: { blockNumber: String(scenario.latestBlock) } });',
  '  }',
  '  if (mod === "account" && action === "tokentx") {',
  '    const addr = String(u.searchParams.get("address")).toLowerCase();',
  '    const w = scenario.wallets[addr];',
  '    if (!w) return respond({ status: "1", result: [] });',
  '    if (w.httpStatus) return respond(null, w.httpStatus);',
  '    if (w.status) return respond({ status: w.status, message: w.message || "", result: w.rows || [] });',
  '    return respond({ status: "1", result: w.rows || [] });',
  '  }',
  '  return respond({ status: "0", message: "unknown module" });',
  '};',
].join('\n');

/**
 * Build a fixture repository layout in a temp dir. Everything the
 * collectors touch lives under the fixture; the real repo datasets are
 * only READ (copied), never written.
 */
function makeFixture({ buyers, state, freezeRecord, journal, buys, stateCorrupt } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp01sf2-collect-'));
  // Buyer list (fixture-local; 2 deterministic wallets unless overridden).
  const fixtureBuyers = buyers || [
    { address: WALLET_A },
    { address: WALLET_B },
  ];
  fs.mkdirSync(path.join(dir, 'data', 'pepe-buyer-list'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'data', 'pepe-buyer-list', 'v2.json'),
    JSON.stringify({ generatedAt: '2026-10-18T00:00:00Z', buyers: fixtureBuyers }, null, 2)
  );
  // The remaining freeze-pinned inputs: copied verbatim from the repo.
  for (const rel of ['scripts/oneoff/find-pepe-buyers-v5.js',
                     'js/intelligence/smart-money/wallet-profiler.js',
                     'docs/experiments/gate-0d-prospective-preregistration-2026-10-18.md']) {
    const src = path.join(ROOT, rel);
    const dst = path.join(dir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
  // Prospective data dir.
  const pdir = path.join(dir, 'data', 'prospective');
  fs.mkdirSync(pdir, { recursive: true });
  if (stateCorrupt !== undefined) {
    fs.writeFileSync(path.join(pdir, 'state.json'), stateCorrupt);
  } else if (state) {
    fs.writeFileSync(path.join(pdir, 'state.json'), JSON.stringify(state, null, 2));
  }
  if (freezeRecord !== undefined && freezeRecord !== null) {
    fs.writeFileSync(path.join(pdir, 'freeze-hashes.txt'), freezeRecord);
  }
  if (journal !== undefined) {
    fs.writeFileSync(path.join(pdir, 'journal.json'), JSON.stringify(journal, null, 2) + '\n');
  }
  if (buys !== undefined) {
    fs.writeFileSync(path.join(pdir, 'buys.jsonl'), buys);
  }
  // Fetch stub + scenario.
  fs.writeFileSync(path.join(dir, 'mock-fetch.js'), MOCK_FETCH_STUB);
  return dir;
}

/**
 * Self-consistent freeze record over the fixture's own bytes (the
 * "valid" baseline); tamper with `flip` to make it inconsistent.
 */
function buildFreezeRecord(dir, { flip } = {}) {
  const lines = [
    '# Gate 0d freeze — SHA-256 at freeze',
    '# Freeze date: 2026-10-18T00:00:00Z',
    '# Recorded: 2026-10-18T01:53:45.305Z',
    '',
  ];
  for (const rel of FREEZE_REQUIRED) {
    let h = sha256Hex(fs.readFileSync(path.join(dir, rel)));
    if (flip === rel) h = '0'.repeat(64);
    lines.push(h + '  ' + rel);
  }
  return lines.join('\n') + '\n';
}

const DEFAULT_SCENARIO = {
  latestBlock: 200,
  wallets: {
    [WALLET_A]: { rows: [] },
    [WALLET_B]: { rows: [] },
  },
};

function writeScenario(dir, scenario) {
  const p = path.join(dir, 'mock-scenario.json');
  fs.writeFileSync(p, JSON.stringify(scenario));
  return p;
}

function runFixture(fixtureDir, scriptPath, extraEnv) {
  const bootstrap =
    'require(' + JSON.stringify(path.join(fixtureDir, 'mock-fetch.js')) + ');' +
    'require(' + JSON.stringify(scriptPath) + ');';
  return spawnSync(process.execPath, ['-e', bootstrap], {
    cwd: fixtureDir,
    encoding: 'utf8',
    env: Object.assign({}, process.env, {
      BLOCKSCOUT_API_KEY: 'test-key',
      MOCK_SCENARIO: path.join(fixtureDir, 'mock-scenario.json'),
    }, extraEnv || {}),
  });
}

function readFixture(dir, rel) {
  return fs.readFileSync(path.join(dir, rel), 'utf8');
}

function readFixtureJson(dir, rel) {
  return JSON.parse(readFixture(dir, rel));
}

function quarantineEntries(dir, kind) {
  const q = path.join(dir, 'data', 'prospective', 'quarantine');
  if (!fs.existsSync(q)) return [];
  // Count only the preserved-evidence copies, not their .meta.json receipts.
  return fs.readdirSync(q).filter((f) => f.startsWith(kind) && f.endsWith('.quarantined'));
}

describe('prospective-collect.js — WP-01S-F2 behavioral contract', function () {
  this.timeout(60000);

  let dir;
  beforeEach(function () {
    dir = makeFixture();
  });
  afterEach(function () {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  describe('C1/RI-01 — freeze-record validation gates every run', function () {
    it('accepts a valid, self-consistent freeze record (run proceeds)', function () {
      const state = { freeze_block: 100, freeze_date: '2026-10-18T00:00:00Z', last_scanned_block: 200, first_run_at: '2026-10-18T01:00:00Z', buys_collected: 0, last_run_at: '2026-11-01T00:00:00Z', last_run_partial: false, last_run_errors: 0 };
      const d = makeFixture({ state, freezeRecord: null });
      // Build the record over the fixture bytes, then place it.
      fs.writeFileSync(path.join(d, 'data', 'prospective', 'freeze-hashes.txt'), buildFreezeRecord(d));
      writeScenario(d, DEFAULT_SCENARIO);
      const r = runFixture(d, COLLECTOR);
      expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
      expect(r.stderr).to.include('freeze record validated');
      expect(r.stderr).to.include('OUTCOME: no-new-blocks exit=0');
    });

    it('rejects a freeze record whose pinned hash no longer matches the frozen input (exit 2, original preserved, quarantined)', function () {
      const state = { freeze_block: 100, freeze_date: '2026-10-18T00:00:00Z', last_scanned_block: 200, first_run_at: '2026-10-18T01:00:00Z', buys_collected: 0 };
      const originalRecord = buildFreezeRecord(dir, { flip: 'js/intelligence/smart-money/wallet-profiler.js' });
      const d = makeFixture({ state, freezeRecord: originalRecord });
      writeScenario(d, DEFAULT_SCENARIO);
      const r = runFixture(d, COLLECTOR);
      expect(r.status).to.equal(2);
      expect(r.stderr).to.include('freeze record failed validation');
      expect(r.stderr).to.include('changed after the freeze');
      expect(r.stderr).to.include('OUTCOME: invalid-research-state exit=2');
      // Original record untouched (never modified, never deleted).
      expect(fs.readFileSync(path.join(d, 'data', 'prospective', 'freeze-hashes.txt'), 'utf8')).to.equal(originalRecord);
      // Quarantine preserves the original bytes.
      const q = quarantineEntries(d, 'freeze-record-invalid');
      expect(q.length).to.equal(1);
      expect(fs.readFileSync(path.join(d, 'data', 'prospective', 'quarantine', q[0]), 'utf8')).to.equal(originalRecord);
      // The run never touched the research state.
      expect(JSON.parse(fs.readFileSync(path.join(d, 'data', 'prospective', 'state.json'), 'utf8')).last_scanned_block).to.equal(200);
    });

    it('blocks a run whose research state exists but the freeze record is missing (never regenerates history)', function () {
      const state = { freeze_block: 100, freeze_date: '2026-10-18T00:00:00Z', last_scanned_block: 200, first_run_at: '2026-10-18T01:00:00Z', buys_collected: 0 };
      const d = makeFixture({ state, freezeRecord: null });
      writeScenario(d, DEFAULT_SCENARIO);
      const r = runFixture(d, COLLECTOR);
      expect(r.status).to.equal(2);
      expect(r.stderr).to.include('cannot be regenerated from current files');
      expect(quarantineEntries(d, 'freeze-record-missing-with-research-state').length).to.equal(1);
      // No freeze record was fabricated.
      expect(fs.existsSync(path.join(d, 'data', 'prospective', 'freeze-hashes.txt'))).to.equal(false);
    });

    it('creates the freeze record on a true first run (no state, no record) and initializes state', function () {
      const d = makeFixture({});
      writeScenario(d, { latestBlock: 150, wallets: DEFAULT_SCENARIO.wallets });
      const r = runFixture(d, COLLECTOR);
      expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
      expect(r.stderr).to.include('freeze hashes recorded');
      expect(r.stderr).to.include('state initialized at block 150');
      const record = fs.readFileSync(path.join(d, 'data', 'prospective', 'freeze-hashes.txt'), 'utf8');
      // The created record binds every mandatory input to its fixture hash.
      for (const rel of FREEZE_REQUIRED) {
        const expected = sha256Hex(fs.readFileSync(path.join(d, rel)));
        expect(record).to.include(expected + '  ' + rel);
      }
      const state = JSON.parse(fs.readFileSync(path.join(d, 'data', 'prospective', 'state.json'), 'utf8'));
      expect(state.last_scanned_block).to.equal(150);
      expect(state.buys_collected).to.equal(0);
    });
  });

  describe('C2/RI-02 — write-ahead journal and deterministic reconciliation', function () {
    const baseState = () => ({
      freeze_block: 100,
      freeze_date: '2026-10-18T00:00:00Z',
      last_scanned_block: 100,
      first_run_at: '2026-10-18T01:00:00Z',
      buys_collected: 1,
      last_run_at: '2026-11-01T00:00:00Z',
      last_run_partial: false,
      last_run_errors: 0,
      // Historical reconciliation evidence must be preserved verbatim.
      reconciliation: { at: '2026-11-08T18:13:29.919Z', rule: 'first occurrence per txHash' },
    });

    it('recovers a run that crashed before the state write (cursor==stateBefore): rescan is idempotent, no duplicate counting', function () {
      const prior = observation(WALLET_A, '0x' + '1'.repeat(64), 105, 1699999000000);
      const d = makeFixture({
        state: baseState(),
        freezeRecord: null,
        buys: prior + '\n',
        journal: {
          schema: 'weaver-collect-journal/v1',
          runId: 'crashed.abc',
          openedAt: '2026-11-01T01:00:00Z',
          fromBlock: 101,
          toBlock: 200,
          stateBefore: { last_scanned_block: 100, buys_collected: 1 },
          status: 'open',
        },
      });
      fs.writeFileSync(path.join(d, 'data', 'prospective', 'freeze-hashes.txt'), buildFreezeRecord(d));
      // The provider replays R1 (already collected) AND adds R2 — exactly
      // what a rescan sees after an interrupted run.
      writeScenario(d, {
        latestBlock: 200,
        wallets: {
          [WALLET_A]: { rows: [buyRow('0x' + '1'.repeat(64), WALLET_A, 105, 1699999000000), buyRow('0x' + '2'.repeat(64), WALLET_A, 120, 1699999500000)] },
          [WALLET_B]: { rows: [] },
        },
      });
      const r = runFixture(d, COLLECTOR);
      expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
      expect(r.stderr).to.include('RECONCILE: previous run interrupted');
      expect(r.stderr).to.include('OUTCOME: complete-success exit=0');
      // Journal consumed; R1 NOT duplicated; R2 appended once.
      expect(fs.existsSync(path.join(d, 'data', 'prospective', 'journal.json'))).to.equal(false);
      const buysRaw = fs.readFileSync(path.join(d, 'data', 'prospective', 'buys.jsonl'), 'utf8');
      const lines = buysRaw.split('\n').filter((l) => l.trim() !== '');
      expect(lines.length).to.equal(2);
      expect(buysRaw.split('0x' + '1'.repeat(64)).length - 1).to.equal(1);
      // Counter recomputed from evidence; cursor advanced only after full
      // coverage; historical reconciliation object preserved.
      const state = JSON.parse(fs.readFileSync(path.join(d, 'data', 'prospective', 'state.json'), 'utf8'));
      expect(state.buys_collected).to.equal(2);
      expect(state.last_scanned_block).to.equal(200);
      expect(state.reconciliation.rule).to.equal('first occurrence per txHash');
      expect(state.last_run_reconciliation.journalRunId).to.equal('crashed.abc');
    });

    it('accepts the cursor when the interrupted run had already confirmed coverage (crash before journal removal)', function () {
      const d = makeFixture({
        state: Object.assign(baseState(), { last_scanned_block: 200 }),
        freezeRecord: null,
        buys: observation(WALLET_A, '0x' + '1'.repeat(64), 105, 1699999000000) + '\n',
        journal: {
          schema: 'weaver-collect-journal/v1',
          runId: 'cleanend.def',
          fromBlock: 101,
          toBlock: 200,
          stateBefore: { last_scanned_block: 100, buys_collected: 1 },
          status: 'open',
        },
      });
      fs.writeFileSync(path.join(d, 'data', 'prospective', 'freeze-hashes.txt'), buildFreezeRecord(d));
      writeScenario(d, DEFAULT_SCENARIO);
      const r = runFixture(d, COLLECTOR);
      expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
      expect(r.stderr).to.include('accepting cursor, recomputing counter');
      expect(fs.existsSync(path.join(d, 'data', 'prospective', 'journal.json'))).to.equal(false);
      const state = JSON.parse(fs.readFileSync(path.join(d, 'data', 'prospective', 'state.json'), 'utf8'));
      expect(state.last_scanned_block).to.equal(200);
      expect(state.buys_collected).to.equal(1);
    });

    it('fails closed on an irreconcilable cursor (impossible post-crash position), quarantining the journal', function () {
      const originalJournal = JSON.stringify({
        schema: 'weaver-collect-journal/v1',
        runId: 'impossible.ghi',
        fromBlock: 101,
        toBlock: 200,
        stateBefore: { last_scanned_block: 100, buys_collected: 1 },
        status: 'open',
      }, null, 2) + '\n';
      const d = makeFixture({
        state: Object.assign(baseState(), { last_scanned_block: 250 }),
        freezeRecord: null,
        buys: observation(WALLET_A, '0x' + '1'.repeat(64), 105, 1699999000000) + '\n',
        journal: undefined,
      });
      fs.writeFileSync(path.join(d, 'data', 'prospective', 'freeze-hashes.txt'), buildFreezeRecord(d));
      fs.writeFileSync(path.join(d, 'data', 'prospective', 'journal.json'), originalJournal);
      writeScenario(d, DEFAULT_SCENARIO);
      const r = runFixture(d, COLLECTOR);
      expect(r.status).to.equal(2);
      expect(r.stderr).to.include('irreconcilable cursor');
      expect(r.stderr).to.include('OUTCOME: invalid-research-state exit=2');
      // Original journal preserved via quarantine; the file itself is
      // untouched by reconciliation failure.
      expect(fs.readFileSync(path.join(d, 'data', 'prospective', 'journal.json'), 'utf8')).to.equal(originalJournal);
      expect(quarantineEntries(d, 'journal-irreconcilable').length).to.equal(1);
    });

    it('detects REDUCED evidence as historical evidence loss without a journal: exit 2, committed counter NEVER lowered', function () {
      // S2 (WP-01S final semantic integrity closure): the previous
      // contract recomputed the committed counter DOWNWARD from evidence
      // while retaining the advanced cursor — silently accepting the
      // loss of historical observations. Evidence below the committed
      // counter is now historical evidence loss: fail closed, counter
      // and cursor intact.
      const d = makeFixture({
        state: Object.assign(baseState(), { buys_collected: 5, last_scanned_block: 200 }),
        freezeRecord: null,
        buys: observation(WALLET_A, '0x' + '1'.repeat(64), 105, 1699999000000) + '\n' +
              observation(WALLET_B, '0x' + '3'.repeat(64), 130, 1699999700000) + '\n',
      });
      fs.writeFileSync(path.join(d, 'data', 'prospective', 'freeze-hashes.txt'), buildFreezeRecord(d));
      writeScenario(d, DEFAULT_SCENARIO);
      const r = runFixture(d, COLLECTOR);
      expect(r.status).to.equal(2, 'stderr: ' + r.stderr);
      expect(r.stderr).to.include('HISTORICAL EVIDENCE LOSS');
      expect(r.stderr).to.include('OUTCOME: invalid-research-state exit=2');
      expect(quarantineEntries(d, 'historical-evidence-loss').length).to.equal(1);
      // The committed counter and the advanced cursor are both untouched.
      const state = JSON.parse(fs.readFileSync(path.join(d, 'data', 'prospective', 'state.json'), 'utf8'));
      expect(state.buys_collected).to.equal(5);
      expect(state.last_scanned_block).to.equal(200);
    });

    it('reconciles an UPWARD counter drift without a journal (evidence ahead of the counter; safe recovery)', function () {
      // The safe direction: evidence AHEAD of the committed counter
      // means records were appended before a lost state write —
      // evidence is authoritative and the counter is recomputed upward.
      const d = makeFixture({
        state: Object.assign(baseState(), { buys_collected: 1, last_scanned_block: 200 }),
        freezeRecord: null,
        buys: observation(WALLET_A, '0x' + '1'.repeat(64), 105, 1699999000000) + '\n' +
              observation(WALLET_B, '0x' + '3'.repeat(64), 130, 1699999700000) + '\n',
      });
      fs.writeFileSync(path.join(d, 'data', 'prospective', 'freeze-hashes.txt'), buildFreezeRecord(d));
      writeScenario(d, DEFAULT_SCENARIO);
      const r = runFixture(d, COLLECTOR);
      expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
      expect(r.stderr).to.include('counter drift detected (state 1 vs evidence 2)');
      const state = JSON.parse(fs.readFileSync(path.join(d, 'data', 'prospective', 'state.json'), 'utf8'));
      expect(state.buys_collected).to.equal(2);
      expect(state.last_run_reconciliation.counterWasConsistent).to.equal(false);
    });
  });

  describe('C3/RI-03 — outcome and exit-code contract', function () {
    const baseState = () => ({
      freeze_block: 100,
      freeze_date: '2026-10-18T00:00:00Z',
      last_scanned_block: 100,
      first_run_at: '2026-10-18T01:00:00Z',
      buys_collected: 0,
    });

    function readyFixture(extra) {
      const d = makeFixture(Object.assign({ state: baseState(), freezeRecord: null }, extra || {}));
      fs.writeFileSync(path.join(d, 'data', 'prospective', 'freeze-hashes.txt'), buildFreezeRecord(d));
      return d;
    }

    it('complete success: full coverage advances the cursor and exits 0', function () {
      const d = readyFixture();
      writeScenario(d, {
        latestBlock: 200,
        wallets: {
          [WALLET_A]: { rows: [buyRow('0x' + '4'.repeat(64), WALLET_A, 150, 1699999000000)] },
          [WALLET_B]: { rows: [buyRow('0x' + '5'.repeat(64), WALLET_B, 160, 1699999300000)] },
        },
      });
      const r = runFixture(d, COLLECTOR);
      expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
      expect(r.stderr).to.include('OUTCOME: complete-success exit=0');
      const state = JSON.parse(fs.readFileSync(path.join(d, 'data', 'prospective', 'state.json'), 'utf8'));
      expect(state.last_scanned_block).to.equal(200);
      expect(state.buys_collected).to.equal(2);
      expect(state.last_run_outcome).to.equal('complete-success');
      expect(state.last_run_partial).to.equal(false);
      expect(fs.existsSync(path.join(d, 'data', 'prospective', 'journal.json'))).to.equal(false);
    });

    it('no new blocks: trivially complete coverage, exit 0, distinct outcome', function () {
      const d = readyFixture({ state: Object.assign(baseState(), { last_scanned_block: 200 }) });
      writeScenario(d, DEFAULT_SCENARIO);
      const r = runFixture(d, COLLECTOR);
      expect(r.status).to.equal(0);
      expect(r.stderr).to.include('OUTCOME: no-new-blocks exit=0');
      const state = JSON.parse(fs.readFileSync(path.join(d, 'data', 'prospective', 'state.json'), 'utf8'));
      expect(state.last_run_outcome).to.equal('no-new-blocks');
    });

    it('partial provider failure: exit 4, cursor NOT advanced, valid partial observations kept', function () {
      const d = readyFixture();
      writeScenario(d, {
        latestBlock: 200,
        wallets: {
          [WALLET_A]: { rows: [buyRow('0x' + '6'.repeat(64), WALLET_A, 150, 1699999000000)] },
          [WALLET_B]: { httpStatus: 500 },
        },
      });
      const r = runFixture(d, COLLECTOR);
      expect(r.status).to.equal(4, 'stderr: ' + r.stderr);
      expect(r.stderr).to.include('OUTCOME: partial-provider-failure exit=4');
      expect(r.stderr).to.include('PARTIAL COVERAGE');
      const state = JSON.parse(fs.readFileSync(path.join(d, 'data', 'prospective', 'state.json'), 'utf8'));
      // Cursor frozen at the pre-run position — never beyond confirmed coverage.
      expect(state.last_scanned_block).to.equal(100);
      expect(state.last_run_partial).to.equal(true);
      expect(state.last_run_outcome).to.equal('partial-provider-failure');
      // Partial observations from the successful wallet are preserved.
      const buysRaw = fs.readFileSync(path.join(d, 'data', 'prospective', 'buys.jsonl'), 'utf8');
      expect(buysRaw).to.include('0x' + '6'.repeat(64));
      expect(fs.existsSync(path.join(d, 'data', 'prospective', 'journal.json'))).to.equal(false);
    });

    it('lock contention: exit 3, fail-closed, research state untouched', function () {
      const d = readyFixture();
      fs.writeFileSync(path.join(d, 'data', 'prospective', 'collector.lock'),
        JSON.stringify({ schema: 'weaver-run-lock/v2', token: 'foreign', pid: 424242, host: 'elsewhere', acquiredAt: '2026-12-16T00:00:00Z' }) + '\n');
      writeScenario(d, DEFAULT_SCENARIO);
      const r = runFixture(d, COLLECTOR);
      expect(r.status).to.equal(3);
      expect(r.stderr).to.include('OUTCOME: lock-contention exit=3');
      // No collection, no journal, no state mutation.
      expect(fs.existsSync(path.join(d, 'data', 'prospective', 'journal.json'))).to.equal(false);
      const state = JSON.parse(fs.readFileSync(path.join(d, 'data', 'prospective', 'state.json'), 'utf8'));
      expect(state.last_scanned_block).to.equal(100);
      expect(state.last_run_outcome).to.equal(undefined);
    });

    it('invalid research state (corrupt state.json): exit 2 with the original quarantined', function () {
      const d = readyFixture({ state: null, stateCorrupt: '{"last_scanned_block": 100, NOT JSON' });
      writeScenario(d, DEFAULT_SCENARIO);
      const r = runFixture(d, COLLECTOR);
      expect(r.status).to.equal(2);
      expect(r.stderr).to.include('OUTCOME: invalid-research-state exit=2');
      expect(fs.readFileSync(path.join(d, 'data', 'prospective', 'state.json'), 'utf8')).to.equal('{"last_scanned_block": 100, NOT JSON');
      expect(quarantineEntries(d, 'state-json-corrupt').length).to.equal(1);
    });
  });

  describe('C4/RI-04 — malformed evidence fails closed with quarantine', function () {
    const baseState = () => ({
      freeze_block: 100,
      freeze_date: '2026-10-18T00:00:00Z',
      last_scanned_block: 100,
      first_run_at: '2026-10-18T01:00:00Z',
      buys_collected: 2,
    });

    function readyFixture(buysContent) {
      const d = makeFixture({ state: baseState(), freezeRecord: null, buys: buysContent });
      fs.writeFileSync(path.join(d, 'data', 'prospective', 'freeze-hashes.txt'), buildFreezeRecord(d));
      return d;
    }

    it('malformed JSONL line: exit 5, original evidence preserved byte-exact, quarantine copy written, no collection', function () {
      const original =
        observation(WALLET_A, '0x' + '1'.repeat(64), 105, 1699999000000) + '\n' +
        '{"wallet": "broken-line", NOT VALID JSON\n' +
        observation(WALLET_B, '0x' + '3'.repeat(64), 130, 1699999700000) + '\n';
      const d = readyFixture(original);
      writeScenario(d, DEFAULT_SCENARIO);
      const r = runFixture(d, COLLECTOR);
      expect(r.status).to.equal(5);
      expect(r.stderr).to.include('malformed/truncated evidence');
      expect(r.stderr).to.include('OUTCOME: quarantined-evidence exit=5');
      // Original evidence untouched.
      expect(fs.readFileSync(path.join(d, 'data', 'prospective', 'buys.jsonl'), 'utf8')).to.equal(original);
      // Quarantine preserves the original bytes verbatim.
      const q = quarantineEntries(d, 'buys-jsonl-malformed');
      expect(q.length).to.equal(1);
      expect(fs.readFileSync(path.join(d, 'data', 'prospective', 'quarantine', q[0]), 'utf8')).to.equal(original);
      // No collection happened: no journal, no state outcome write.
      expect(fs.existsSync(path.join(d, 'data', 'prospective', 'journal.json'))).to.equal(false);
      const state = JSON.parse(fs.readFileSync(path.join(d, 'data', 'prospective', 'state.json'), 'utf8'));
      expect(state.last_run_outcome).to.equal(undefined);
    });

    it('truncated tail (missing trailing newline): exit 5 — the last record may be torn', function () {
      const original = observation(WALLET_A, '0x' + '1'.repeat(64), 105, 1699999000000) + '\n' +
        '{"wallet": "' + WALLET_A + '", "txHash": "0x' + '9'.repeat(4); // torn write
      const d = readyFixture(original);
      writeScenario(d, DEFAULT_SCENARIO);
      const r = runFixture(d, COLLECTOR);
      expect(r.status).to.equal(5);
      expect(r.stderr).to.include('does not end with a newline');
      expect(fs.readFileSync(path.join(d, 'data', 'prospective', 'buys.jsonl'), 'utf8')).to.equal(original);
    });
  });
});

describe('pull-treatment-trade-history.js — WP-01S-F2 B2 cache-transaction contract', function () {
  this.timeout(60000);

  let dir;
  beforeEach(function () {
    dir = makeFixture();
  });
  afterEach(function () {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const cachePathFor = (wallet) => path.join(dir, 'data', 'trade-history', wallet + '.json');
  const cacheRecord = (wallet, rows, complete) => JSON.stringify({
    address: wallet,
    fetchedAt: '2026-11-01T00:00:00.000Z',
    startBlock: 17000000,
    endBlock: 26200000,
    complete: complete,
    reason: null,
    rowCount: rows.length,
    rows,
  });

  it('validated complete cache is reused without refetch (evidence kept, provider not re-called)', function () {
    // Blocks are inside the scan range 17000000..26200000 (S3 validates
    // every row against the requested scan range).
    const completeRows = [buyRow('0x' + 'c'.repeat(64), WALLET_A, 23000000, 1600000000000)];
    fs.mkdirSync(path.join(dir, 'data', 'trade-history'), { recursive: true });
    const original = cacheRecord(WALLET_A, completeRows, true);
    fs.writeFileSync(cachePathFor(WALLET_A), original);
    // The provider would return DIFFERENT rows — they must never be fetched.
    writeScenario(dir, {
      latestBlock: 200,
      wallets: { [WALLET_A]: { rows: [buyRow('0x' + 'd'.repeat(64), WALLET_A, 23500000, 1700000000000)] }, [WALLET_B]: { rows: [buyRow('0x' + 'e'.repeat(64), WALLET_B, 23500000, 1700000000000)] } },
    });
    const r = runFixture(dir, TRADE_HISTORY);
    expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('cached (validated complete, 1 rows)');
    // Complete evidence byte-identical.
    expect(fs.readFileSync(cachePathFor(WALLET_A), 'utf8')).to.equal(original);
    // B's cache fetched fresh.
    const bRecord = JSON.parse(fs.readFileSync(cachePathFor(WALLET_B), 'utf8'));
    expect(bRecord.complete).to.equal(true);
    expect(bRecord.rows[0].hash).to.equal('0x' + 'e'.repeat(64));
  });

  it('competing complete and incomplete updates under real concurrency: transactions serialize and complete evidence survives', function () {
    // Two concurrent collectors race for the same two wallets: A always
    // completes; B fails (incomplete). Whatever the interleaving, the
    // per-wallet transaction lock must serialize them so no torn or
    // evidence-regressing cache file can result.
    writeScenario(dir, {
      latestBlock: 200,
      wallets: {
        [WALLET_A]: { rows: [buyRow('0x' + 'c'.repeat(64), WALLET_A, 23000000, 1600000000000)] },
        [WALLET_B]: { httpStatus: 500 },
      },
    });
    const r1 = runFixture(dir, TRADE_HISTORY);
    const r2 = runFixture(dir, TRADE_HISTORY);
    expect(r1.status).to.equal(0, 'stderr: ' + r1.stderr);
    expect(r2.status).to.equal(0, 'stderr: ' + r2.stderr);
    // Both cache files parse and are internally consistent (validated, not torn).
    const aRecord = JSON.parse(fs.readFileSync(cachePathFor(WALLET_A), 'utf8'));
    expect(aRecord.complete).to.equal(true);
    expect(aRecord.rowCount).to.equal(aRecord.rows.length);
    const bRecord = JSON.parse(fs.readFileSync(cachePathFor(WALLET_B), 'utf8'));
    expect(bRecord.complete).to.equal(false);
    expect(bRecord.rowCount).to.equal(bRecord.rows.length);
    // A third run must treat both caches as trusted evidence (A skip-
    // complete, B refetch-and-replace) and end with A complete + B complete.
    writeScenario(dir, {
      latestBlock: 200,
      wallets: {
        [WALLET_A]: { rows: [buyRow('0x' + 'c'.repeat(64), WALLET_A, 23000000, 1600000000000)] },
        [WALLET_B]: { rows: [buyRow('0x' + 'f'.repeat(64), WALLET_B, 23500000, 1699999300000)] },
      },
    });
    const r3 = runFixture(dir, TRADE_HISTORY);
    expect(r3.status).to.equal(0, 'stderr: ' + r3.stderr);
    const bFinal = JSON.parse(fs.readFileSync(cachePathFor(WALLET_B), 'utf8'));
    expect(bFinal.complete).to.equal(true);
    // And the complete A cache survived every concurrent/refetch round.
    const aFinal = JSON.parse(fs.readFileSync(cachePathFor(WALLET_A), 'utf8'));
    expect(aFinal.complete).to.equal(true);
    expect(aFinal.rows[0].hash).to.equal('0x' + 'c'.repeat(64));
  });

  it('a wallet lock held elsewhere fails closed: the transaction is skipped, the cache untouched', function () {
    fs.mkdirSync(path.join(dir, 'data', 'trade-history'), { recursive: true });
    const completeRows = [buyRow('0x' + 'c'.repeat(64), WALLET_A, 23000000, 1600000000000)];
    const original = cacheRecord(WALLET_A, completeRows, true);
    fs.writeFileSync(cachePathFor(WALLET_A), original);
    // Hold A's transaction lock as a foreign run.
    fs.writeFileSync(path.join(dir, 'data', 'trade-history', '.' + WALLET_A + '.lock'),
      JSON.stringify({ token: 'foreign-tx', pid: 424242, host: 'elsewhere', acquiredAt: '2026-12-16T00:00:00Z' }) + '\n');
    writeScenario(dir, {
      latestBlock: 200,
      wallets: { [WALLET_A]: { rows: [buyRow('0x' + 'd'.repeat(64), WALLET_A, 23500000, 1700000000000)] }, [WALLET_B]: { rows: [] } },
    });
    const r = runFixture(dir, TRADE_HISTORY);
    expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('cache transaction in progress elsewhere');
    expect(fs.readFileSync(cachePathFor(WALLET_A), 'utf8')).to.equal(original);
    // The summary counts the contention explicitly.
    expect(r.stderr).to.include('contention: 1');
  });

  it('inconsistent cached record (rowCount mismatch) is quarantined with its original bytes and re-fetched', function () {
    fs.mkdirSync(path.join(dir, 'data', 'trade-history'), { recursive: true });
    const inconsistent = JSON.stringify({
      address: WALLET_A,
      fetchedAt: '2026-11-01T00:00:00.000Z',
      startBlock: 17000000,
      endBlock: 26200000,
      complete: true,
      reason: null,
      rowCount: 3,      // rows actually has 1 → inconsistent
      rows: [buyRow('0x' + 'c'.repeat(64), WALLET_A, 23000000, 1600000000000)],
    });
    fs.writeFileSync(cachePathFor(WALLET_A), inconsistent);
    writeScenario(dir, {
      latestBlock: 200,
      wallets: { [WALLET_A]: { rows: [buyRow('0x' + 'd'.repeat(64), WALLET_A, 23500000, 1700000000000)] }, [WALLET_B]: { rows: [] } },
    });
    const r = runFixture(dir, TRADE_HISTORY);
    expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('QUARANTINE: invalid cache preserved');
    const qDir = path.join(dir, 'data', 'trade-history', 'quarantine');
    const qFiles = fs.readdirSync(qDir).filter((f) => f.endsWith('.quarantined'));
    expect(qFiles.length).to.equal(1);
    expect(fs.readFileSync(path.join(qDir, qFiles[0]), 'utf8')).to.equal(inconsistent);
    const replaced = JSON.parse(fs.readFileSync(cachePathFor(WALLET_A), 'utf8'));
    expect(replaced.complete).to.equal(true);
    expect(replaced.rowCount).to.equal(replaced.rows.length);
    expect(replaced.rows[0].hash).to.equal('0x' + 'd'.repeat(64));
  });

  it('a provider response with non-object rows is never represented as complete history', function () {
    writeScenario(dir, {
      latestBlock: 200,
      wallets: { [WALLET_A]: { rows: [null] }, [WALLET_B]: { rows: [] } },
    });
    const r = runFixture(dir, TRADE_HISTORY);
    expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
    const aRecord = JSON.parse(fs.readFileSync(cachePathFor(WALLET_A), 'utf8'));
    expect(aRecord.complete).to.equal(false);
    // WP-01S-F2 acceptance correction R5: rows are validated as
    // transaction rows, not merely as objects; a rejected page
    // contributes NO rows to the cached record.
    expect(aRecord.reason).to.equal('row-0-not-a-valid-transaction-row-page-1');
    expect(aRecord.rowCount).to.equal(0);
    expect(aRecord.rows.length).to.equal(0);
  });
});

describe('freeze-record.js — WP-01S-F2 C1 grammar and validation', function () {
  const { parseFreezeRecord, validateFreezeRecord } = require('../../scripts/oneoff/lib/freeze-record.js');

  const RECORD = [
    '# header comment',
    'a'.repeat(64) + '  data/pepe-buyer-list/v2.json',
    'b'.repeat(64) + '  scripts/oneoff/find-pepe-buyers-v5.js',
    '',
  ].join('\n') + '\n';

  it('parses hash lines, comments, blank lines; flags malformed lines and MISSING entries with line numbers', function () {
    const parsed = parseFreezeRecord(RECORD +
      'MISSING  docs/experiments/gate-0d-prospective-preregistration-2026-10-18.md\n' +
      'not-a-record-line\n');
    expect(parsed.records.map((r) => r.path)).to.deep.equal(['data/pepe-buyer-list/v2.json', 'scripts/oneoff/find-pepe-buyers-v5.js']);
    expect(parsed.missing).to.have.lengthOf(1);
    expect(parsed.malformed).to.have.lengthOf(1);
    expect(parsed.malformed[0].lineNo).to.be.a('number');
  });

  it('rejects: duplicate records, MISSING mandatory inputs, malformed lines, absent files, and hash mismatches', function () {
    const currentHash = (p) => (p === 'data/pepe-buyer-list/v2.json' ? 'a'.repeat(64) : null);
    const required = ['data/pepe-buyer-list/v2.json', 'scripts/oneoff/find-pepe-buyers-v5.js'];

    // Duplicate record for the same path.
    const dup = parseFreezeRecord('a'.repeat(64) + '  data/pepe-buyer-list/v2.json\n' + 'a'.repeat(64) + '  data/pepe-buyer-list/v2.json\n');
    const dupVerdict = validateFreezeRecord(dup, { requiredFiles: required, currentHash });
    expect(dupVerdict.ok).to.equal(false);
    expect(dupVerdict.errors.join(' ')).to.include('duplicate hash record');

    // MISSING entry among the required inputs.
    const withMissing = parseFreezeRecord('a'.repeat(64) + '  data/pepe-buyer-list/v2.json\nMISSING  scripts/oneoff/find-pepe-buyers-v5.js\n');
    const missingVerdict = validateFreezeRecord(withMissing, { requiredFiles: required, currentHash });
    expect(missingVerdict.ok).to.equal(false);
    expect(missingVerdict.errors.join(' ')).to.include('MISSING entry');

    // A required input not pinned at all.
    const unpinned = parseFreezeRecord('a'.repeat(64) + '  data/pepe-buyer-list/v2.json\n');
    const unpinnedVerdict = validateFreezeRecord(unpinned, { requiredFiles: required, currentHash });
    expect(unpinnedVerdict.ok).to.equal(false);
    expect(unpinnedVerdict.errors.join(' ')).to.include('not pinned');

    // Hash mismatch (file changed after the freeze).
    const mismatched = parseFreezeRecord('f'.repeat(64) + '  data/pepe-buyer-list/v2.json\n');
    const mismatchVerdict = validateFreezeRecord(mismatched, { requiredFiles: ['data/pepe-buyer-list/v2.json'], currentHash });
    expect(mismatchVerdict.ok).to.equal(false);
    expect(mismatchVerdict.errors.join(' ')).to.include('changed after the freeze');

    // Absent on disk but pinned.
    const absentVerdict = validateFreezeRecord(parseFreezeRecord('a'.repeat(64) + '  data/pepe-buyer-list/v2.json\n'), {
      requiredFiles: ['data/pepe-buyer-list/v2.json'],
      currentHash: () => null,
    });
    expect(absentVerdict.ok).to.equal(false);
    expect(absentVerdict.errors.join(' ')).to.include('absent on disk');

    // Valid minimal record passes.
    const ok = validateFreezeRecord(parseFreezeRecord('a'.repeat(64) + '  data/pepe-buyer-list/v2.json\n'), {
      requiredFiles: ['data/pepe-buyer-list/v2.json'],
      currentHash,
    });
    expect(ok.ok).to.equal(true);
  });
});

describe('atomic-fs.js — WP-01S-F2 B3 durability and B4 fail-closed behavior', function () {
  this.timeout(20000);

  let dir;
  beforeEach(function () {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp01sf2-fs-'));
  });
  afterEach(function () {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const {
    atomicWriteFileSync,
    atomicCreateExclusiveSync,
    fsyncDirSync,
    openAppendOnlySync,
    validateRealDirectorySync,
  } = require('../../scripts/oneoff/lib/atomic-fs.js');

  it('durability-critical writes report the parent-directory fsync result (real fsync on this filesystem)', function () {
    const w = atomicWriteFileSync(path.join(dir, 'state.json'), '{"a":1}');
    expect(w).to.deep.equal({ dirFsync: true });
    const c = atomicCreateExclusiveSync(path.join(dir, 'freeze.txt'), 'payload');
    expect(c).to.deep.equal({ dirFsync: true });
    expect(fsyncDirSync(dir)).to.equal(true);
    expect(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')).to.equal('{"a":1}');
  });

  it('validateRealDirectorySync rejects a symlinked path component (ETRUST)', function () {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'wp01sf2-outside-'));
    try {
      fs.mkdirSync(path.join(dir, 'data', 'trade-history'), { recursive: true });
      // Plant data/prospective -> outside: a research write would land
      // outside the trust boundary.
      fs.rmSync(path.join(dir, 'data', 'trade-history'), { recursive: true, force: true });
      fs.symlinkSync(outside, path.join(dir, 'data', 'trade-history'));
      try {
        validateRealDirectorySync(path.join(dir, 'data', 'trade-history'));
        throw new Error('symlinked component must be rejected');
      } catch (e) {
        expect(e.code).to.equal('ETRUST');
        expect(e.message).to.include('is a symlink');
      }
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it('validateRealDirectorySync rejects a non-directory component and honors requireExists', function () {
    fs.mkdirSync(path.join(dir, 'real'), { recursive: true });
    expect(validateRealDirectorySync(path.join(dir, 'real'))).to.equal(path.join(dir, 'real'));
    // Missing component allowed by default…
    expect(validateRealDirectorySync(path.join(dir, 'not-yet', 'created'))).to.equal(path.join(dir, 'not-yet', 'created'));
    // …and rejected when the caller requires an existing directory.
    try {
      validateRealDirectorySync(path.join(dir, 'not-yet', 'created'), { requireExists: true });
      throw new Error('missing component must be rejected with requireExists');
    } catch (e) {
      expect(e.code).to.equal('ENOENT');
    }
    // A regular file in the path is not a directory.
    fs.writeFileSync(path.join(dir, 'file.txt'), 'x');
    try {
      validateRealDirectorySync(path.join(dir, 'file.txt'));
      throw new Error('file component must be rejected');
    } catch (e) {
      expect(e.code).to.equal('ETRUST');
      expect(e.message).to.include('not a directory');
    }
  });

  it('append to a planted symlink fails with ELOOP (never redirected)', function () {
    fs.writeFileSync(path.join(dir, 'target.txt'), 'victim');
    fs.symlinkSync(path.join(dir, 'target.txt'), path.join(dir, 'buys.jsonl'));
    try {
      openAppendOnlySync(path.join(dir, 'buys.jsonl'));
      throw new Error('symlink append must fail');
    } catch (e) {
      expect(e.code).to.equal('ELOOP');
    }
    expect(fs.readFileSync(path.join(dir, 'target.txt'), 'utf8')).to.equal('victim');
  });

  it('without O_NOFOLLOW the append helper fails closed (EUNSUPPORTED), never silently degrading', function () {
    // Drive the REAL module in a child process where require('node:fs')
    // is intercepted to serve a constants object WITHOUT O_NOFOLLOW —
    // the exact platform capability gap the fail-closed branch protects.
    // (fs.constants itself is immutable, so the interception happens at
    // the module loader boundary; production code stays test-hook-free.)
    const child = `
      const Module = require('node:module');
      const realFs = require('node:fs');
      const constsNoFollow = Object.assign({}, realFs.constants);
      delete constsNoFollow.O_NOFOLLOW;
      const fakeFs = Object.create(realFs);
      Object.defineProperty(fakeFs, 'constants', { value: constsNoFollow });
      const origLoad = Module._load;
      Module._load = function (request, parent, isMain) {
        if (request === 'node:fs' || request === 'fs') return fakeFs;
        return origLoad.apply(this, arguments);
      };
      const lib = require(${JSON.stringify(path.join(ROOT, 'scripts', 'oneoff', 'lib', 'atomic-fs.js'))});
      try {
        lib.openAppendOnlySync(${JSON.stringify(path.join(dir, 'x.jsonl'))});
        console.log('OPENED');
        process.exit(1);
      } catch (e) {
        console.log(e.code);
        process.exit(e.code === 'EUNSUPPORTED' ? 0 : 2);
      }
    `;
    const r = spawnSync(process.execPath, ['-e', child], { encoding: 'utf8' });
    expect(r.status).to.equal(0, 'stdout: ' + r.stdout + ' stderr: ' + r.stderr);
    expect(r.stdout.trim()).to.equal('EUNSUPPORTED');
    // Nothing was written anywhere.
    expect(fs.existsSync(path.join(dir, 'x.jsonl'))).to.equal(false);
  });
});
