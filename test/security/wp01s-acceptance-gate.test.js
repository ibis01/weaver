'use strict';

/**
 * WP-01S FINAL ACCEPTANCE GATE CLOSURE — regression tests for the two
 * residual defects independently reproduced against the published
 * implementation (baseline 5ac144295f78d70a28f103899552173a59771c10),
 * after the WP-01S final semantic integrity closure (S1–S5).
 *
 * Both defects were REPRODUCED against the REAL production entry point
 * (child processes in fixture repositories with mocked provider
 * responses — the established harness conventions of
 * wp01s-final-integrity.test.js / wp01sf2-collectors.test.js) BEFORE
 * the fix; each negative below flips to the contracted fail-closed
 * outcome post-fix. Committed research datasets are only READ, never
 * modified; no network calls are made.
 *
 * Defects and the observable contract each test pins:
 *
 *   A1 journal recovery evidence-loss protection
 *      (prospective-collect.js) — the interrupted-run reconciliation
 *      protected only the journal's PRE-RUN counter. In a post-commit
 *      interrupted run (state write landed, journal removal lost) the
 *      LATEST committed counter exceeds the pre-run snapshot; when the
 *      evidence file is then lost or reduced, reconciliation lowered
 *      the committed counter to the evidence count, retained the
 *      advanced cursor, removed the journal and reported success.
 *      Contract: the protection floor is MAX(pre-run snapshot, latest
 *      committed counter) — evidence below EITHER is historical
 *      evidence loss (exit 2, `historical-evidence-loss` quarantine
 *      receipt naming both counters, committed state left untouched,
 *      journal preserved, explicit diagnostic). Both legitimate
 *      recoveries are pinned as positive controls: the pre-commit
 *      crash (appends landed, state write did not) and the post-commit
 *      crash (state write landed, journal removal lost, evidence
 *      intact).
 *
 *   A2 prospective provider request binding (prospective-collect.js) —
 *      the S1 row validation checked structure and token but not the
 *      REQUEST a page answers: a structurally valid matching buy from
 *      block 999 received during a scan of [101..200] was persisted as
 *      an observation while the run reported success (exit 0, cursor
 *      advanced). Contract: every provider row must be validated
 *      against the requested wallet (from or to), the requested token
 *      and the INCLUSIVE requested block range [fromBlock..toBlock];
 *      block and timestamp values must be safely representable before
 *      numeric conversion (the derived millisecond timestamp too).
 *      Rows below or above the requested range, unrelated-wallet rows
 *      and unsafe-numeric rows are provider errors: exit 4, cursor
 *      unchanged, no observation written. The frozen attribution
 *      predicate (to=buyer, from=PAIR, contractAddress=PEPE) and valid
 *      non-buy transfer behavior are pinned unchanged.
 */

const { expect } = require('chai');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const COLLECTOR = path.join(ROOT, 'scripts', 'oneoff', 'prospective-collect.js');

const PEPE = '0x6982508145454ce325ddbe47a25d4ec3d2311933';
const PAIR = '0xa43fe16908251ee70ef74718545e4fe6c5ccec9f';
const STRANGER = '0x' + 'd'.repeat(40);

const WALLET_A = '0x' + 'a'.repeat(40);
const WALLET_B = '0x' + 'b'.repeat(40);

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

// A structurally valid matching buy row. Block numbers must be passed
// EXPLICITLY for the collector scan (the requested range is per-run),
// so the default here is inside the [101..200] fixture scan range.
function goodRow(overrides = {}) {
  return Object.assign({
    to: WALLET_A, from: PAIR, contractAddress: PEPE,
    timeStamp: '1699999500',
    hash: '0x' + '2'.repeat(64),
    blockNumber: '150',
    value: '1000000000',
  }, overrides);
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
  '    const w = (scenario.wallets || {})[addr];',
  '    if (!w) return respond({ status: "1", result: [] });',
  '    if (w.omitResult) return respond({ status: "1", message: w.message || "" });',
  '    if (w.status) return respond({ status: w.status, message: w.message || "", result: w.rows || [] });',
  '    return respond({ status: "1", result: w.rows || [] });',
  '  }',
  '  return respond({ status: "0", message: "unknown module" });',
  '};',
].join('\n');

function makeCollectorFixture({ state, buysBytes, journal, buyers } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp01s-gate-'));
  const fixtureBuyers = buyers || [{ address: WALLET_A }, { address: WALLET_B }];
  fs.mkdirSync(path.join(dir, 'data', 'pepe-buyer-list'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'data', 'pepe-buyer-list', 'v2.json'),
    JSON.stringify({ generatedAt: '2026-10-18T00:00:00Z', buyers: fixtureBuyers }, null, 2));
  for (const rel of FREEZE_REQUIRED.slice(1)) {
    const dst = path.join(dir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(ROOT, rel), dst);
  }
  const pdir = path.join(dir, 'data', 'prospective');
  fs.mkdirSync(pdir, { recursive: true });
  if (state !== undefined) fs.writeFileSync(path.join(pdir, 'state.json'), JSON.stringify(state, null, 2));
  if (buysBytes !== undefined) fs.writeFileSync(path.join(pdir, 'buys.jsonl'), buysBytes);
  if (journal !== undefined) fs.writeFileSync(path.join(pdir, 'journal.json'), JSON.stringify(journal, null, 2) + '\n');
  // Self-consistent freeze record over the fixture's own bytes.
  const lines = ['# Gate 0d freeze', '# Freeze date: 2026-10-18T00:00:00Z', ''];
  for (const rel of FREEZE_REQUIRED) {
    lines.push(sha256Hex(fs.readFileSync(path.join(dir, rel))) + '  ' + rel);
  }
  fs.writeFileSync(path.join(pdir, 'freeze-hashes.txt'), lines.join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'mock-fetch.js'), MOCK_FETCH_STUB);
  return dir;
}

function writeScenario(dir, scenario) {
  fs.writeFileSync(path.join(dir, 'mock-scenario.json'), JSON.stringify(scenario));
}

function runCollector(dir) {
  const bootstrap =
    'require(' + JSON.stringify(path.join(dir, 'mock-fetch.js')) + ');' +
    'require(' + JSON.stringify(COLLECTOR) + ');';
  return spawnSync(process.execPath, ['-e', bootstrap], {
    cwd: dir, encoding: 'utf8',
    env: Object.assign({}, process.env, {
      BLOCKSCOUT_API_KEY: 'test-key',
      MOCK_SCENARIO: path.join(dir, 'mock-scenario.json'),
    }),
  });
}

function readJson(dir, rel) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8')); } catch (e) { return null; }
}

function evidenceLines(dir) {
  try {
    return fs.readFileSync(path.join(dir, 'data', 'prospective', 'buys.jsonl'), 'utf8')
      .split('\n').filter((l) => l.trim() !== '');
  } catch (e) { return []; }
}

function quarantineEntries(dir, kind) {
  try {
    return fs.readdirSync(path.join(dir, 'data', 'prospective', 'quarantine'))
      .filter((f) => f.startsWith(kind) && f.endsWith('.quarantined'));
  } catch (e) { return []; }
}

function quarantineMeta(dir, kind) {
  const entries = quarantineEntries(dir, kind);
  if (entries.length === 0) return null;
  return JSON.parse(fs.readFileSync(
    path.join(dir, 'data', 'prospective', 'quarantine', entries[0].replace('.quarantined', '.meta.json')), 'utf8'));
}

// Fixture state: freeze block 100; the scan range is always
// [last_scanned_block + 1 .. latestBlock].
const STATE = (committed, cursor) => ({
  freeze_block: 100, freeze_date: '2026-10-18T00:00:00Z',
  last_scanned_block: cursor, first_run_at: '2026-10-18T01:00:00Z',
  buys_collected: committed, last_run_at: '2026-11-01T00:00:00Z',
  last_run_partial: false, last_run_errors: 0,
});

const JOURNAL = (snapshotCursor, snapshotCounter, toBlock, runId) => ({
  schema: 'weaver-collect-journal/v1', runId: runId || 'gate.abc',
  openedAt: '2026-11-01T01:00:00Z',
  fromBlock: snapshotCursor + 1, toBlock: toBlock,
  stateBefore: { last_scanned_block: snapshotCursor, buys_collected: snapshotCounter },
  status: 'open',
});

const EMPTY_PROVIDER = { latestBlock: 200, wallets: { [WALLET_A]: { rows: [] }, [WALLET_B]: { rows: [] } } };

// ────────────────────────────────────────────────────────────────────
// A1 — journal recovery evidence-loss protection
// ────────────────────────────────────────────────────────────────────

describe('WP-01S acceptance gate A1 — journal recovery evidence-loss protection (prospective-collect.js)', function () {
  this.timeout(60000);
  let dir;
  afterEach(function () { if (dir) fs.rmSync(dir, { recursive: true, force: true }); dir = null; });

  it('the reproduced defect: post-commit interrupted run (latest committed counter 3, pre-run snapshot 0, cursor at toBlock) with buys.jsonl ABSENT fails closed — exit 2, committed state unchanged, journal preserved, explicit diagnostic', function () {
    dir = makeCollectorFixture({
      state: STATE(3, 200),
      journal: JOURNAL(100, 0, 200, 'postcommit.lost'),
    }); // buys.jsonl absent
    writeScenario(dir, EMPTY_PROVIDER);
    const r = runCollector(dir);
    expect(r.status).to.equal(2, 'stderr: ' + r.stderr);
    // Explicit evidence-loss diagnostic naming BOTH counters.
    expect(r.stderr).to.include('HISTORICAL EVIDENCE LOSS');
    expect(r.stderr).to.include('not a safe interrupted-run recovery');
    expect(r.stderr).to.include('latest committed counter is 3 observation(s)');
    expect(r.stderr).to.include('pre-run snapshot commits 0');
    expect(r.stderr).to.include('OUTCOME: invalid-research-state exit=2');
    // The committed state is UNCHANGED: counter 3 and cursor 200 stand.
    const st = readJson(dir, 'data/prospective/state.json');
    expect(st.buys_collected).to.equal(3);
    expect(st.last_scanned_block).to.equal(200);
    expect(st.last_run_reconciliation).to.equal(undefined);
    // The journal is preserved (reconciliation failed closed).
    expect(fs.existsSync(path.join(dir, 'data', 'prospective', 'journal.json'))).to.equal(true);
    // Quarantine receipt names both committed counters.
    expect(quarantineEntries(dir, 'historical-evidence-loss').length).to.equal(1);
    const meta = quarantineMeta(dir, 'historical-evidence-loss');
    expect(meta.phase).to.equal('interrupted-run-reconciliation');
    expect(meta.committedLatestCounter).to.equal(3);
    expect(meta.committedPreRunCounter).to.equal(0);
    expect(meta.committedCounter).to.equal(3);
    expect(meta.evidenceCount).to.equal(0);
    expect(meta.evidenceExisted).to.equal(false);
  });

  it('post-commit interrupted run with evidence REDUCED below the latest committed counter (3) is evidence loss: exit 2, counter NOT lowered', function () {
    dir = makeCollectorFixture({
      state: STATE(3, 200),
      buysBytes: observation(WALLET_A, '0x' + '1'.repeat(64), 105, 1699999000000) + '\n' +
                observation(WALLET_B, '0x' + '3'.repeat(64), 130, 1699999700000) + '\n',
      journal: JOURNAL(100, 0, 200, 'postcommit.reduced'),
    });
    writeScenario(dir, EMPTY_PROVIDER);
    const r = runCollector(dir);
    expect(r.status).to.equal(2, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('HISTORICAL EVIDENCE LOSS');
    expect(r.stderr).to.include('reduced to 2 record(s)');
    const st = readJson(dir, 'data/prospective/state.json');
    expect(st.buys_collected).to.equal(3);
    expect(st.last_scanned_block).to.equal(200);
    expect(fs.existsSync(path.join(dir, 'data', 'prospective', 'journal.json'))).to.equal(true);
    const meta = quarantineMeta(dir, 'historical-evidence-loss');
    expect(meta.committedLatestCounter).to.equal(3);
    expect(meta.committedPreRunCounter).to.equal(0);
    expect(meta.evidenceCount).to.equal(2);
  });

  it('the journal floor is still protected when it exceeds the latest committed counter: exit 2', function () {
    // state counter 3 (externally rolled back), pre-run snapshot 5,
    // evidence 4 — evidence is below the snapshot floor: loss.
    dir = makeCollectorFixture({
      state: STATE(3, 200),
      buysBytes: observation(WALLET_A, '0x' + '1'.repeat(64), 105, 1699999000000) + '\n' +
                observation(WALLET_B, '0x' + '3'.repeat(64), 130, 1699999700000) + '\n' +
                observation(WALLET_A, '0x' + '4'.repeat(64), 150, 1699999800000) + '\n' +
                observation(WALLET_B, '0x' + '5'.repeat(64), 160, 1699999900000) + '\n',
      journal: JOURNAL(100, 5, 200, 'snapshot.floor'),
    });
    writeScenario(dir, EMPTY_PROVIDER);
    const r = runCollector(dir);
    expect(r.status).to.equal(2, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('HISTORICAL EVIDENCE LOSS');
    expect(r.stderr).to.include('reduced to 4 record(s)');
    const meta = quarantineMeta(dir, 'historical-evidence-loss');
    expect(meta.committedLatestCounter).to.equal(3);
    expect(meta.committedPreRunCounter).to.equal(5);
    expect(meta.committedCounter).to.equal(5);
  });

  it('POSITIVE CONTROL: legitimate PRE-COMMIT crash recovery still reconciles (appends landed, state write did not)', function () {
    // state counter 0, cursor 100, pre-run snapshot {100, 0}; three
    // appends landed before the crash: evidence (3) is at or ahead of
    // the floor (0) — safe recovery, counter recomputed UPWARD, cursor
    // stays at its legal post-crash position, run completes.
    dir = makeCollectorFixture({
      state: STATE(0, 100),
      buysBytes: observation(WALLET_A, '0x' + '1'.repeat(64), 105, 1699999000000) + '\n' +
                observation(WALLET_B, '0x' + '3'.repeat(64), 130, 1699999700000) + '\n' +
                observation(WALLET_A, '0x' + '4'.repeat(64), 150, 1699999800000) + '\n',
      journal: JOURNAL(100, 0, 200, 'precommit.ok'),
    });
    writeScenario(dir, EMPTY_PROVIDER);
    const r = runCollector(dir);
    expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('safe interrupted-run recovery');
    expect(r.stderr).to.include('OUTCOME: complete-success exit=0');
    const st = readJson(dir, 'data/prospective/state.json');
    // Counter recomputed from evidence — never lowered to the snapshot.
    expect(st.buys_collected).to.equal(3);
    expect(st.last_run_reconciliation.journalRunId).to.equal('precommit.ok');
    expect(st.last_run_reconciliation.counterAfter).to.equal(3);
    // Journal consumed after the reconciled state was persisted.
    expect(fs.existsSync(path.join(dir, 'data', 'prospective', 'journal.json'))).to.equal(false);
  });

  it('POSITIVE CONTROL: legitimate POST-COMMIT crash recovery still reconciles (state write landed, journal removal lost, evidence intact)', function () {
    // state counter 3, cursor 200 == journal.toBlock, pre-run snapshot
    // {100, 0}; evidence holds the 3 committed records — evidence (3)
    // is at the floor MAX(0, 3) = 3: safe recovery, cursor accepted,
    // counter untouched, journal removed after the state persist.
    dir = makeCollectorFixture({
      state: STATE(3, 200),
      buysBytes: observation(WALLET_A, '0x' + '1'.repeat(64), 105, 1699999000000) + '\n' +
                observation(WALLET_B, '0x' + '3'.repeat(64), 130, 1699999700000) + '\n' +
                observation(WALLET_A, '0x' + '4'.repeat(64), 150, 1699999800000) + '\n',
      journal: JOURNAL(100, 0, 200, 'postcommit.ok'),
    });
    writeScenario(dir, EMPTY_PROVIDER);
    const r = runCollector(dir);
    expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('accepting cursor, recomputing counter');
    expect(r.stderr).to.include('OUTCOME: no-new-blocks exit=0');
    const st = readJson(dir, 'data/prospective/state.json');
    expect(st.buys_collected).to.equal(3);
    expect(st.last_scanned_block).to.equal(200);
    expect(st.last_run_reconciliation.journalRunId).to.equal('postcommit.ok');
    expect(st.last_run_reconciliation.counterWasConsistent).to.equal(true);
    expect(fs.existsSync(path.join(dir, 'data', 'prospective', 'journal.json'))).to.equal(false);
  });
});

// ────────────────────────────────────────────────────────────────────
// A2 — prospective provider request binding
// ────────────────────────────────────────────────────────────────────

describe('WP-01S acceptance gate A2 — provider request binding (prospective-collect.js)', function () {
  this.timeout(60000);
  let dir;
  afterEach(function () { if (dir) fs.rmSync(dir, { recursive: true, force: true }); dir = null; });

  function runWithRows(rows) {
    dir = makeCollectorFixture({ state: STATE(0, 100) }); // scan [101..200]
    writeScenario(dir, { latestBlock: 200, wallets: { [WALLET_A]: { rows }, [WALLET_B]: { rows: [] } } });
    const r = runCollector(dir);
    const st = readJson(dir, 'data/prospective/state.json');
    return { r, st, evidence: evidenceLines(dir) };
  }

  it('the reproduced defect: a matching buy from block 999 received while scanning [101..200] is never collected — exit 4, cursor unchanged, no observation written', function () {
    const { r, st, evidence } = runWithRows([goodRow({ blockNumber: '999' })]);
    expect(r.status).to.equal(4, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('row-0-above-requested-block-range-page-1');
    expect(r.stderr).to.include('OUTCOME: partial-provider-failure exit=4');
    // The cursor NEVER advances past the unconfirmed range.
    expect(st.last_scanned_block).to.equal(100);
    expect(st.last_run_partial).to.equal(true);
    // No out-of-range observation reaches the evidence file.
    expect(evidence.length).to.equal(0);
  });

  it('a matching buy BELOW the requested range (block 99 during a scan of [101..200]) is rejected: exit 4', function () {
    const { r, st, evidence } = runWithRows([goodRow({ blockNumber: '99' })]);
    expect(r.status).to.equal(4, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('row-0-below-requested-block-range-page-1');
    expect(st.last_scanned_block).to.equal(100);
    expect(evidence.length).to.equal(0);
  });

  it('a provider row UNRELATED to the requested wallet is rejected: exit 4', function () {
    const { r, st, evidence } = runWithRows([goodRow({ from: STRANGER, to: STRANGER, hash: '0x' + '6'.repeat(64) })]);
    expect(r.status).to.equal(4, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('row-0-unrelated-to-requested-wallet-page-1');
    expect(st.last_scanned_block).to.equal(100);
    expect(evidence.length).to.equal(0);
  });

  it('a block number that is NOT safely representable (beyond Number.MAX_SAFE_INTEGER) is rejected BEFORE numeric conversion: exit 4', function () {
    const { r, st, evidence } = runWithRows([goodRow({ blockNumber: '99999999999999999999999' })]);
    expect(r.status).to.equal(4, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('row-0-invalid-block-number-page-1');
    expect(st.last_scanned_block).to.equal(100);
    expect(evidence.length).to.equal(0);
  });

  it('a timestamp that is NOT safely representable is rejected: exit 4', function () {
    const { r, st, evidence } = runWithRows([goodRow({ timeStamp: '99999999999999999999999' })]);
    expect(r.status).to.equal(4, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('row-0-invalid-timestamp-page-1');
    expect(evidence.length).to.equal(0);
  });

  it('a timestamp that is safe alone but whose DERIVED millisecond value is not representable is rejected: exit 4', function () {
    // 9007199254740990 s is a safe integer, but *1000 (the persisted
    // millisecond timestamp) is not — rejected before conversion.
    const { r, st, evidence } = runWithRows([goodRow({ timeStamp: '9007199254740990' })]);
    expect(r.status).to.equal(4, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('row-0-invalid-timestamp-page-1');
    expect(st.last_scanned_block).to.equal(100);
    expect(evidence.length).to.equal(0);
  });

  it('an out-of-range row anywhere in a page fails the WHOLE page even when in-range rows precede it', function () {
    const { r, st, evidence } = runWithRows([
      goodRow({ blockNumber: '150' }),
      goodRow({ blockNumber: '999', hash: '0x' + '9'.repeat(64) }),
    ]);
    expect(r.status).to.equal(4, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('row-1-above-requested-block-range-page-1');
    expect(st.last_scanned_block).to.equal(100);
    expect(evidence.length).to.equal(0);
  });

  it('POSITIVE CONTROL: the requested range is INCLUSIVE — buys at both edges (fromBlock and toBlock) are collected and the cursor advances', function () {
    const { r, st, evidence } = runWithRows([
      goodRow({ blockNumber: '101', hash: '0x' + '7'.repeat(64) }),
      goodRow({ blockNumber: '200', hash: '0x' + '8'.repeat(64) }),
    ]);
    expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('OUTCOME: complete-success exit=0');
    expect(st.last_scanned_block).to.equal(200);
    expect(st.buys_collected).to.equal(2);
    expect(evidence.length).to.equal(2);
    expect(JSON.parse(evidence[0]).blockNumber).to.equal(101);
    expect(JSON.parse(evidence[1]).blockNumber).to.equal(200);
  });

  it('POSITIVE CONTROL: a wallet-associated NON-BUY transfer (outgoing, from=wallet) is confirmed coverage and NOT recorded — frozen attribution predicate and valid non-buy transfer behavior unchanged', function () {
    const { r, st, evidence } = runWithRows([
      goodRow({ blockNumber: '150' }),                                     // buy: recorded
      goodRow({ blockNumber: '151', hash: '0x' + 'a'.repeat(64), from: WALLET_A, to: PAIR }),   // outgoing transfer: coverage, not a buy
      goodRow({ blockNumber: '152', hash: '0x' + 'b'.repeat(64), from: STRANGER, to: WALLET_A }), // incoming from elsewhere: coverage, not a buy
    ]);
    expect(r.status).to.equal(0, 'stderr: ' + r.stderr);
    expect(r.stderr).to.include('OUTCOME: complete-success exit=0');
    expect(st.last_scanned_block).to.equal(200);
    // Only the attribution-predicate buy (to=wallet, from=PAIR) is recorded.
    expect(st.buys_collected).to.equal(1);
    expect(evidence.length).to.equal(1);
    const rec = JSON.parse(evidence[0]);
    expect(rec.txHash).to.equal('0x' + '2'.repeat(64));
    expect(rec.blockNumber).to.equal(150);
  });

  it('the frozen attribution predicate is byte-identical in the production source', function () {
    const src = fs.readFileSync(COLLECTOR, 'utf8');
    expect(src).to.include('if (lower(r.to) !== addr) continue;');
    expect(src).to.include('if (lower(r.from) !== PAIR) continue;');
    expect(src).to.include('if (lower(r.contractAddress) !== PEPE) continue;');
    // The A1 floor is the MAX of both committed counters.
    expect(src).to.include('Math.max(committedBefore, committedLatest)');
    // The A2 binding validator is wired into the page classifier.
    expect(src).to.include('providerRowBindingFailureReason(d.result[i], wallet, fromBlock, toBlock)');
  });
});
