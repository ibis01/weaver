'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const CONFIG_PATH = path.resolve(__dirname, '../../docs/bd-07-proof/proof-config.json');
const CONFIG = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));

const TOPICS = Object.freeze({
  V2_PAIR_CREATED: '0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9',
  V3_POOL_CREATED: '0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118',
  V2_SWAP: '0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822',
  V3_SWAP: '0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67'
});

function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }

function hexToBigInt(h) { return BigInt(h); }
function word(data, i) {
  const start = 2 + i * 64;
  const hex = data.slice(start, start + 64);
  if (hex.length !== 64) throw new Error('malformed-abi-word');
  return hex;
}
function addressWord(h) { return '0x' + h.slice(-40).toLowerCase(); }
function signed256(h) {
  const n = BigInt('0x' + h);
  return n >= (1n << 255n) ? n - (1n << 256n) : n;
}
function signed24(h) {
  const n = Number(BigInt('0x' + h));
  const v = n & 0xffffff;
  return v >= 0x800000 ? v - 0x1000000 : v;
}
function canonicalJson(obj) {
  return JSON.stringify(obj, Object.keys(obj).sort());
}
function sha256Text(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}
function normalizeLog(log) {
  return {
    chainId: CONFIG.chainId,
    blockNumber: Number(BigInt(log.blockNumber)),
    blockHash: log.blockHash.toLowerCase(),
    transactionHash: log.transactionHash.toLowerCase(),
    transactionIndex: Number(BigInt(log.transactionIndex)),
    logIndex: Number(BigInt(log.logIndex)),
    address: log.address.toLowerCase(),
    topics: (log.topics || []).map(x => x.toLowerCase()),
    data: log.data.toLowerCase()
  };
}

function eventOrder(a, b) {
  return a.blockNumber - b.blockNumber ||
    a.transactionIndex - b.transactionIndex ||
    a.logIndex - b.logIndex ||
    a.transactionHash.localeCompare(b.transactionHash);
}

class BudgetRpc {
  constructor(url, budget) {
    this.url = url;
    this.budget = budget;
    this.calls = 0;
    this.retries = 0;
    this.failures = [];
  }
  async call(method, params, telemetry = {}) {
    if (this.calls >= this.budget) {
      const e = new Error('request-budget-exhausted');
      e.code = 'BUDGET_EXHAUSTED';
      throw e;
    }
    this.calls++;
    const started = Date.now();
    try {
      const response = await fetch(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: this.calls, jsonrpc: '2.0', method, params })
      });
      const text = await response.text();
      let payload;
      try { payload = JSON.parse(text); } catch {
        throw Object.assign(new Error('MALFORMED_RESPONSE'), { code: 'MALFORMED_RESPONSE' });
      }
      if (!response.ok) {
        throw Object.assign(new Error('HTTP_' + response.status), { code: response.status === 429 ? 'RATE_LIMITED' : 'PROVIDER_FAILURE' });
      }
      if (payload.error) {
        const msg = String(payload.error.message || 'rpc-error');
        const code = /limit|range|too many/i.test(msg) ? 'RANGE_OVER_LIMIT' : 'PROVIDER_FAILURE';
        throw Object.assign(new Error(msg), { code });
      }
      return payload.result;
    } catch (e) {
      this.failures.push({
        method,
        code: e.code || 'PROVIDER_FAILURE',
        message: e.message,
        elapsedMs: Date.now() - started,
        ...telemetry
      });
      throw e;
    }
  }
}

async function adaptiveLogs(rpc, filter, report, depth = 0) {
  try {
    const result = await rpc.call('eth_getLogs', [filter]);
    if (!Array.isArray(result)) throw Object.assign(new Error('malformed-log-array'), {code:'MALFORMED_RESPONSE'});
    report.rangesAttempted++;
    report.rangesSucceeded++;
    return result.map(normalizeLog);
  } catch (e) {
    const from = Number(BigInt(filter.fromBlock));
    const to = Number(BigInt(filter.toBlock));
    if (from >= to || depth >= 16) {
      report.rangesAttempted++;
      report.rangesFailed.push({ from, to, reason: e.code || 'PROVIDER_FAILURE' });
      return [];
    }
    const mid = Math.floor((from + to) / 2);
    const left = await adaptiveLogs(rpc, {...filter, fromBlock: '0x' + from.toString(16), toBlock: '0x' + mid.toString(16)}, report, depth + 1);
    const right = await adaptiveLogs(rpc, {...filter, fromBlock: '0x' + (mid + 1).toString(16), toBlock: '0x' + to.toString(16)}, report, depth + 1);
    return [...left, ...right];
  }
}

function decodeDiscovery(log, version) {
  const n = normalizeLog(log);
  if (version === 'v2') {
    if (n.topics.length < 3 || n.data.length < 2 + 64 * 2) throw new Error('malformed-v2-pair-created');
    return {
      chainId: CONFIG.chainId,
      factoryAddress: n.address,
      creationBlock: n.blockNumber,
      creationBlockHash: n.blockHash,
      transactionHash: n.transactionHash,
      logIndex: n.logIndex,
      poolAddress: addressWord(word(n.data, 0)),
      token0: addressWord(n.topics[1]),
      token1: addressWord(n.topics[2]),
      feeTierOrNull: null,
      protocolVersion: 'v2'
    };
  }
  if (n.topics.length < 4 || n.data.length < 2 + 64 * 2) throw new Error('malformed-v3-pool-created');
  return {
    chainId: CONFIG.chainId,
    factoryAddress: n.address,
    creationBlock: n.blockNumber,
    creationBlockHash: n.blockHash,
    transactionHash: n.transactionHash,
    logIndex: n.logIndex,
    poolAddress: addressWord(word(n.data, 1)),
    token0: addressWord(n.topics[1]),
    token1: addressWord(n.topics[2]),
    feeTierOrNull: Number(hexToBigInt(n.topics[3])),
    protocolVersion: 'v3'
  };
}

function decodeSwap(log, pool, version) {
  const n = normalizeLog(log);
  const base = {
    chainId: CONFIG.chainId,
    blockNumber: n.blockNumber,
    blockHash: n.blockHash,
    transactionHash: n.transactionHash,
    transactionIndex: n.transactionIndex,
    logIndex: n.logIndex,
    poolAddress: n.address,
    token0: pool.token0,
    token1: pool.token1,
    sender: addressWord(n.topics[1]),
    recipient: addressWord(n.topics[2]),
    sourceFactory: pool.factoryAddress,
    protocolVersion: version
  };
  if (version === 'v2') {
    if (n.data.length < 2 + 64 * 4) throw new Error('malformed-v2-swap');
    return {...base, amount0In: hexToBigInt(word(n.data,0)).toString(), amount1In: hexToBigInt(word(n.data,1)).toString(), amount0Out: hexToBigInt(word(n.data,2)).toString(), amount1Out: hexToBigInt(word(n.data,3)).toString()};
  }
  if (n.data.length < 2 + 64 * 5) throw new Error('malformed-v3-swap');
  return {...base, amount0: signed256(word(n.data,0)).toString(), amount1: signed256(word(n.data,1)).toString(), sqrtPriceX96: hexToBigInt(word(n.data,2)).toString(), liquidity: hexToBigInt(word(n.data,3)).toString(), tick: signed24(word(n.data,4))};
}

async function getReceiptOnce(rpc, txHash, receiptCache, telemetry) {
  if (receiptCache.has(txHash)) return receiptCache.get(txHash);
  const r = await rpc.call('eth_getTransactionReceipt', [txHash]);
  if (!r) throw Object.assign(new Error('MISSING_RECEIPT'), {code:'MISSING_RECEIPT'});
  receiptCache.set(txHash, r);
  telemetry.receiptRequests++;
  return r;
}

function digestRecords(records) {
  const sorted = [...records].sort(eventOrder);
  const lines = sorted.map(canonicalJson).join('\n') + (sorted.length ? '\n' : '');
  return {count: sorted.length, sha256: sha256Text(lines), canonicalJsonl: lines};
}

function digestCoverage(ranges, failures) {
  const rows = [...ranges.map(x => ({type:'complete',from:x.from,to:x.to})), ...failures.map(x => ({type:'failed',from:x.from,to:x.to,reason:x.reason}))].sort((a,b)=>a.from-b.from || a.to-b.to || a.type.localeCompare(b.type));
  const lines = rows.map(canonicalJson).join('\n') + (rows.length ? '\n' : '');
  return sha256Text(lines);
}

async function collectMode(mode, rpc, options) {
  const report = {
    mode,
    poolDiscovery: {rangesAttempted:0,rangesSucceeded:0,rangesFailed:[]},
    swaps: {rangesAttempted:0,rangesSucceeded:0,rangesFailed:[]},
    telemetry: {receiptRequests:0},
    startedAt: new Date().toISOString()
  };

  const factories = [
    ['v2', CONFIG.factories.v2, TOPICS.V2_PAIR_CREATED],
    ['v3', CONFIG.factories.v3, TOPICS.V3_POOL_CREATED]
  ];
  const discoveries = [];
  for (const [version, address, topic] of factories) {
    const logs = await adaptiveLogs(rpc, {
      address,
      fromBlock: '0x' + CONFIG.fromBlock.toString(16),
      toBlock: '0x' + CONFIG.toBlock.toString(16),
      topics: [topic]
    }, report.poolDiscovery);
    for (const log of logs) {
      try { discoveries.push(decodeDiscovery(log, version)); }
      catch (e) { report.poolDiscovery.rangesFailed.push({from: log.blockNumber, to: log.blockNumber, reason:'MALFORMED_RESPONSE:'+e.message}); }
    }
  }

  const pools = [];
  const seenPools = new Set();
  for (const d of discoveries.sort((a,b)=>a.creationBlock-b.creationBlock || a.logIndex-b.logIndex)) {
    if (seenPools.has(d.poolAddress)) continue;
    seenPools.add(d.poolAddress);
    pools.push(d);
  }

  if (mode === 'interrupted') {
    const cutoff = Math.max(1, Math.floor(pools.length / 2));
    options.interruptAfterPools = cutoff;
  }

  const targetPools = options.resumePools || pools;
  const processedPools = [];
  const swaps = [];
  const receipts = new Map();

  for (const pool of targetPools) {
    const logs = await adaptiveLogs(rpc, {
      address: pool.poolAddress,
      fromBlock: '0x' + Math.max(CONFIG.fromBlock, pool.creationBlock).toString(16),
      toBlock: '0x' + CONFIG.toBlock.toString(16),
      topics: [pool.protocolVersion === 'v2' ? TOPICS.V2_SWAP : TOPICS.V3_SWAP]
    }, report.swaps);
    for (const log of logs) {
      try {
        const swap = decodeSwap(log, pool, pool.protocolVersion);
        const receipt = await getReceiptOnce(rpc, swap.transactionHash, receipts, report.telemetry);
        if (String(receipt.blockHash).toLowerCase() !== swap.blockHash) throw Object.assign(new Error('NON_CANONICAL_BLOCK'), {code:'NON_CANONICAL_BLOCK'});
        swaps.push(swap);
      } catch (e) {
        report.swaps.rangesFailed.push({from: log.blockNumber, to: log.blockNumber, reason:e.code || 'MALFORMED_RESPONSE'});
      }
    }
    processedPools.push(pool.poolAddress);
    if (mode === 'interrupted' && processedPools.length >= options.interruptAfterPools) break;
  }

  const canonical = digestRecords(swaps);
  const coverage = digestCoverage(
    [
      ...report.poolDiscovery.rangesSucceeded > 0 ? [{from:CONFIG.fromBlock,to:CONFIG.toBlock}] : [],
      ...report.swaps.rangesSucceeded > 0 ? [{from:CONFIG.fromBlock,to:CONFIG.toBlock}] : []
    ],
    [...report.poolDiscovery.rangesFailed, ...report.swaps.rangesFailed]
  );

  report.poolCount = pools.length;
  report.processedPoolCount = processedPools.length;
  report.swapCount = swaps.length;
  report.uniqueTransactionCount = new Set(swaps.map(x=>x.transactionHash)).size;
  report.uniqueEventCount = new Set(swaps.map(x=>x.chainId + ':' + x.transactionHash + ':' + x.logIndex)).size;
  report.duplicateCount = swaps.length - report.uniqueEventCount;
  report.finalCheckpoint = processedPools.length === pools.length ? {poolCount: processedPools.length, lastPool: processedPools.at(-1) || null} : {poolCount: processedPools.length, status:'INTERRUPTED'};
  report.canonicalDigest = canonical.sha256;
  report.canonicalEventCount = canonical.count;
  report.coverageDigest = coverage;
  report.finishedAt = new Date().toISOString();

  return {report, discoveries, pools, swaps, receipts: [...receipts.keys()]};
}

async function main() {
  const outRoot = path.resolve(__dirname, '../../docs/bd-07-proof/results');
  ensureDir(outRoot);

  const rpc = new BudgetRpc(CONFIG.rpc.url, CONFIG.requestBudget);
  let previous;
  const clean1 = await collectMode('clean-1', rpc, {});
  const clean2 = await collectMode('clean-2', rpc, {});

  if (clean1.report.canonicalDigest !== clean2.report.canonicalDigest ||
      clean1.report.coverageDigest !== clean2.report.coverageDigest) {
    throw new Error('CLEAN_REPLAY_DIGEST_MISMATCH');
  }

  const interrupted = await collectMode('interrupted', rpc, {});
  const resumePools = interrupted.pools.slice(interrupted.report.processedPoolCount);
  const resumed = await collectMode('resumed', rpc, {resumePools});

  if (clean1.report.canonicalDigest !== resumed.report.canonicalDigest) {
    throw new Error('INTERRUPTED_RECOVERY_DIGEST_MISMATCH');
  }

  const manifest = {
    config: CONFIG,
    modes: {
      clean1: clean1.report,
      clean2: clean2.report,
      interrupted: interrupted.report,
      resumed: resumed.report
    },
    assertions: {
      cleanReplayEqual: clean1.report.canonicalDigest === clean2.report.canonicalDigest,
      interruptedRecoveryEqual: clean1.report.canonicalDigest === resumed.report.canonicalDigest,
      noDuplicates: clean1.report.duplicateCount === 0 && clean2.report.duplicateCount === 0 && resumed.report.duplicateCount === 0,
      economicBuyerClassification: false
    },
    telemetry: {
      provider: CONFIG.rpc.url,
      requestCount: rpc.calls,
      retryCount: rpc.retries,
      failures: rpc.failures,
      costUsd: 0
    }
  };

  fs.writeFileSync(path.join(outRoot, 'dataset-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  fs.writeFileSync(path.join(outRoot, 'canonical-events.jsonl'), clean1.swaps.map(canonicalJson).sort().join('\n') + '\n');
  fs.writeFileSync(path.join(outRoot, 'discoveries.jsonl'), clean1.discoveries.map(canonicalJson).sort().join('\n') + '\n');

  const receipts = [];
  for (const txHash of new Set(clean1.swaps.map(x=>x.transactionHash)).values()) {
    receipts.push({transactionHash: txHash, evidenceSource: CONFIG.rpc.url, verification: 'receipt.blockHash matched swap.blockHash'});
  }
  fs.writeFileSync(path.join(outRoot, 'evidence-receipts.jsonl'), receipts.map(canonicalJson).join('\n') + '\n');

  console.log(JSON.stringify(manifest, null, 2));
}

main().catch(err => {
  console.error(err.stack || err.message || String(err));
  process.exitCode = 1;
});
