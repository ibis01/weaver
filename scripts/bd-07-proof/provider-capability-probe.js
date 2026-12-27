'use strict';

const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {performance}=require('node:perf_hooks');

const BASE=path.resolve(__dirname,'../../docs/bd-07-proof');
const FROZEN_SHA='7940d782a2a80e125a94bd01cd10196afccfa268643fca28c4cf99762ad63f61';
const BRANCH='refs/heads/docs/bd-00-reference-architecture';
const ROLES=['primary','crosscheck'];
const PROVIDERS=Object.freeze({
  primary:Object.freeze({provider:'Infura',host:'mainnet.infura.io',secret:'BD07_PRIMARY_RPC_URL'}),
  crosscheck:Object.freeze({provider:'PublicNode',host:'ethereum-rpc.publicnode.com',secret:'BD07_CROSSCHECK_RPC_URL'})
});
const PROVIDERS_V2=Object.freeze({
  primary:PROVIDERS.primary,
  crosscheck:Object.freeze({provider:'Alchemy',host:'eth-mainnet.g.alchemy.com',secret:'BD07_ALCHEMY_RPC_URL'})
});
const V1_SHA='721b0a7ee6c04c5dab7795950174c3a4df2c475adf409fe48e3397a0b6e1972a';
const ALCHEMY_CU=Object.freeze({eth_chainId:0,eth_getBlockByNumber:20,eth_getLogs:60,eth_getTransactionReceipt:20});
const ALCHEMY_THROUGHPUT_CU=Object.freeze({...ALCHEMY_CU,eth_chainId:5});
const SCOPE=Object.freeze({
  chainId:1,block:20000000,
  address:'0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
  topic:'0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
});
const LIMIT=10, PACE=1500, TIMEOUT=15000, MAX_PACING_SLEEPS=8;
const CREDITS=Object.freeze({eth_chainId:5,eth_getBlockByNumber:80,eth_getLogs:255,eth_getTransactionReceipt:80});
const SHA=/^[0-9a-f]{40}$/;
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const jsonHash=value=>hash(JSON.stringify(value));
const isObject=value=>value!==null && typeof value==='object' && !Array.isArray(value);
const isHash=value=>typeof value==='string' && /^0x[0-9a-f]{64}$/i.test(value);
const quantity=value=>typeof value==='string' && /^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(value) && BigInt(value)<=BigInt(Number.MAX_SAFE_INTEGER);
const blockTag='0x'+SCOPE.block.toString(16);

class ProbeError extends Error {
  constructor(code) {super(code);this.code=code;}
}
function demand(ok,code){if(!ok)throw new ProbeError(code);}
function loadPlan(version,providers){
  const v1=fs.readFileSync(path.join(BASE,'provider-amendment-v1.json'));
  demand(hash(v1)===V1_SHA,'FROZEN_V1_AMENDMENT_MISMATCH');
  const bytes=version==='v1'?v1:fs.readFileSync(path.join(BASE,'provider-amendment-v2.json'));
  const p=JSON.parse(bytes);
  demand(p.schema==='weaver-bd07-provider-amendment/'+version && p.status==='proposed-capability-only' &&
    p.originalProofConfigSha256===FROZEN_SHA && hash(fs.readFileSync(path.join(BASE,'proof-config.json')))===FROZEN_SHA,
    'FROZEN_CONFIG_OR_AMENDMENT_MISMATCH');
  demand(JSON.stringify(p.primary)===JSON.stringify(providers.primary) &&
    JSON.stringify(p.crosscheck)===JSON.stringify(providers.crosscheck) &&
    JSON.stringify(p.probe)===JSON.stringify({...SCOPE,requestCeiling:LIMIT,minStartIntervalMs:PACE,timeoutMs:TIMEOUT,paidBudgetUsd:0,retry:false}),
    'PROBE_CONFIG_MISMATCH');
  if(version==='v2')demand(p.previousAmendmentSha256===V1_SHA &&
    JSON.stringify(p.alchemyBillingCu)===JSON.stringify(ALCHEMY_CU) &&
    JSON.stringify(p.alchemyThroughputCu)===JSON.stringify(ALCHEMY_THROUGHPUT_CU),'PROBE_CONFIG_MISMATCH');
  return hash(bytes);
}
function authorize(env,version){
  demand(env?.GITHUB_EVENT_NAME==='workflow_dispatch' && env?.GITHUB_REF===BRANCH &&
    SHA.test(env?.GITHUB_SHA||'') && env?.BD07_PROBE_APPROVED_SHA===env.GITHUB_SHA &&
    env?.BD07_PROBE_FREE_TIER_CONFIRMED==='true' &&
    (version==='v2' ? env?.BD07_PROBE_VERSION==='v2' : env?.BD07_PROBE_VERSION===undefined),
    'MANUAL_PROBE_APPROVAL_REQUIRED');
}
function validateEndpoint(role,value,providers){
  demand(typeof value==='string' && value.length>0,'PROVIDER_SECRET_MISSING');
  let u;
  try{u=new URL(value);}catch{throw new ProbeError('PROVIDER_ENDPOINT_INVALID');}
  demand(u.protocol==='https:' && u.hostname===providers[role].host && !u.username && !u.password &&
    !u.port && !u.hash && !/[\s\\]/.test(value),'PROVIDER_ENDPOINT_INVALID');
  if(role==='primary'){
    demand(/^\/v3\/[a-zA-Z0-9_-]+\/?$/.test(u.pathname) && !u.search,'PROVIDER_ENDPOINT_INVALID');
  }else if(providers[role].provider==='Alchemy'){
    demand(/^\/v2\/[a-zA-Z0-9_-]+$/.test(u.pathname) && !u.search &&
      !['demo','docs-demo'].includes(u.pathname.slice(4).toLowerCase()),'PROVIDER_ENDPOINT_INVALID');
  }else{
    // Provider-issued authenticated RPC URL only. Do not invent a token
    // syntax: if dashboard authentication needs a header, stop for review.
    demand(u.pathname.split('/').some(Boolean) ||
      [...u.searchParams.values()].some(v=>v.length>0),'PROVIDER_AUTHENTICATED_URL_REQUIRED');
  }
  return u.href;
}
function header(value,expected){
  demand(isObject(value) && quantity(value.number) && isHash(value.hash) && isHash(value.parentHash) &&
    quantity(value.timestamp),'INVALID_BLOCK_HEADER');
  const number=Number(BigInt(value.number));
  demand(expected===null?number>=SCOPE.block:number===expected,'HISTORICAL_BLOCK_OR_FINALITY_MISMATCH');
  return {number,hash:value.hash.toLowerCase(),parentHash:value.parentHash.toLowerCase(),timestamp:Number(BigInt(value.timestamp))};
}
function normalizeLog(value,historical){
  demand(isObject(value) && quantity(value.blockNumber) && Number(BigInt(value.blockNumber))===SCOPE.block &&
    isHash(value.blockHash) && value.blockHash.toLowerCase()===historical.hash &&
    isHash(value.transactionHash) && quantity(value.logIndex) && quantity(value.transactionIndex) &&
    typeof value.address==='string' && value.address.toLowerCase()===SCOPE.address &&
    value.removed===false && Array.isArray(value.topics) && value.topics.length===3 &&
    typeof value.topics[0]==='string' && value.topics[0].toLowerCase()===SCOPE.topic &&
    value.topics.slice(1).every(x=>typeof x==='string' && /^0x0{24}[0-9a-f]{40}$/i.test(x)) &&
    typeof value.data==='string' && /^0x[0-9a-f]{64}$/i.test(value.data),'INVALID_OR_OUT_OF_SCOPE_LOG');
  return {blockNumber:SCOPE.block,blockHash:value.blockHash.toLowerCase(),
    transactionHash:value.transactionHash.toLowerCase(),transactionIndex:Number(BigInt(value.transactionIndex)),
    logIndex:Number(BigInt(value.logIndex)),address:SCOPE.address,
    topics:value.topics.map(x=>x.toLowerCase()),data:value.data.toLowerCase()};
}
function normalizeLogs(value,historical){
  demand(Array.isArray(value) && value.length>0 && value.length<=10000,'NONEMPTY_BOUNDED_LOGS_REQUIRED');
  const rows=value.map(x=>normalizeLog(x,historical)).sort((a,b)=>a.logIndex-b.logIndex);
  demand(new Set(rows.map(x=>x.logIndex)).size===rows.length,'DUPLICATE_LOG_INDEX');
  return rows;
}
function validateReceipt(value,selected,historical){
  // Retain the exact original predicates. Record only fixed boolean checks,
  // not raw values (even apparently hex-shaped values may be untrusted).
  const object=isObject(value);
  const checks={
    object,
    transactionHash:object && isHash(value.transactionHash) && value.transactionHash.toLowerCase()===selected.transactionHash,
    blockHash:object && isHash(value.blockHash) && value.blockHash.toLowerCase()===historical.hash,
    blockNumber:object && quantity(value.blockNumber) && Number(BigInt(value.blockNumber))===SCOPE.block,
    transactionIndex:object && quantity(value.transactionIndex) && Number(BigInt(value.transactionIndex))===selected.transactionIndex,
    successStatus:object && value.status==='0x1',
    logsArray:object && Array.isArray(value.logs)
  };
  if(!Object.values(checks).every(Boolean)){
    const error=new ProbeError('RECEIPT_IDENTITY_MISMATCH');
    error.receiptIdentityChecks=checks;
    throw error;
  }
  const matches=value.logs.filter(x=>isObject(x) && quantity(x.logIndex) && Number(BigInt(x.logIndex))===selected.logIndex);
  demand(matches.length===1 && JSON.stringify(normalizeLog(matches[0],historical))===JSON.stringify(selected),'RECEIPT_LOG_MISMATCH');
}
function classifyStatus(status){
  if(status===429)return 'RATE_LIMITED';
  if(status===402)return 'FREE_QUOTA_OR_PAYMENT_REQUIRED';
  if(status===401 || status===403)return 'PROVIDER_AUTH_REFUSED';
  return 'HTTP_PROVIDER_FAILURE';
}
// Shared engine behind the two fixed-version entrypoints. Tests inject a mock fetcher and a fake monotonic
// clock; there are no CLI switches, alternate URLs, retries, or fallback calls.
async function runProbeVersion(version,{env=process.env,fetcher=globalThis.fetch,clock=()=>performance.now(),pause=ms=>new Promise(r=>setTimeout(r,ms))}={}){
  const providers=version==='v2'?PROVIDERS_V2:PROVIDERS;
  const receipt={
    schema:'weaver-bd07-capability-receipt/'+version,status:'blocked',completed:false,fullProofAccepted:false,
    sourceSha:SHA.test(env?.GITHUB_SHA||'')?env.GITHUB_SHA:null,amendmentSha256:null,originalProofConfigSha256:FROZEN_SHA,
    scope:SCOPE,requestCeiling:LIMIT,requests:0,providerCounts:{primary:0,crosscheck:0},
    estimatedInfuraCredits:0,paidBudgetUsd:0,freeTierOwnerConfirmed:false,billingIndependentlyVerified:false,
    calls:[],observations:{primary:{provider:providers.primary.provider},crosscheck:{provider:providers.crosscheck.provider}}
  };
  if(version==='v2'){
    receipt.previousAmendmentSha256=V1_SHA;
    receipt.estimatedAlchemyBillingCu=0;
    receipt.estimatedAlchemyThroughputCu=0;
  }
  let context=null;
  try{
    authorize(env,version);
    receipt.freeTierOwnerConfirmed=true;
    receipt.amendmentSha256=loadPlan(version,providers);
    const urls=Object.fromEntries(ROLES.map(role=>[role,validateEndpoint(role,env[providers[role].secret],providers)]));
    let lastPaceAnchor=null,lastObserved=null;
    function readMonotonic(){
      const t=clock();
      demand(Number.isFinite(t) && (lastObserved===null || t>=lastObserved),'PACING_FAILED');
      lastObserved=t;
      return t;
    }
    async function waitUntilDeadline(){
      let now=readMonotonic();
      if(lastPaceAnchor===null)return;
      const deadline=lastPaceAnchor+PACE;
      demand(Number.isFinite(deadline) && deadline>lastPaceAnchor,'PACING_FAILED');
      // Timers can wake fractionally early even after rounding. Wait
      // again against the SAME monotonic deadline, never lower the 1.5s
      // threshold. The small extra millisecond makes rounding conservative.
      // A stalled/backwards clock or repeatedly early timer fails closed.
      for(let sleeps=0;now<deadline;sleeps++){
        demand(sleeps<MAX_PACING_SLEEPS,'PACING_FAILED');
        const before=now;
        try{await pause(Math.max(1,Math.ceil(deadline-now))+1);}
        catch{throw new ProbeError('PACING_FAILED');}
        now=readMonotonic();
        demand(now>before,'PACING_FAILED');
      }
    }
    async function call(role,method,params){
      demand(ROLES.includes(role) && Object.hasOwn(CREDITS,method),'RPC_METHOD_NOT_ALLOWED');
      demand(receipt.requests<LIMIT,'PROBE_REQUEST_LIMIT');
      const id=receipt.requests+1;
      // A rejected pace is not a provider call; identify the unissued
      // attempt separately instead of reusing the preceding RPC status.
      context={provider:role,method,requestNumber:id,issued:false,httpStatus:null,rpcErrorCode:null,retryAfterPresent:false};
      await waitUntilDeadline();
      const options={
        method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({jsonrpc:'2.0',id,method,params}),
        redirect:'error',signal:AbortSignal.timeout(TIMEOUT)
      };
      const start=readMonotonic();
      const spacing=lastPaceAnchor===null?null:start-lastPaceAnchor;
      demand(spacing===null || spacing>=PACE,'PACING_FAILED');
      receipt.requests=id;
      receipt.providerCounts[role]++;
      if(role==='primary')receipt.estimatedInfuraCredits+=CREDITS[method];
      else if(version==='v2'){
        receipt.estimatedAlchemyBillingCu+=ALCHEMY_CU[method];
        receipt.estimatedAlchemyThroughputCu+=ALCHEMY_THROUGHPUT_CU[method];
      }
      context.issued=true;
      const row={provider:role,method,requestNumber:id,status:'failed',httpStatus:null,
        monotonicSpacingMs:spacing===null?null:Math.floor(spacing)};
      receipt.calls.push(row);
      let res;
      try{
        res=await fetcher(urls[role],options);
      }catch{throw new ProbeError('NETWORK_OR_REDIRECT_FAILURE');}
      context.httpStatus=Number.isInteger(res.status)?res.status:null;
      row.httpStatus=context.httpStatus;
      // Anchor the next deadline no earlier than receipt of this response.
      // This is intentionally stricter than start-to-start pacing: even
      // scheduling delay before fetch or an in-flight request cannot shrink
      // the next inter-start minimum. Recorded spacing is a lower bound.
      lastPaceAnchor=readMonotonic();
      if(!res.ok || res.status!==200){
        context.retryAfterPresent=Boolean(res.headers?.get?.('retry-after'));
        throw new ProbeError(classifyStatus(context.httpStatus));
      }
      let body;
      try{
        const text=await res.text();
        demand(Buffer.byteLength(text)<=2*1024*1024,'RESPONSE_TOO_LARGE');
        body=JSON.parse(text);
      }catch(error){
        if(error instanceof ProbeError)throw error;
        throw new ProbeError('NON_JSON_OR_BODY_FAILURE');
      }
      demand(isObject(body) && body.jsonrpc==='2.0' && body.id===id &&
        Object.hasOwn(body,'error')!==Object.hasOwn(body,'result'),'INVALID_RPC_ENVELOPE');
      if(Object.hasOwn(body,'error')){
        demand(isObject(body.error) && Number.isInteger(body.error.code) && typeof body.error.message==='string','INVALID_RPC_ERROR');
        context.rpcErrorCode=body.error.code;
        throw new ProbeError('RPC_PROVIDER_ERROR');
      }
      return {result:body.result,row};
    }
    const historical={},logs={};
    for(const role of ROLES){
      const {result,row}=await call(role,'eth_chainId',[]);
      demand(quantity(result) && Number(BigInt(result))===SCOPE.chainId,'CHAIN_ID_MISMATCH');
      receipt.observations[role].chainId=SCOPE.chainId;row.status='verified';
    }
    for(const role of ROLES){
      const {result,row}=await call(role,'eth_getBlockByNumber',['finalized',false]);
      receipt.observations[role].finalized=header(result,null);row.status='verified';
    }
    for(const role of ROLES){
      const {result,row}=await call(role,'eth_getBlockByNumber',[blockTag,false]);
      historical[role]=header(result,SCOPE.block);
      receipt.observations[role].historical=historical[role];row.status='verified';
    }
    demand(JSON.stringify(historical.primary)===JSON.stringify(historical.crosscheck),'INDEPENDENT_HISTORICAL_HEADER_MISMATCH');
    for(const role of ROLES){
      const {result,row}=await call(role,'eth_getLogs',[{fromBlock:blockTag,toBlock:blockTag,address:SCOPE.address,topics:[SCOPE.topic]}]);
      logs[role]=normalizeLogs(result,historical[role]);
      receipt.observations[role].logCount=logs[role].length;
      receipt.observations[role].logDigest=jsonHash(logs[role]);row.status='verified';
    }
    demand(receipt.observations.primary.logDigest===receipt.observations.crosscheck.logDigest,'INDEPENDENT_LOG_DIGEST_MISMATCH');
    const selected=logs.primary[0];
    receipt.selectedLog={transactionHash:selected.transactionHash,logIndex:selected.logIndex,logDigest:jsonHash(selected)};
    for(const role of ROLES){
      const {result,row}=await call(role,'eth_getTransactionReceipt',[selected.transactionHash]);
      validateReceipt(result,selected,historical[role]);
      receipt.observations[role].receiptVerified=true;row.status='verified';
    }
    demand(receipt.requests===LIMIT && ROLES.every(role=>receipt.providerCounts[role]===5),'PROBE_PLAN_INCOMPLETE');
    receipt.status='capability-passed';
    receipt.completed=true;
  }catch(error){
    // Never copy the provider's message/body, URL, credentials, exceptions,
    // stack traces, or raw Retry-After value into logs or artifacts.
    receipt.failure={code:error instanceof ProbeError?error.code:'LOCAL_PROBE_FAILURE',...(context||{})};
    if(error instanceof ProbeError && error.code==='RECEIPT_IDENTITY_MISMATCH')
      receipt.failure.receiptIdentityChecks=error.receiptIdentityChecks;
  }
  return receipt;
}
function runProbe(options){return runProbeVersion('v1',options);}
function runProbeV2(options){return runProbeVersion('v2',options);}
async function main(version='v1'){
  const receipt=await runProbeVersion(version);
  const dir=path.join(BASE,'capability-results');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'provider-capability-'+version+'.json'),JSON.stringify(receipt,null,2)+'\n');
  console.log(JSON.stringify({status:receipt.status,requests:receipt.requests,requestCeiling:receipt.requestCeiling,
    failureCode:receipt.failure?.code||null}));
  if(!receipt.completed)process.exitCode=1;
}
if(require.main===module){
  main().catch(()=>{console.error('LOCAL_PROBE_ARTIFACT_FAILURE');process.exitCode=1;});
}
module.exports={runProbe,runProbeV2,mainV2:()=>main('v2')};
