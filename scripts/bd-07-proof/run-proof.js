'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const CONFIG = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../docs/bd-07-proof/proof-config.json'), 'utf8'));
const ROOT = path.resolve(__dirname, '../../docs/bd-07-proof/results');
fs.mkdirSync(ROOT, {recursive:true});

const TOPIC = {
  v2Created:'0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9',
  v3Created:'0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118',
  v2Swap:'0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822',
  v3Swap:'0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67'
};

const mode = process.argv[2] || 'clean';
const checkpointPath = process.argv[3] || path.join(ROOT, 'recovery-checkpoint.json');
const telemetryPath = path.join(ROOT, 'telemetry.jsonl');
const budgetPath = process.env.BD07_BUDGET_PATH || path.join(ROOT, `budget-state-${mode}.json`);

function hexBig(h){ return BigInt(h); }
function word(data,i){ const s=2+i*64, h=data.slice(s,s+64); if(h.length!==64) throw new Error('MALFORMED_RESPONSE'); return h; }
function addr(h){ return '0x'+h.slice(-40).toLowerCase(); }
function signed256(h){ const n=BigInt('0x'+h); return n >= (1n<<255n) ? n-(1n<<256n) : n; }
function signed24(h){ const n=Number(BigInt('0x'+h)); const v=n&0xffffff; return v>=0x800000?v-0x1000000:v; }
function stable(v){ return JSON.stringify(v, Object.keys(v).sort()); }
function digest(rows){ return crypto.createHash('sha256').update(rows.map(stable).join('\n')+(rows.length?'\n':''),'utf8').digest('hex'); }
function write(p,v){ fs.writeFileSync(p, JSON.stringify(v,null,2)+'\n'); }
function read(p, fallback){ return fs.existsSync(p)?JSON.parse(fs.readFileSync(p,'utf8')):fallback; }
function logTelemetry(v){ fs.appendFileSync(telemetryPath, stable(v)+'\n'); }

const initialBudget = read(budgetPath,{requests:0});
function consumeBudget(){
  const s=read(budgetPath,{requests:0});
  if(s.requests>=CONFIG.requestBudget) throw Object.assign(new Error('BUDGET_EXHAUSTED'),{code:'BUDGET_EXHAUSTED'});
  s.requests++;
  write(budgetPath,s);
  return s.requests;
}

class Rpc {
  async call(method, params){
    const n=consumeBudget(), t=Date.now();
    try{
      const res=await fetch(CONFIG.rpc.url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:n,method,params})});
      const text=await res.text();
      let body;
      try{ body=JSON.parse(text); }catch(e){ throw Object.assign(new Error('MALFORMED_RESPONSE'),{code:'MALFORMED_RESPONSE'}); }
      if(!res.ok) throw Object.assign(new Error('HTTP_'+res.status),{code:res.status===429?'RATE_LIMITED':'PROVIDER_FAILURE'});
      if(body.error){
        const msg=String(body.error.message||'RPC_ERROR');
        const code=/limit|range|too many/i.test(msg)?'RANGE_OVER_LIMIT':'PROVIDER_FAILURE';
        throw Object.assign(new Error(msg),{code});
      }
      return body.result;
    }catch(e){
      logTelemetry({type:'rpc',method,requestNumber:n,code:e.code||'PROVIDER_FAILURE',elapsedMs:Date.now()-t});
      throw e;
    }
  }
}

function normalize(log){
  return {
    blockNumber:Number(BigInt(log.blockNumber)),
    blockHash:String(log.blockHash).toLowerCase(),
    transactionHash:String(log.transactionHash).toLowerCase(),
    transactionIndex:Number(BigInt(log.transactionIndex)),
    logIndex:Number(BigInt(log.logIndex)),
    address:String(log.address).toLowerCase(),
    topics:(log.topics||[]).map(x=>String(x).toLowerCase()),
    data:String(log.data).toLowerCase()
  };
}

async function logsAdaptive(rpc, address, topic0, from, to, coverage, depth=0){
  const filter={address,fromBlock:'0x'+from.toString(16),toBlock:'0x'+to.toString(16),topics:[topic0]};
  try{
    const logs=await rpc.call('eth_getLogs',[filter]);
    if(!Array.isArray(logs)) throw Object.assign(new Error('MALFORMED_RESPONSE'),{code:'MALFORMED_RESPONSE'});
    coverage.complete.push({from,to});
    return logs.map(normalize);
  }catch(e){
    if(from===to || depth>=16){
      coverage.failed.push({from,to,reason:e.code||'PROVIDER_FAILURE'});
      return [];
    }
    const mid=Math.floor((from+to)/2);
    const left=await logsAdaptive(rpc,address,topic0,from,mid,coverage,depth+1);
    const right=await logsAdaptive(rpc,address,topic0,mid+1,to,coverage,depth+1);
    return left.concat(right);
  }
}

function decodePool(log,version,factory){
  if(version==='v2'){
    if(log.topics.length<3) throw new Error('MALFORMED_RESPONSE');
    return {chainId:1,factoryAddress:factory,creationBlock:log.blockNumber,creationBlockHash:log.blockHash,transactionHash:log.transactionHash,logIndex:log.logIndex,poolAddress:addr(word(log.data,0)),token0:addr(log.topics[1]),token1:addr(log.topics[2]),feeTierOrNull:null,protocolVersion:'v2'};
  }
  if(log.topics.length<4) throw new Error('MALFORMED_RESPONSE');
  return {chainId:1,factoryAddress:factory,creationBlock:log.blockNumber,creationBlockHash:log.blockHash,transactionHash:log.transactionHash,logIndex:log.logIndex,poolAddress:addr(word(log.data,1)),token0:addr(log.topics[1]),token1:addr(log.topics[2]),feeTierOrNull:Number(BigInt(log.topics[3])),protocolVersion:'v3'};
}

function decodeSwap(log,pool){
  const base={chainId:1,blockNumber:log.blockNumber,blockHash:log.blockHash,transactionHash:log.transactionHash,transactionIndex:log.transactionIndex,logIndex:log.logIndex,poolAddress:pool.poolAddress,token0:pool.token0,token1:pool.token1,sender:addr(log.topics[1]),recipient:addr(log.topics[2]),sourceFactory:pool.factoryAddress,protocolVersion:pool.protocolVersion};
  if(pool.protocolVersion==='v2'){
    return {...base,amount0In:hexBig(word(log.data,0)).toString(),amount1In:hexBig(word(log.data,1)).toString(),amount0Out:hexBig(word(log.data,2)).toString(),amount1Out:hexBig(word(log.data,3)).toString()};
  }
  return {...base,amount0:signed256(word(log.data,0)).toString(),amount1:signed256(word(log.data,1)).toString(),sqrtPriceX96:hexBig(word(log.data,2)).toString(),liquidity:hexBig(word(log.data,3)).toString(),tick:signed24(word(log.data,4))};
}

function canonicalSwapRows(rows){
  return rows.slice().sort((a,b)=>a.blockNumber-b.blockNumber||a.transactionIndex-b.transactionIndex||a.logIndex-b.logIndex||a.transactionHash.localeCompare(b.transactionHash));
}
function coverageDigest(cov){
  return digest([
    ...cov.complete.map(x=>({type:'complete',from:x.from,to:x.to})),
    ...cov.failed.map(x=>({type:'failed',from:x.from,to:x.to,reason:x.reason}))
  ].sort((a,b)=>a.from-b.from||a.to-b.to||a.type.localeCompare(b.type)));
}

async function fetchPools(rpc){
  const coverage={complete:[],failed:[]}, pools=[];
  for(const [version,factory,topic] of [['v2',CONFIG.factories.v2,TOPIC.v2Created],['v3',CONFIG.factories.v3,TOPIC.v3Created]]){
    const logs=await logsAdaptive(rpc,factory,topic,CONFIG.fromBlock,CONFIG.toBlock,coverage);
    for(const l of logs){
      try{ pools.push(decodePool(l,version,factory)); }catch(e){ coverage.failed.push({from:l.blockNumber,to:l.blockNumber,reason:'MALFORMED_RESPONSE'}); }
    }
  }
  const byPool=new Map();
  for(const p of pools) if(!byPool.has(p.poolAddress)) byPool.set(p.poolAddress,p);
  return {pools:[...byPool.values()].sort((a,b)=>a.creationBlock-b.creationBlock||a.logIndex-b.logIndex),coverage};
}

async function scanPools(rpc,pools,state,stopAfter){
  const receiptCache=new Map();
  const swaps=[];
  const coverage={complete:[],failed:[]};
  const startIndex=state.nextPoolIndex||0;
  for(let i=startIndex;i<pools.length;i++){
    const p=pools[i];
    const logs=await logsAdaptive(rpc,p.poolAddress,p.protocolVersion==='v2'?TOPIC.v2Swap:TOPIC.v3Swap,Math.max(CONFIG.fromBlock,p.creationBlock),CONFIG.toBlock,coverage);
    for(const l of logs){
      try{
        if(!receiptCache.has(l.transactionHash)) receiptCache.set(l.transactionHash,await rpc.call('eth_getTransactionReceipt',[l.transactionHash]));
        const receipt=receiptCache.get(l.transactionHash);
        if(!receipt) throw Object.assign(new Error('MISSING_RECEIPT'),{code:'MISSING_RECEIPT'});
        if(String(receipt.blockHash).toLowerCase()!==l.blockHash) throw Object.assign(new Error('NON_CANONICAL_BLOCK'),{code:'NON_CANONICAL_BLOCK'});
        swaps.push(decodeSwap(l,p));
      }catch(e){ coverage.failed.push({from:l.blockNumber,to:l.blockNumber,reason:e.code||'MALFORMED_RESPONSE'}); }
    }
    state.nextPoolIndex=i+1;
    state.completedPools=state.nextPoolIndex;
    state.coverage=coverage;
    write(checkpointPath,state);
    if(stopAfter && state.nextPoolIndex>=stopAfter) return {interrupted:true,swaps,coverage};
  }
  return {interrupted:false,swaps,coverage};
}

async function main(){
  const rpc=new Rpc();

  if(mode==='clean-1'||mode==='clean-2'){
    const {pools,coverage:discoveryCoverage}=await fetchPools(rpc);
    const result=await scanPools(rpc,pools,{nextPoolIndex:0,completedPools:0},0);
    const rows=canonicalSwapRows(result.swaps);
    const out={mode,poolCount:pools.length,swapCount:rows.length,uniqueTransactions:new Set(rows.map(x=>x.transactionHash)).size,uniqueEvents:new Set(rows.map(x=>x.transactionHash+':'+x.logIndex)).size,duplicates:rows.length-new Set(rows.map(x=>x.transactionHash+':'+x.logIndex)).size,canonicalDigest:digest(rows),coverageDigest:coverageDigest({complete:[...discoveryCoverage.complete,...result.coverage.complete],failed:[...discoveryCoverage.failed,...result.coverage.failed]})};
    write(path.join(ROOT,mode+'.json'),out);
    console.log(JSON.stringify(out));
    return;
  }

  if(mode==='interrupted'){
    if(fs.existsSync(checkpointPath)) fs.unlinkSync(checkpointPath);
    const {pools,coverage:discoveryCoverage}=await fetchPools(rpc);
    write(path.join(ROOT,'recovery-pools.json'),pools);
    write(checkpointPath,{version:1,nextPoolIndex:0,completedPools:0,totalPools:pools.length,discoveryCoverage});
    const cutoff=Math.max(1,Math.floor(pools.length/2));
    const result=await scanPools(rpc,pools,read(checkpointPath),cutoff);
    write(path.join(ROOT,'interrupted-summary.json'),{poolCount:pools.length,completedPools:read(checkpointPath).completedPools,cutoff,coverageDigest:coverageDigest({complete:[...discoveryCoverage.complete,...result.coverage.complete],failed:[...discoveryCoverage.failed,...result.coverage.failed]})});
    process.exitCode=10;
    return;
  }

  if(mode==='resume'){
    const pools=read(path.join(ROOT,'recovery-pools.json'),[]);
    const state=read(checkpointPath,{nextPoolIndex:0,completedPools:0,discoveryCoverage:{complete:[],failed:[]}});
    const result=await scanPools(rpc,pools,state,0);
    if(result.interrupted) throw new Error('UNEXPECTED_INTERRUPT');
    const rows=canonicalSwapRows(result.swaps);
    const discoveryCoverage=state.discoveryCoverage;
    const out={mode,poolCount:pools.length,completedPools:state.completedPools,swapCount:rows.length,uniqueTransactions:new Set(rows.map(x=>x.transactionHash)).size,uniqueEvents:new Set(rows.map(x=>x.transactionHash+':'+x.logIndex)).size,duplicates:rows.length-new Set(rows.map(x=>x.transactionHash+':'+x.logIndex)).size,canonicalDigest:digest(rows),coverageDigest:coverageDigest({complete:[...discoveryCoverage.complete,...result.coverage.complete],failed:[...discoveryCoverage.failed,...result.coverage.failed]})};
    write(path.join(ROOT,'resumed.json'),out);
    console.log(JSON.stringify(out));
    return;
  }

  if(mode==='finalize'){
    const a=read(path.join(ROOT,'clean-1.json'),null), b=read(path.join(ROOT,'clean-2.json'),null), r=read(path.join(ROOT,'resumed.json'),null);
    if(!a||!b||!r) throw new Error('MISSING_RUN_RESULTS');
    const assertions={
      cleanReplayEqual:a.canonicalDigest===b.canonicalDigest && a.coverageDigest===b.coverageDigest,
      interruptedRecoveryEqual:a.canonicalDigest===r.canonicalDigest && a.coverageDigest===r.coverageDigest,
      noDuplicates:a.duplicates===0 && b.duplicates===0 && r.duplicates===0,
      economicBuyerClassification:false
    };
    write(path.join(ROOT,'assertions-diagnostics.json'),{assertions,clean1:a,clean2:b,resumed:r});
    if(!assertions.cleanReplayEqual||!assertions.interruptedRecoveryEqual||!assertions.noDuplicates) throw new Error('BD07_ASSERTION_FAILURE');
    const budget=read(budgetPath,{requests:0});
    const manifest={config:CONFIG,results:{clean1:a,clean2:b,resumed:r},assertions,budget,provider:CONFIG.rpc.url,costUsd:0};
    write(path.join(ROOT,'dataset-manifest.json'),manifest);
    console.log(JSON.stringify(manifest,null,2));
    return;
  }

  throw new Error('Unknown mode '+mode);
}
main().catch(e=>{console.error(e.stack||String(e));process.exitCode=1;});
