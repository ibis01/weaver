'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

let CONFIG = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../docs/bd-07-proof/proof-config.json'), 'utf8'));
let ROOT = process.env.BD07_RESULTS_ROOT ? path.resolve(process.env.BD07_RESULTS_ROOT) : path.resolve(__dirname, '../../docs/bd-07-proof/results');
fs.mkdirSync(ROOT, {recursive:true});

const TOPIC = Object.freeze({
  v2Created:'0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9',
  v3Created:'0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118',
  v2Swap:'0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822',
  v3Swap:'0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67'
});

const MODES = new Set(['clean-1','clean-2','interrupted','resume','finalize']);

function hexBig(h) { return BigInt('0x' + h.replace(/^0x/, '')); }
function word(data, i) {
  const raw = String(data).replace(/^0x/, '');
  const start = i * 64;
  const h = raw.slice(start, start + 64);
  if (h.length !== 64 || !/^[0-9a-fA-F]{64}$/.test(h)) throw new Error('MALFORMED_RESPONSE');
  return h;
}
function addr(h) {
  const raw = String(h).replace(/^0x/, '');
  if (raw.length < 40) throw new Error('MALFORMED_RESPONSE');
  return '0x' + raw.slice(-40).toLowerCase();
}
function signed256(h) {
  const n = BigInt('0x' + h);
  return n >= (1n << 255n) ? n - (1n << 256n) : n;
}
function signed24(h) {
  const v = Number(BigInt('0x' + h) & 0xffffffn);
  return v >= 0x800000 ? v - 0x1000000 : v;
}
function stable(value) {
  return JSON.stringify(value, Object.keys(value).sort());
}
function digest(rows) {
  return crypto.createHash('sha256')
    .update(rows.map(stable).join('\n') + (rows.length ? '\n' : ''), 'utf8')
    .digest('hex');
}
function canonicalJsonDigest(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value, Object.keys(value).sort()), 'utf8').digest('hex');
}
let CONFIG_DIGEST = canonicalJsonDigest(CONFIG);
let AMENDMENT=null;
function read(p, fallback) {
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : fallback;
}
function atomicWrite(p, value) {
  const tmp = p + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, p);
}
function logTelemetry(p, value) {
  fs.appendFileSync(p, stable(value) + '\n', 'utf8');
}
function eventId(row) {
  return [row.chainId, row.transactionHash, row.logIndex].join(':');
}
function coverageKey(c) {
  return [c.scopeType, c.scopeId, c.topic, c.from, c.to].join('|');
}
function rpcError(code, details = {}) {
  return Object.assign(new Error(code), {code, ...details});
}
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function hexQuantity(value) {
  return typeof value === 'string' && /^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(value);
}
function safeLogQuantity(value) {
  return hexQuantity(value) && BigInt(value) <= BigInt(Number.MAX_SAFE_INTEGER);
}
function normalizeLog(log) {
  if (!isObject(log) || !safeLogQuantity(log.blockNumber) ||
      !safeLogQuantity(log.transactionIndex) || !safeLogQuantity(log.logIndex) ||
      typeof log.blockHash !== 'string' || !/^0x[0-9a-f]{64}$/i.test(log.blockHash) ||
      typeof log.transactionHash !== 'string' || !/^0x[0-9a-f]{64}$/i.test(log.transactionHash) ||
      typeof log.address !== 'string' || !/^0x[0-9a-f]{40}$/i.test(log.address) ||
      !Array.isArray(log.topics) || !log.topics.length ||
      log.topics.some(x => typeof x !== 'string' || !/^0x[0-9a-f]{64}$/i.test(x)) ||
      typeof log.data !== 'string' || !/^0x(?:[0-9a-f]{2})*$/i.test(log.data) ||
      log.removed === true) throw rpcError('MALFORMED_RESPONSE', {retryable:true});
  return {
    blockNumber: Number(BigInt(log.blockNumber)),
    blockHash: log.blockHash.toLowerCase(),
    transactionHash: log.transactionHash.toLowerCase(),
    transactionIndex: Number(BigInt(log.transactionIndex)),
    logIndex: Number(BigInt(log.logIndex)),
    address: log.address.toLowerCase(),
    topics: log.topics.map(x => x.toLowerCase()),
    data: log.data.toLowerCase()
  };
}

function classifyRpcError(method, error) {
  const message=error.message;
  const details={rpcErrorCode:error.code};
  if (error.code===429 || /rate[ -]?limit|too many requests|request quota|requests per (?:second|minute)|throttl/i.test(message)) {
    return rpcError('RATE_LIMITED', {...details,retryable:true});
  }
  // Only a JSON-RPC error that specifically describes the requested block
  // interval or a log-result size cap can justify bisecting eth_getLogs.
  // -32005 alone, generic "limit", HTTP errors and malformed bodies cannot.
  const rangeCode=(error.code>=-32099 && error.code<=-32000) || error.code===-32602;
  const blockRange=/block range|block interval|fromblock.{0,80}toblock|toblock.{0,80}fromblock/i.test(message);
  const exceeded=/exceed|too (?:wide|large|long)|maximum|max(?:imum)? allowed|limit|at most|less than|more than|limited to/i.test(message);
  const resultCap=/query returned more than [0-9,. ]+ (?:results|logs)|(?:too many|more than [0-9,. ]+) (?:log results|logs|results)|(?:result|response|log) (?:size|count|limit).{0,60}(?:exceed|too large|maximum)|(?:maximum|max) (?:number of )?(?:logs|results)/i.test(message);
  // Infura documents this exact JSON-RPC duration-limit message as a
  // query constraint remediated by reducing the block interval. It is
  // allowed only under the authenticated Infura amendment, not generic
  // HTTP/network timeout or arbitrary provider error.
  const infuraDuration=AMENDMENT && error.code===-32005 && message==='query timeout exceeded';
  if (method==='eth_getLogs' && rangeCode && ((blockRange && exceeded) || resultCap || infuraDuration)) {
    return rpcError('RANGE_OVER_LIMIT',details);
  }
  return rpcError('PROVIDER_FAILURE', {...details,retryable:error.code===-32603});
}
function validatedRpcResult(method, params, result) {
  if (method==='eth_getLogs') {
    if (!Array.isArray(result)) throw rpcError('MALFORMED_RESPONSE',{retryable:true});
    const query=params[0];
    const from=BigInt(query.fromBlock),to=BigInt(query.toBlock);
    for (const log of result) {
      const normalized=normalizeLog(log);
      if (BigInt(normalized.blockNumber)<from || BigInt(normalized.blockNumber)>to ||
          normalized.address!==String(query.address).toLowerCase() ||
          normalized.topics[0]!==String(query.topics[0]).toLowerCase()) {
        throw rpcError('MALFORMED_RESPONSE',{retryable:true});
      }
    }
  } else if (method==='eth_chainId' && !hexQuantity(result)) {
    throw rpcError('MALFORMED_RESPONSE',{retryable:true});
  } else if ((method==='eth_getBlockByNumber' || method==='eth_getTransactionReceipt') &&
      result!==null && !isObject(result)) {
    throw rpcError('MALFORMED_RESPONSE',{retryable:true});
  }
  return result;
}

function newRunPaths(mode) {
  const budgetFile = mode === 'resume'
    ? path.join(ROOT, 'budget-state-interrupted.json')
    : path.join(ROOT, 'budget-state-' + mode + '.json');
  return {
    checkpoint: mode === 'resume' || mode === 'interrupted'
      ? path.join(ROOT, 'recovery-checkpoint.json')
      : path.join(ROOT, mode + '-checkpoint.json'),
    budget: budgetFile,
    telemetry: path.join(ROOT, 'telemetry-' + mode + '.jsonl')
  };
}

class Rpc {
  constructor(paths) {
    this.paths = paths;
    this.openCircuits = new Set();
    this.state = read(paths.budget, {requests: 0, failures: 0});
    this.totalBudgetPath=path.join(ROOT,'budget-state-total.json');
    this.total=read(this.totalBudgetPath,AMENDMENT?AMENDMENT.policy.initialTotal(CONFIG_DIGEST):{requests:0,failures:0});
    if(AMENDMENT){
      AMENDMENT.policy.validateTotal(this.total,CONFIG_DIGEST);
      if(!Number.isSafeInteger(this.state.requests)||this.state.requests<0||!Number.isSafeInteger(this.state.failures)||
        this.state.failures<0||this.state.failures>this.state.requests||this.state.requests>this.total.requests)
        throw rpcError('BUDGET_STATE_INVALID');
    }
    if (this.state.requests > CONFIG.requestBudget || this.total.requests > CONFIG.requestBudget) {
      throw new Error('BUDGET_STATE_INVALID');
    }
  }
  consumeBudget(method,endpoint) {
    if (this.total.requests >= CONFIG.requestBudget) {
      atomicWrite(this.paths.budget, this.state);
      const err = new Error('BUDGET_EXHAUSTED');
      err.code = 'BUDGET_EXHAUSTED';
      throw err;
    }
    if(AMENDMENT){
      const role=endpoint===CONFIG.rpc.url?'primary':'crosscheck';
      this.total=AMENDMENT.policy.consume(this.total,CONFIG_DIGEST,method,role);
    }else this.total.requests += 1;
    this.state.requests += 1;
    atomicWrite(this.totalBudgetPath,this.total);
    atomicWrite(this.paths.budget, this.state);
    return this.state.requests;
  }
  async attempt(method, params, endpoint, attemptNumber) {
    // Each amended call waits at least 1.5s from entry, including the first
    // call of each process. Workflow modes run serially, so a process
    // boundary cannot shorten the response-to-next-start minimum.
    if(AMENDMENT){
      if(this.total.requests>=CONFIG.requestBudget)throw rpcError('BUDGET_EXHAUSTED');
      await AMENDMENT.policy.pace();
    }
    const requestNumber = this.consumeBudget(method,endpoint);
    const started = Date.now();
    let httpStatus=null;
    try {
      let res;
      try {
        res=await fetch(AMENDMENT?AMENDMENT.resolveEndpoint(endpoint):endpoint, {
          method:'POST',
          signal:AbortSignal.timeout(15000),
          redirect:'error',
          headers:{'content-type':'application/json'},
          body:JSON.stringify({jsonrpc:'2.0',id:requestNumber,method,params})
        });
      } catch {
        throw rpcError('PROVIDER_FAILURE',{retryable:true,transport:'NETWORK_FAILURE'});
      }
      httpStatus=Number.isInteger(res.status)?res.status:null;
      // Classify non-success HTTP before reading/parsing the body. HTML 429
      // and transient gateway responses are not JSON-RPC range limits.
      if (!res.ok || httpStatus!==200) {
        const retryAfter=res.headers?.get?.('retry-after');
        let retryAfterMs=0;
        if (retryAfter) {
          retryAfterMs=/^\d+(?:\.\d+)?$/.test(retryAfter)
            ? Number(retryAfter)*1000
            : Math.max(0,Date.parse(retryAfter)-Date.now());
          if (!Number.isFinite(retryAfterMs)) retryAfterMs=3000;
        }
        throw rpcError(httpStatus===429?'RATE_LIMITED':'PROVIDER_FAILURE',{
          retryable:httpStatus===429 || httpStatus===408 || (httpStatus>=500 && httpStatus<=599),
          retryAfterMs
        });
      }
      let body;
      try {
        body=JSON.parse(await res.text());
      } catch {
        throw rpcError('MALFORMED_RESPONSE',{retryable:true,transport:'NON_JSON_BODY'});
      }
      if (!isObject(body) || body.jsonrpc!=='2.0' || body.id!==requestNumber ||
          Object.hasOwn(body,'result')===Object.hasOwn(body,'error')) {
        throw rpcError('MALFORMED_RESPONSE',{retryable:true,transport:'INVALID_JSON_RPC_ENVELOPE'});
      }
      if (Object.hasOwn(body,'error')) {
        if (!isObject(body.error) || !Number.isInteger(body.error.code) || typeof body.error.message!=='string') {
          throw rpcError('MALFORMED_RESPONSE',{retryable:true,transport:'INVALID_JSON_RPC_ERROR'});
        }
        throw classifyRpcError(method,body.error);
      }
      const result=validatedRpcResult(method,params,body.result);
      if(AMENDMENT)logTelemetry(this.paths.telemetry,{
        type:'rpc',method,requestNumber,cumulativeRequestNumber:this.total.requests,
        endpoint:endpoint===CONFIG.rpc.url?'primary':'independent',code:'VERIFIED_TRANSPORT',
        httpStatus,elapsedMs:Date.now()-started
      });
      return result;
    } catch (error) {
      this.state.failures += 1;
      this.total.failures += 1;
      atomicWrite(this.totalBudgetPath,this.total);
      atomicWrite(this.paths.budget,this.state);
      logTelemetry(this.paths.telemetry,{
        type:'rpc',method,requestNumber,attempt:attemptNumber,
        cumulativeRequestNumber:this.total.requests,
        endpoint:endpoint===CONFIG.rpc.url?'primary':'independent',
        code:error.code||'PROVIDER_FAILURE',httpStatus,
        rpcErrorCode:error.rpcErrorCode??null,transport:error.transport??null,
        elapsedMs:Date.now()-started
      });
      throw error;
    }
  }
  async call(method, params, endpoint = CONFIG.rpc.url) {
    if (this.openCircuits.has(endpoint)) throw rpcError('PROVIDER_CIRCUIT_OPEN');
    // At most one retry per request. Long Retry-After instructions fail
    // closed instead of waiting indefinitely or retrying too early.
    const maxAttempts=2;
    for(let attempt=1;attempt<=maxAttempts;attempt++) {
      try {
        return await this.attempt(method,params,endpoint,attempt);
      } catch(error) {
        if(error.code==='BUDGET_EXHAUSTED' || error.code==='RANGE_OVER_LIMIT') throw error;
        if(error.retryable && attempt<maxAttempts && (error.retryAfterMs||0)<=2000 &&
           this.total.requests<CONFIG.requestBudget) {
          await new Promise(resolve=>setTimeout(resolve,Math.max(250,error.retryAfterMs||0)));
          continue;
        }
        this.openCircuits.add(endpoint);
        logTelemetry(this.paths.telemetry,{
          type:'circuit',method,code:'PROVIDER_CIRCUIT_OPEN',
          endpoint:endpoint===CONFIG.rpc.url?'primary':'independent',
          cause:error.code||'PROVIDER_FAILURE',cumulativeRequestNumber:this.total.requests
        });
        throw error;
      }
    }
  }
  summary() {
    const state = read(this.paths.budget, {requests:0, failures:0});
    return {
      requests: state.requests,
      failures: state.failures,
      budget: CONFIG.requestBudget,
      withinBudget: this.total.requests <= CONFIG.requestBudget,
      cumulativeRequests: this.total.requests,
      cumulativeFailures: this.total.failures
    };
  }
}

function makeCoverage(scopeType, scopeId, topic, from, to, status, reason = null) {
  return {scopeType, scopeId: String(scopeId).toLowerCase(), topic, from, to, status, reason};
}

async function adaptiveLogs(rpc, request, coverage, depth = 0) {
  const {scopeType, scopeId, topic, from, to} = request;
  try {
    const logs=await rpc.call('eth_getLogs',[{
      address:scopeId,fromBlock:'0x'+from.toString(16),toBlock:'0x'+to.toString(16),topics:[topic]
    }]);
    const normalized=logs.map(normalizeLog);
    coverage.push(makeCoverage(scopeType,scopeId,topic,from,to,'COMPLETE'));
    return normalized;
  } catch(error) {
    if(error.code==='BUDGET_EXHAUSTED') {
      coverage.push(makeCoverage(scopeType,scopeId,topic,from,to,'UNKNOWN',error.code));
      error.coverage=coverage;
      throw error;
    }
    if(error.code!=='RANGE_OVER_LIMIT' || from===to || depth>=24) {
      coverage.push(makeCoverage(scopeType,scopeId,topic,from,to,'UNKNOWN',error.code||'PROVIDER_FAILURE'));
      return [];
    }
    const mid=Math.floor((from+to)/2);
    let left;
    try {
      left=await adaptiveLogs(rpc,{...request,to:mid},coverage,depth+1);
    } catch(error) {
      if(error.code==='BUDGET_EXHAUSTED') {
        coverage.push(makeCoverage(scopeType,scopeId,topic,mid+1,to,'UNKNOWN','BUDGET_EXHAUSTED'));
        error.coverage=coverage;
      }
      throw error;
    }
    const right=await adaptiveLogs(rpc,{...request,from:mid+1},coverage,depth+1);
    return left.concat(right);
  }
}

function decodePool(log, version, factory) {
  if (version === 'v2') {
    if (log.topics.length < 3) throw new Error('MALFORMED_RESPONSE');
    const data = String(log.data).replace(/^0x/, '');
    return {
      chainId:CONFIG.chainId,
      factoryAddress:factory.toLowerCase(),
      creationBlock:log.blockNumber,
      creationBlockHash:log.blockHash,
      transactionHash:log.transactionHash,
      logIndex:log.logIndex,
      poolAddress:addr(word(data, 0)),
      token0:addr(log.topics[1]),
      token1:addr(log.topics[2]),
      feeTierOrNull:null,
      protocolVersion:'v2'
    };
  }
  if (log.topics.length < 4) throw new Error('MALFORMED_RESPONSE');
  const data = String(log.data).replace(/^0x/, '');
  return {
    chainId:CONFIG.chainId,
    factoryAddress:factory.toLowerCase(),
    creationBlock:log.blockNumber,
    creationBlockHash:log.blockHash,
    transactionHash:log.transactionHash,
    logIndex:log.logIndex,
    poolAddress:addr(word(data, 1)),
    token0:addr(log.topics[1]),
    token1:addr(log.topics[2]),
    feeTierOrNull:Number(BigInt(log.topics[3])),
    protocolVersion:'v3'
  };
}

function decodeSwap(log, pool) {
  const base = {
    chainId:CONFIG.chainId,
    blockNumber:log.blockNumber,
    blockHash:log.blockHash,
    transactionHash:log.transactionHash,
    transactionIndex:log.transactionIndex,
    logIndex:log.logIndex,
    poolAddress:pool.poolAddress,
    token0:pool.token0,
    token1:pool.token1,
    sender:addr(log.topics[1]),
    recipient:addr(log.topics[2]),
    sourceFactory:pool.factoryAddress,
    protocolVersion:pool.protocolVersion,
    rawTopics:log.topics,
    rawData:log.data
  };
  if (pool.protocolVersion === 'v2') {
    if (log.data.length < 2 + 64 * 4 || log.topics.length < 3) throw new Error('MALFORMED_RESPONSE');
    return {
      ...base,
      amount0In:BigInt('0x' + word(log.data,0)).toString(),
      amount1In:BigInt('0x' + word(log.data,1)).toString(),
      amount0Out:BigInt('0x' + word(log.data,2)).toString(),
      amount1Out:BigInt('0x' + word(log.data,3)).toString()
    };
  }
  if (log.data.length < 2 + 64 * 5) throw new Error('MALFORMED_RESPONSE');
  return {
    ...base,
    amount0:Signed256FromWord(word(log.data,0)),
    amount1:Signed256FromWord(word(log.data,1)),
    sqrtPriceX96:BigInt('0x' + word(log.data,2)).toString(),
    liquidity:BigInt('0x' + word(log.data,3)).toString(),
    tick:Signed24FromWord(word(log.data,4))
  };
}
function Signed256FromWord(wordHex) { return signed256(wordHex).toString(); }
function Signed24FromWord(wordHex) { return String(signed24(wordHex)); }

function canonicalRows(rows) {
  return rows.slice().sort((a,b)=>
    a.blockNumber-b.blockNumber ||
    a.transactionIndex-b.transactionIndex ||
    a.logIndex-b.logIndex ||
    a.transactionHash.localeCompare(b.transactionHash)
  );
}
function canonicalSwapRows(rows) {
  return canonicalRows(rows).map(row => ({
    chainId: row.chainId,
    blockNumber: row.blockNumber,
    blockHash: row.blockHash,
    transactionHash: row.transactionHash,
    transactionIndex: row.transactionIndex,
    logIndex: row.logIndex,
    poolAddress: row.poolAddress,
    token0: row.token0,
    token1: row.token1,
    amount0: row.protocolVersion === 'v2' ? String(BigInt(row.amount0In) - BigInt(row.amount0Out)) : row.amount0,
    amount1: row.protocolVersion === 'v2' ? String(BigInt(row.amount1In) - BigInt(row.amount1Out)) : row.amount1,
    sender: row.sender,
    recipient: row.recipient,
    protocolVersion: row.protocolVersion,
    sourceFactory: row.sourceFactory
  }));
}
function canonicalDigest(rows) { return digest(canonicalSwapRows(rows)); }
function canonicalPoolRows(pools) {
  return pools.slice().sort((a,b)=>a.creationBlock-b.creationBlock||a.logIndex-b.logIndex||a.transactionHash.localeCompare(b.transactionHash)||a.poolAddress.localeCompare(b.poolAddress)).map(pool => ({
    chainId: pool.chainId,
    factoryAddress: pool.factoryAddress,
    creationBlock: pool.creationBlock,
    creationBlockHash: pool.creationBlockHash,
    transactionHash: pool.transactionHash,
    logIndex: pool.logIndex,
    poolAddress: pool.poolAddress,
    token0: pool.token0,
    token1: pool.token1,
    feeTierOrNull: pool.feeTierOrNull,
    protocolVersion: pool.protocolVersion
  }));
}
function canonicalPoolDigest(pools) { return digest(canonicalPoolRows(pools)); }
function canonicalCoverageDigest(coverage) {
  const rows = coverage.map(c => ({
    scopeType:c.scopeType,
    scopeId:c.scopeId,
    topic:c.topic,
    from:c.from,
    to:c.to,
    status:c.status,
    reason:c.reason
  })).sort((a,b)=>
    a.scopeType.localeCompare(b.scopeType) ||
    a.scopeId.localeCompare(b.scopeId) ||
    a.topic.localeCompare(b.topic) ||
    a.from-b.from || a.to-b.to ||
    a.status.localeCompare(b.status) ||
    String(a.reason).localeCompare(String(b.reason))
  );
  const merged=[];
  for(const row of rows) {
    const previous=merged[merged.length-1];
    if(previous && previous.scopeType===row.scopeType && previous.scopeId===row.scopeId &&
       previous.topic===row.topic && previous.status==='COMPLETE' && row.status==='COMPLETE' &&
       previous.to+1>=row.from) previous.to=Math.max(previous.to,row.to);
    else merged.push({...row});
  }
  return digest(merged);
}
function assertCompleteCoverage(coverage, expectedRanges) {
  for (const expected of expectedRanges) {
    const rows=coverage
      .filter(c=>c.scopeType===expected.scopeType && c.scopeId===String(expected.scopeId).toLowerCase() &&
        c.topic===expected.topic && c.status==='COMPLETE')
      .map(c=>({from:c.from,to:c.to}))
      .sort((a,b)=>a.from-b.from || a.to-b.to);
    let cursor=expected.from;
    for (const row of rows) {
      if (row.to < cursor) continue;
      if (row.from > cursor) throw new Error('COVERAGE_GAP');
      cursor=Math.max(cursor,row.to+1);
      if(cursor>expected.to) break;
    }
    if(cursor<=expected.to) throw new Error('COVERAGE_GAP');
  }
}

function assertNoCoverageUnknown(coverage) {
  const unknown = coverage.filter(c => c.status !== 'COMPLETE');
  if (unknown.length) {
    const err = new Error('UNKNOWN_COVERAGE_PRESENT');
    err.coverage = unknown;
    throw err;
  }
}
function upsertRows(target, incoming) {
  const map = new Map(target.map(x => [eventId(x), x]));
  for (const row of incoming) {
    const id = eventId(row);
    if (map.has(id)) {
      if (JSON.stringify(map.get(id)) !== JSON.stringify(row)) throw new Error('DUPLICATE_EVENT_CONFLICT');
    } else {
      map.set(id, row);
    }
  }
  return [...map.values()];
}
function atomicCheckpoint(pathname, state) {
  atomicWrite(pathname, {
    version:3,
    configDigest:CONFIG_DIGEST,
    chainId:CONFIG.chainId,
    fromBlock:CONFIG.fromBlock,
    toBlock:CONFIG.toBlock,
    factories:CONFIG.factories,
    cursor:state.cursor,
    rows:canonicalRows(state.rows),
    coverage:state.coverage,
    counts:state.counts,
    pools:state.pools,
    poolRegistryDigest:digest(state.pools),
    canonicalPoolDigest:canonicalPoolDigest(state.pools)
  });
}
function readCheckpoint(pathname) {
  const state = read(pathname, null);
  if (!state || state.version !== 3 || state.configDigest !== CONFIG_DIGEST || state.chainId !== CONFIG.chainId || state.fromBlock !== CONFIG.fromBlock || state.toBlock !== CONFIG.toBlock || JSON.stringify(state.factories) !== JSON.stringify(CONFIG.factories) || !Array.isArray(state.rows) || !Array.isArray(state.coverage) || !Array.isArray(state.pools) || state.poolRegistryDigest !== digest(state.pools) || state.canonicalPoolDigest !== canonicalPoolDigest(state.pools) || !Number.isSafeInteger(state.cursor?.poolIndex) || state.cursor.poolIndex < 0 || state.cursor.poolIndex > state.pools.length) {
    throw new Error('CHECKPOINT_INVALID');
  }
  if (state.coverage.some(c=>c.status!=='COMPLETE')) throw new Error('CHECKPOINT_UNRESOLVED_COVERAGE');
  return state;
}
async function validateReceipt(rpc, txHash, log, pool, cache) {
  if (!cache.has(txHash)) cache.set(txHash, await rpc.call('eth_getTransactionReceipt',[txHash]));
  const receipt = cache.get(txHash);
  if (!receipt) throw Object.assign(new Error('MISSING_RECEIPT'), {code:'MISSING_RECEIPT'});
  if (String(receipt.transactionHash).toLowerCase() !== txHash.toLowerCase()) throw Object.assign(new Error('RECEIPT_TX_MISMATCH'), {code:'RECEIPT_TX_MISMATCH'});
  if (String(receipt.blockHash).toLowerCase() !== log.blockHash.toLowerCase()) throw Object.assign(new Error('RECEIPT_BLOCK_MISMATCH'), {code:'RECEIPT_BLOCK_MISMATCH'});
  const match = (receipt.logs || []).find(r =>
    String(r.address).toLowerCase() === log.address.toLowerCase() &&
    Number(BigInt(r.logIndex)) === log.logIndex &&
    (r.topics || []).map(x=>String(x).toLowerCase()).join('|') === log.topics.join('|') &&
    String(r.data).toLowerCase() === log.data.toLowerCase()
  );
  if (!match) throw Object.assign(new Error('RECEIPT_EVENT_MISMATCH'), {code:'RECEIPT_EVENT_MISMATCH'});
  return receipt;
}
async function crossCheckEvidence(rpc, rows) {
  if (!CONFIG.crossCheckRpcUrl || CONFIG.crossCheckRpcUrl === CONFIG.rpc.url) {
    throw new Error('INDEPENDENT_RPC_REQUIRED');
  }
  const evidence=[];
  for (const protocol of ['v2','v3']) {
    const row=rows.find(x=>x.protocolVersion===protocol);
    if (!row) throw new Error('MISSING_PROTOCOL_FOR_CROSS_CHECK');
    const receipt=await rpc.call('eth_getTransactionReceipt',[row.transactionHash],CONFIG.crossCheckRpcUrl);
    if (!receipt || String(receipt.transactionHash).toLowerCase()!==row.transactionHash ||
        String(receipt.blockHash).toLowerCase()!==row.blockHash) throw new Error('SECOND_RPC_RECEIPT_MISMATCH');
    const log=(receipt.logs||[]).find(l=>String(l.address).toLowerCase()===row.poolAddress &&
      Number(BigInt(l.logIndex))===row.logIndex);
    if (!log || String(log.data).toLowerCase()!==row.rawData ||
        (log.topics||[]).map(x=>String(x).toLowerCase()).join('|')!==row.rawTopics.join('|')) {
      throw new Error('SECOND_RPC_EVENT_MISMATCH');
    }
    evidence.push({protocolVersion:protocol,transactionHash:row.transactionHash,
      blockHash:row.blockHash,logIndex:row.logIndex,primaryPool:row.poolAddress,
      independentReceiptVerified:true});
  }
  return evidence;
}

function counts(rows) {
  return {
    total:rows.length,
    v2:rows.filter(x=>x.protocolVersion==='v2').length,
    v3:rows.filter(x=>x.protocolVersion==='v3').length,
    uniqueTransactions:new Set(rows.map(x=>x.transactionHash)).size,
    uniqueEvents:new Set(rows.map(eventId)).size
  };
}
function requirePositive(rows) {
  const c=counts(rows);
  if(c.total===0 || c.v2===0 || c.v3===0) throw new Error('EMPTY_OR_MISSING_PROTOCOL_RESULTS');
  if(c.uniqueEvents !== c.total) throw new Error('DUPLICATE_EVENT_IDS');
}
async function validateCanonicalHead(rpc) {
  const chainId = await rpc.call('eth_chainId', []);
  if(Number(BigInt(chainId)) !== CONFIG.chainId) throw new Error('CHAIN_ID_MISMATCH');
  const finalized = await rpc.call('eth_getBlockByNumber', ['finalized', false]);
  if(!finalized || !finalized.number || !finalized.hash || !finalized.parentHash) throw new Error('FINALIZED_HEADER_UNAVAILABLE');
  const head = Number(BigInt(finalized.number));
  if(head < CONFIG.toBlock) throw new Error('FINALIZED_HEAD_BEFORE_PROOF_RANGE');
  return {number:head,hash:String(finalized.hash).toLowerCase(),parentHash:String(finalized.parentHash).toLowerCase()};
}
async function validateObservedHeaders(rpc, rows, pools) {
  const blockNumbers = new Set([...rows.map(r=>r.blockNumber),...pools.map(p=>p.creationBlock)]);
  const sorted = [...blockNumbers].sort((a,b)=>a-b);
  const headers=[];
  for(const n of sorted) {
    const h=await rpc.call('eth_getBlockByNumber',['0x'+n.toString(16),false]);
    if(!h || !h.hash || !h.parentHash || Number(BigInt(h.number))!==n) throw new Error('CANONICAL_HEADER_INVALID');
    headers.push({number:n,hash:String(h.hash).toLowerCase(),parentHash:String(h.parentHash).toLowerCase()});
  }
  const byNumber=new Map(headers.map(h=>[h.number,h]));
  for(const h of headers) {
    const previous=byNumber.get(h.number-1);
    if(previous && previous.hash !== h.parentHash) throw new Error('REORG_DETECTED');
  }
  return headers;
}

async function discoverPools(rpc) {
  const coverage=[];
  const pools=[];
  for(const [version,factory,topic] of [
    ['v2',CONFIG.factories.v2,TOPIC.v2Created],
    ['v3',CONFIG.factories.v3,TOPIC.v3Created]
  ]) {
    const logs=await adaptiveLogs(rpc,{
      scopeType:'factory',scopeId:factory,topic,from:CONFIG.fromBlock,to:CONFIG.toBlock
    },coverage);
    for(const log of logs) {
      try { pools.push(decodePool(log,version,factory)); }
      catch {
        coverage.push(makeCoverage('factory',factory,topic,log.blockNumber,log.blockNumber,'UNKNOWN','MALFORMED_POOL_DECODE'));
      }
    }
  }
  const byPool=new Map();
  for(const pool of pools) if(!byPool.has(pool.poolAddress)) byPool.set(pool.poolAddress,pool);
  return {pools:[...byPool.values()].sort((a,b)=>a.creationBlock-b.creationBlock||a.logIndex-b.logIndex),coverage};
}

function checkAdmission(pools,events=[]){
  if(!AMENDMENT)return;
  const bound=AMENDMENT.policy.lowerBound(pools,events);
  atomicWrite(path.join(ROOT,'budget-admission-latest.json'),bound);
  if(!bound.feasibleLowerBound){
    const error=rpcError('BUDGET_ADMISSION_BLOCKED');
    error.coverage=[makeCoverage('budget',AMENDMENT.stage?'stage-leading-prefix-v1':'original-proof',null,CONFIG.fromBlock,CONFIG.toBlock,'UNKNOWN',error.code)];
    throw error;
  }
}
function assertDiscoveryCoverage(discovery) {
  assertNoCoverageUnknown(discovery.coverage);
  assertCompleteCoverage(discovery.coverage,[
    {scopeType:'factory',scopeId:CONFIG.factories.v2,topic:TOPIC.v2Created,from:CONFIG.fromBlock,to:CONFIG.toBlock},
    {scopeType:'factory',scopeId:CONFIG.factories.v3,topic:TOPIC.v3Created,from:CONFIG.fromBlock,to:CONFIG.toBlock}
  ]);
  checkAdmission(discovery.pools);
}

async function scanPools(rpc, pools, checkpointState, checkpointPath, stopAfterPools = null) {
  const receiptCache=new Map();
  let state={
    cursor:checkpointState.cursor || {poolIndex:0},
    rows:checkpointState.rows || [],
    coverage:checkpointState.coverage || [],
    counts:checkpointState.counts || counts([]),
    pools:checkpointState.pools || []
  };
  if (digest(state.pools) !== digest(pools)) throw new Error('POOL_REGISTRY_MISMATCH');
  for(let i=state.cursor.poolIndex;i<pools.length;i++) {
    const pool=pools[i];
    const topic=pool.protocolVersion==='v2'?TOPIC.v2Swap:TOPIC.v3Swap;
    const from=Math.max(CONFIG.fromBlock,pool.creationBlock);
    const logs=await adaptiveLogs(rpc,{scopeType:'pool',scopeId:pool.poolAddress,topic,from,to:CONFIG.toBlock},state.coverage);
    assertNoCoverageUnknown(state.coverage);
    assertCompleteCoverage(state.coverage,[{scopeType:'pool',scopeId:pool.poolAddress,topic,from,to:CONFIG.toBlock}]);
    checkAdmission(pools,[...state.rows,...logs]);
    const newRows=[];
    for(const log of logs) {
      try {
        await validateReceipt(rpc,log.transactionHash,log,pool,receiptCache);
        newRows.push(decodeSwap(log,pool));
      } catch(error) {
        state.coverage.push(makeCoverage('pool',pool.poolAddress,topic,log.blockNumber,log.blockNumber,'UNKNOWN',error.code||'DECODE_FAILURE'));
        if(AMENDMENT&&error.code==='BUDGET_EXHAUSTED'){
          error.coverage=state.coverage.filter(x=>x.status!=='COMPLETE');
          throw error;
        }
      }
    }
    state.rows=upsertRows(state.rows,newRows);
    state.counts=counts(state.rows);
    if (state.coverage.some(c=>c.status!=='COMPLETE' && c.scopeId===pool.poolAddress.toLowerCase())) {
      const error=new Error('POOL_COVERAGE_UNRESOLVED');
      error.coverage=state.coverage.filter(c=>c.status!=='COMPLETE');
      throw error;
    }
    state.cursor={poolIndex:i+1};
    atomicCheckpoint(checkpointPath,state);
    if(stopAfterPools && state.cursor.poolIndex>=stopAfterPools) {
      return {interrupted:true,state};
    }
  }
  return {interrupted:false,state};
}

function assertAmendedSequence(mode){
  if(!AMENDMENT)return;
  const exists=name=>fs.existsSync(path.join(ROOT,name));
  const total=exists('budget-state-total.json');
  if(mode==='clean-1'){
    if(total||exists('budget-state-clean-1.json')||exists('clean-1.json'))throw rpcError('BUDGET_STATE_INVALID');
  }else if(!total)throw rpcError('BUDGET_STATE_INVALID');
  if(mode==='clean-2' && (!exists('clean-1.json')||exists('budget-state-clean-2.json')||exists('clean-2.json')))
    throw rpcError('AMENDED_SEQUENCE_INVALID');
  if(mode==='interrupted' && (!exists('clean-1.json')||!exists('clean-2.json')||exists('budget-state-interrupted.json')||exists('recovery-checkpoint.json')))
    throw rpcError('AMENDED_SEQUENCE_INVALID');
  if(mode==='resume' && (!exists('interrupted.json')||!exists('budget-state-interrupted.json')||!exists('recovery-checkpoint.json')||exists('resumed.json')||exists('failure-resume.json')))
    throw rpcError('AMENDED_SEQUENCE_INVALID');
  if(mode==='finalize' && (!exists('clean-1.json')||!exists('clean-2.json')||!exists('resumed.json')||!exists('interrupted.json')))
    throw rpcError('AMENDED_SEQUENCE_INVALID');
}
async function runMode(mode) {
  if(!MODES.has(mode)) throw new Error('UNKNOWN_MODE');
  assertAmendedSequence(mode);
  const paths=newRunPaths(mode);
  if(mode==='resume' || mode==='interrupted') {
    // shared durable budget/checkpoint
    paths.checkpoint=path.join(ROOT,'recovery-checkpoint.json');
    paths.budget=path.join(ROOT,'budget-state-interrupted.json');
  }
  if(mode==='clean-1' || mode==='clean-2') {
  }
  const rpc=new Rpc(paths);

  if(mode==='clean-1' || mode==='clean-2') {
    const finalizedHead=await validateCanonicalHead(rpc);
    const discovery=await discoverPools(rpc);
    assertDiscoveryCoverage(discovery);
    const checkpoint={cursor:{poolIndex:0},rows:[],coverage:discovery.coverage,counts:counts([]),pools:discovery.pools};
    atomicCheckpoint(paths.checkpoint,checkpoint);
    const result=await scanPools(rpc,discovery.pools,checkpoint,paths.checkpoint);
    assertNoCoverageUnknown(result.state.coverage);
    const headers=await validateObservedHeaders(rpc,result.state.rows,discovery.pools);
    requirePositive(result.state.rows);
    const crossChecks=await crossCheckEvidence(rpc,result.state.rows);
    const output={
      mode,
      crossChecks,
      requestCounts:rpc.summary(),
      poolCount:discovery.pools.length,
      swapCounts:counts(result.state.rows),
      finalizedHead,
      canonicalEventDigest:canonicalDigest(result.state.rows),
      canonicalPoolDiscoveryDigest:canonicalPoolDigest(discovery.pools),
      canonicalCoverageDigest:canonicalCoverageDigest(result.state.coverage),
      observedHeaderDigest:digest(headers),
      failures:result.state.coverage.filter(x=>x.status!=='COMPLETE'),
      completed:true
    };
    atomicWrite(path.join(ROOT,mode+'.json'),output);
    return output;
  }

  if(mode==='interrupted') {
    fs.rmSync(paths.checkpoint,{force:true});
    fs.rmSync(paths.budget,{force:true});
    const discovery=await discoverPools(rpc);
    assertDiscoveryCoverage(discovery);
    const checkpoint={cursor:{poolIndex:0},rows:[],coverage:discovery.coverage,counts:counts([]),pools:discovery.pools};
    atomicCheckpoint(paths.checkpoint,checkpoint);
    const cutoff=Math.max(1,Math.floor(discovery.pools.length/2));
    const result=await scanPools(rpc,discovery.pools,checkpoint,paths.checkpoint,cutoff);
    const persisted=readCheckpoint(paths.checkpoint);
    if(persisted.cursor.poolIndex !== cutoff || persisted.rows.length===0) throw new Error('PARTIAL_CHECKPOINT_INVALID');
    atomicWrite(path.join(ROOT,'interrupted.json'),{
      mode:'interrupted',
      requestCounts:rpc.summary(),
      poolCount:discovery.pools.length,
      completedPools:persisted.cursor.poolIndex,
      partialRows:persisted.rows.length,
      partialCoverage: persisted.coverage.length
    });
    // Successful deterministic interruption is represented by a deliberate non-zero exit.
    const e=new Error('DETERMINISTIC_INTERRUPT');
    e.code='DETERMINISTIC_INTERRUPT';
    throw e;
  }

  if(mode==='resume') {
    const checkpoint=readCheckpoint(paths.checkpoint);
    const finalizedHead=await validateCanonicalHead(rpc);
    const discovery=await discoverPools(rpc);
    assertDiscoveryCoverage(discovery);
    if (digest(discovery.pools)!==checkpoint.poolRegistryDigest) throw new Error('POOL_REGISTRY_MISMATCH');
    const result=await scanPools(rpc,discovery.pools,checkpoint,paths.checkpoint);
    assertNoCoverageUnknown(result.state.coverage);
    requirePositive(result.state.rows);
    const headers=await validateObservedHeaders(rpc,result.state.rows,discovery.pools);
    const crossChecks=await crossCheckEvidence(rpc,result.state.rows);
    const output={
      mode,
      crossChecks,
      requestCounts:rpc.summary(),
      poolCount:discovery.pools.length,
      swapCounts:counts(result.state.rows),
      finalizedHead,
      canonicalEventDigest:canonicalDigest(result.state.rows),
      canonicalPoolDiscoveryDigest:canonicalPoolDigest(discovery.pools),
      canonicalCoverageDigest:canonicalCoverageDigest(result.state.coverage),
      observedHeaderDigest:digest(headers),
      failures:result.state.coverage.filter(x=>x.status!=='COMPLETE'),
      completed:true
    };
    atomicWrite(path.join(ROOT,'resumed.json'),output);
    return output;
  }

  if(mode==='finalize') {
    const a=read(path.join(ROOT,'clean-1.json'),null);
    const b=read(path.join(ROOT,'clean-2.json'),null);
    const r=read(path.join(ROOT,'resumed.json'),null);
    const interrupted=read(path.join(ROOT,'interrupted.json'),null);
    if(!a||!b||!r||!interrupted) throw new Error('MISSING_RUN_RESULTS');
    for(const run of [a,b,r]) {
      if(!run.completed || run.swapCounts?.v2<1 || run.swapCounts?.v3<1 ||
         run.crossChecks?.length!==2 || run.failures?.length) throw new Error('PROOF_EVIDENCE_INCOMPLETE');
    }
    const total=read(path.join(ROOT,'budget-state-total.json'),null);
    if(!total || total.requests>CONFIG.requestBudget) throw new Error('CUMULATIVE_BUDGET_INVALID');
    if(AMENDMENT){
      AMENDMENT.policy.validateTotal(total,CONFIG_DIGEST);
      if(total.crosscheck.requests<6||total.crosscheck.requests>12)throw rpcError('PROOF_EVIDENCE_INCOMPLETE');
      const modeRequests=[a,b,r].map(x=>x.requestCounts);
      if(modeRequests.some(x=>!Number.isSafeInteger(x?.requests)||!Number.isSafeInteger(x?.failures)) ||
        modeRequests.reduce((sum,x)=>sum+x.requests,0)!==total.requests ||
        modeRequests.reduce((sum,x)=>sum+x.failures,0)!==total.failures ||
        r.requestCounts.cumulativeRequests!==total.requests ||
        r.requestCounts.cumulativeFailures!==total.failures)
        throw rpcError('CUMULATIVE_BUDGET_INVALID');
    }
    const pairs={
      clean1_vs_clean2_event:[a.canonicalEventDigest,b.canonicalEventDigest],
      clean1_vs_resumed_event:[a.canonicalEventDigest,r.canonicalEventDigest],
      clean1_vs_clean2_coverage:[a.canonicalCoverageDigest,b.canonicalCoverageDigest],
      clean1_vs_clean2_pool:[a.canonicalPoolDiscoveryDigest,b.canonicalPoolDiscoveryDigest],
      clean1_vs_resumed_pool:[a.canonicalPoolDiscoveryDigest,r.canonicalPoolDiscoveryDigest]
    };
    if(a.canonicalEventDigest!==b.canonicalEventDigest) throw new Error('CLEAN_EVENT_DIGEST_MISMATCH');
    if(a.canonicalEventDigest!==r.canonicalEventDigest) throw new Error('RECOVERY_EVENT_DIGEST_MISMATCH');
    if(a.canonicalCoverageDigest!==b.canonicalCoverageDigest) throw new Error('CLEAN_COVERAGE_DIGEST_MISMATCH');
    if(a.canonicalCoverageDigest!==r.canonicalCoverageDigest) throw new Error('RECOVERY_COVERAGE_DIGEST_MISMATCH');
    if(a.canonicalPoolDiscoveryDigest!==b.canonicalPoolDiscoveryDigest) throw new Error('CLEAN_POOL_DIGEST_MISMATCH');
    if(a.canonicalPoolDiscoveryDigest!==r.canonicalPoolDiscoveryDigest) throw new Error('RECOVERY_POOL_DIGEST_MISMATCH');
    if(a.observedHeaderDigest!==b.observedHeaderDigest || a.observedHeaderDigest!==r.observedHeaderDigest) throw new Error('HEADER_DIGEST_MISMATCH');
    atomicWrite(path.join(ROOT,'dataset-manifest.json'),{
      config:CONFIG,
      ...(AMENDMENT?.stage?{stageProof:{
        ...AMENDMENT.stage,scope:'first-1000-contiguous-blocks-only',
        stageAssertionsPassed:true,ownerAcceptance:'pending-review',
        originalFullProofAccepted:false
      }}:{}),
      ...(AMENDMENT?{providerAmendment:{
        schema:'weaver-bd07-full-proof-provider-amendment/v1',amendmentSha256:AMENDMENT.amendmentSha256,
        originalProofConfigSha256:AMENDMENT.policy.EXPECTED.originalProofConfigSha256,
        capabilityReceiptSha256:AMENDMENT.policy.EXPECTED.capabilityReceiptSha256,
        crosscheckScope:AMENDMENT.policy.EXPECTED.crosscheckScope,
        freeTierOwnerConfirmed:true,billingIndependentlyVerified:false,paidBudgetUsd:0,
        ...(AMENDMENT.stage?{proofAssertionsPassedInScope:true,originalFullProofAccepted:false}:{proofAssertionsPassed:true}),ownerAcceptance:'pending-review'
      }}:{}),
      paths:{
        clean1:a.requestCounts,
        clean2:b.requestCounts,
        interrupted:interrupted.requestCounts,
        resumed:r.requestCounts
      },
      swapCounts:{
        clean1:a.swapCounts,
        clean2:b.swapCounts,
        resumed:r.swapCounts
      },
      failures:{
        clean1:a.failures,
        clean2:b.failures,
        resumed:r.failures
      },
      digestPairs:pairs,
      assertions:{
        clean1Clean2EventEqual:true,
        clean1ResumedEventEqual:true,
        clean1Clean2CoverageEqual:true,
        clean1ResumedCoverageEqual:true
      },
      cumulativeRequestCounts:total,
      crossChecks:{clean1:a.crossChecks,clean2:b.crossChecks,resumed:r.crossChecks},
      ...(AMENDMENT?{paidBudgetUsd:0,billingIndependentlyVerified:false}:{costUsd:0}),
      economicBuyerClassification:false
    });
    return true;
  }
}

async function main() {
  const mode=process.argv[2] || 'clean-1';
  try {
    await runMode(mode);
  } catch (error) {
    if (error.code === 'DETERMINISTIC_INTERRUPT') {
      process.exitCode=10;
      return;
    }
    // Failure evidence is distinct from a successful result or resumable
    // checkpoint. Never synthesize positive coverage or advance a cursor.
    if(MODES.has(mode)) {
      const paths=newRunPaths(mode);
      atomicWrite(path.join(ROOT,'failure-'+mode+'.json'),{
        mode,completed:false,code:AMENDMENT?safeFailureCode(error):error.code||error.message,
        ...(AMENDMENT?.stage?{stageProof:{...AMENDMENT.stage,stageAssertionsPassed:false,originalFullProofAccepted:false}}:{}),
        unknownCoverage:(error.coverage||[]).filter(c=>c.status!=='COMPLETE'),
        requestCounts:read(paths.budget,{requests:0,failures:0}),
        cumulativeRequestCounts:read(path.join(ROOT,'budget-state-total.json'),{requests:0,failures:0})
      });
    }
    throw error;
  }
}

function safeFailureCode(error){
  const code=error?.code||error?.message;
  // Fixed internal tokens only, never exception text, URLs or response data.
  return typeof code==='string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(code)?code:'AMENDED_PROOF_FAILURE';
}
async function amendedMain(stage=false){
  try{
    const policy=require('./full-proof-amendment.js');
    const authorization=stage?policy.authorizeStage(process.env,CONFIG):policy.authorize(process.env,CONFIG);
    AMENDMENT={...authorization,policy};CONFIG=authorization.config;CONFIG_DIGEST=authorization.digest;
    ROOT=process.env.BD07_RESULTS_ROOT?path.resolve(process.env.BD07_RESULTS_ROOT):path.resolve(__dirname,stage?'../../docs/bd-07-proof/results-stage-leading-prefix-v1':'../../docs/bd-07-proof/results-infura-alchemy-v1');
    fs.mkdirSync(ROOT,{recursive:true});
    await main();
  }catch(error){
    console.error(safeFailureCode(error));
    process.exitCode=1;
  }
}
if (require.main === module) {
  main().catch(error => {
    console.error(error.stack || String(error));
    process.exitCode=1;
  });
}

module.exports = {
  amendedMain, stagedMain:()=>amendedMain(true), CONFIG, TOPIC, word, decodeSwap, decodePool, signed256, signed24,
  canonicalDigest, canonicalPoolDigest, canonicalCoverageDigest, eventId, counts, requirePositive, assertCompleteCoverage,
  validateReceipt, atomicCheckpoint, readCheckpoint, makeCoverage, upsertRows
};
