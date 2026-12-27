'use strict';
// Standalone method-capability probe. No collector, retries, batch envelopes,
// alternate providers, or caller-configurable live block/filter.
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {performance}=require('node:perf_hooks');
const BRANCH='refs/heads/research/bd07-method-capability-v1';
const BLOCK=20000000, TAG='0x1312d00';
const ADDRESSES=Object.freeze(['0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2','0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48']); // WETH, USDC
const TOPIC='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const BASELINE=Object.freeze({
  blockHash:'0xd24fd73f794058a3807db926d8898c6481e902b7edb91ce0d479d6760f276183',
  parentHash:'0xb390d63aac03bbef75de888d16bd56b91c9291c2a7e38d36ac24731351522bd1',
  timestamp:1717281407,wethCount:36,
  wethDigest:'67db9827116f95b7fc90d2967be1f0254a2da4714bef73ca49ed1511d95a15ca'
});
const SCHEDULE=Object.freeze([
  ['primary','eth_chainId',[]],['independent','eth_chainId',[]],
  ['primary','eth_getBlockByNumber',[TAG,false]],['independent','eth_getBlockByNumber',[TAG,false]],
  ['primary','eth_getLogs',[{fromBlock:TAG,toBlock:TAG,address:ADDRESSES[0],topics:[TOPIC]}]],
  ['primary','eth_getLogs',[{fromBlock:TAG,toBlock:TAG,address:ADDRESSES[1],topics:[TOPIC]}]],
  ['primary','eth_getLogs',[{fromBlock:TAG,toBlock:TAG,address:ADDRESSES,topics:[TOPIC]}]],
  ['independent','eth_getBlockReceipts',[TAG]]
]);
const INFURA=Object.freeze({eth_chainId:5,eth_getBlockByNumber:80,eth_getLogs:255});
const ALCHEMY=Object.freeze({eth_chainId:[0,5],eth_getBlockByNumber:[20,20],eth_getBlockReceipts:[20,500]});
const LIMITS=Object.freeze({requests:8,infuraCredits:850,alchemyBillingCu:40,alchemyThroughputCu:525,
  minSpacingMs:2500,timeoutMs:30000,maxBodyBytes:16*1024*1024,paidBudgetUsd:0});
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
class Refusal extends Error{constructor(code){super(code);this.code=code;}}
function demand(ok,code){if(!ok)throw new Refusal(code);}
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const hex=(x,n)=>typeof x==='string'&&new RegExp('^0x[0-9a-f]{'+n+'}$','i').test(x);
const quantity=x=>typeof x==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(x)&&BigInt(x)<=BigInt(Number.MAX_SAFE_INTEGER);
function num(x){demand(quantity(x),'INVALID_QUANTITY');return Number(BigInt(x));}
const SHA=/^[0-9a-f]{40}$/;
function authorize(env){
  demand(env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_REF===BRANCH&&SHA.test(env.GITHUB_SHA||'')&&
    env.BD07_METHOD_APPROVED_SHA===env.GITHUB_SHA&&env.BD07_METHOD_FREE_TIER_CONFIRMED==='true','MANUAL_METHOD_APPROVAL_REQUIRED');
}
function endpoint(raw,role){
  let u;try{u=new URL(raw);}catch{throw new Refusal('ENDPOINT_INVALID');}
  const primary=role==='primary',host=primary?'mainnet.infura.io':'eth-mainnet.g.alchemy.com';
  demand(typeof raw==='string'&&!/[\s\\]/.test(raw)&&u.protocol==='https:'&&u.hostname===host&&!u.port&&!u.username&&!u.password&&!u.search&&!u.hash&&
    (primary?/^\/v3\/[A-Za-z0-9_-]+\/?$/:/^\/v2\/[A-Za-z0-9_-]+$/).test(u.pathname)&&
    !['demo','docs-demo'].includes(u.pathname.split('/').filter(Boolean).at(-1).toLowerCase()),'ENDPOINT_INVALID');
  return u.href;
}
function header(x,base){
  demand(obj(x)&&num(x.number)===BLOCK&&hex(x.hash,64)&&x.hash.toLowerCase()===base.blockHash&&
    hex(x.parentHash,64)&&x.parentHash.toLowerCase()===base.parentHash&&num(x.timestamp)===base.timestamp&&
    hex(x.receiptsRoot,64)&&Array.isArray(x.transactions)&&x.transactions.length>0&&
    x.transactions.every(t=>hex(t,64)),'BLOCK_HEADER_MISMATCH');
  const transactions=x.transactions.map(y=>y.toLowerCase());
  demand(new Set(transactions).size===transactions.length,'DUPLICATE_HEADER_TX');
  return {number:BLOCK,hash:base.blockHash,parentHash:base.parentHash,timestamp:base.timestamp,receiptsRoot:x.receiptsRoot.toLowerCase(),transactions};
}
function normalizeLog(x,h){
  demand(obj(x)&&num(x.blockNumber)===BLOCK&&hex(x.blockHash,64)&&x.blockHash.toLowerCase()===h.hash&&
    hex(x.transactionHash,64)&&hex(x.address,40)&&x.removed===false&&Array.isArray(x.topics)&&x.topics.length<=4&&
    x.topics.every(t=>hex(t,64))&&typeof x.data==='string'&&/^0x(?:[0-9a-f]{2})*$/i.test(x.data),'LOG_IDENTITY_MISMATCH');
  const transactionIndex=num(x.transactionIndex),transactionHash=x.transactionHash.toLowerCase();
  demand(h.transactions[transactionIndex]===transactionHash,'LOG_TRANSACTION_MISMATCH');
  // Order below is intentionally compatible with the prior WETH capability digest.
  return {blockNumber:BLOCK,blockHash:h.hash,transactionHash,transactionIndex,logIndex:num(x.logIndex),
    address:x.address.toLowerCase(),topics:x.topics.map(t=>t.toLowerCase()),data:x.data.toLowerCase()};
}
const isTarget=(x,addresses)=>addresses.includes(x.address)&&x.topics[0]===TOPIC;
function transfer(x){
  demand(x.topics.length===3&&x.topics.slice(1).every(t=>/^0x0{24}[a-f0-9]{40}$/.test(t))&&hex(x.data,64),'TRANSFER_ABI_MISMATCH');
  return x;
}
function sortedUnique(rows){
  const r=[...rows].sort((a,b)=>a.logIndex-b.logIndex);
  demand(new Set(r.map(x=>x.logIndex)).size===r.length,'DUPLICATE_LOG_INDEX');return r;
}
function logSet(result,h,addresses){
  demand(Array.isArray(result)&&result.length>0&&result.length<10000,'NONEMPTY_UNCAPPED_LOGS_REQUIRED');
  return sortedUnique(result.map(x=>{const y=normalizeLog(x,h);demand(isTarget(y,addresses),'LOG_OUTSIDE_FILTER');return transfer(y);}));
}
function blockReceiptLogs(result,h){
  demand(Array.isArray(result)&&result.length===h.transactions.length,'RECEIPT_COUNT_MISMATCH');
  // Providers may return collections in arbitrary order. Match exact tx indices, then
  // insist on one receipt per header transaction and contiguous global log ordering.
  const byIndex=new Map();
  for(const r of result){
    demand(obj(r)&&num(r.blockNumber)===BLOCK&&hex(r.blockHash,64)&&r.blockHash.toLowerCase()===h.hash&&
      hex(r.transactionHash,64)&&['0x0','0x1'].includes(r.status)&&Array.isArray(r.logs),'RECEIPT_IDENTITY_MISMATCH');
    const i=num(r.transactionIndex);
    demand(h.transactions[i]===r.transactionHash.toLowerCase()&&!byIndex.has(i),'RECEIPT_TRANSACTION_MISMATCH');
    demand(r.status==='0x1'||r.logs.length===0,'FAILED_RECEIPT_WITH_LOGS');
    byIndex.set(i,r.logs);
  }
  const rows=[];
  for(let i=0;i<h.transactions.length;i++){
    demand(byIndex.has(i),'MISSING_RECEIPT');
    for(const raw of byIndex.get(i)){
      const x=normalizeLog(raw,h);demand(x.transactionIndex===i&&x.logIndex===rows.length,'RECEIPT_LOG_SEQUENCE_MISMATCH');rows.push(x);
    }
  }
  return {totalLogs:rows.length,targets:rows.filter(r=>isTarget(r,ADDRESSES)).map(transfer)};
}
async function readBody(response){
  demand(response.body&&typeof response.body.getReader==='function','BODY_STREAM_INVALID');
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;
    size+=value.byteLength;
    demand(size<=LIMITS.maxBodyBytes,'RESPONSE_TOO_LARGE');chunks.push(Buffer.from(value));
  }}catch(error){await reader.cancel().catch(()=>{});throw error;}finally{reader.releaseLock();}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new Refusal('NON_JSON_RESPONSE');}
}
async function probe({env=process.env,fetcher=globalThis.fetch,clock=()=>performance.now(),sleep=ms=>new Promise(r=>setTimeout(r,ms)),baseline=BASELINE}={}){
  // baseline override is solely an injected offline fixture dependency; CLI
  // invokes probe() without options. Live inputs cannot alter sample.
  const r={schema:'weaver-bd07-method-capability/v1',sourceSha:SHA.test(env.GITHUB_SHA||'')?env.GITHUB_SHA:null,
    status:'blocked',completed:false,originalFullProofAccepted:false,originalStageAccepted:false,
    captureReplayAccepted:false,scope:{chainId:1,block:BLOCK,addresses:ADDRESSES,topic:TOPIC},baseline:BASELINE,
    limits:LIMITS,requests:0,httpEnvelopes:0,estimatedInfuraCredits:0,estimatedAlchemyBillingCu:0,estimatedAlchemyThroughputCu:0,
    freeTierOwnerConfirmed:false,billingIndependentlyVerified:false,calls:[],observations:{}};
  let anchor=null,last=null;
  function tick(){const t=clock();demand(Number.isFinite(t)&&(last===null||t>=last),'PACING_FAILED');last=t;return t;}
  async function slow(){
    let now=tick();if(anchor===null)return null;
    const deadline=anchor+LIMITS.minSpacingMs;
    demand(deadline>anchor,'PACING_FAILED');
    for(let n=0;now<deadline;n++){demand(n<8,'PACING_FAILED');const before=now;
      await sleep(Math.ceil(deadline-now)+1);now=tick();demand(now>before,'PACING_FAILED');}
    return Math.floor(now-anchor);
  }
  try{
    authorize(env);r.freeTierOwnerConfirmed=true;
    const urls={primary:endpoint(env.BD07_PRIMARY_RPC_URL,'primary'),independent:endpoint(env.BD07_ALCHEMY_RPC_URL,'independent')};
    async function call(){
      const id=r.requests+1;
      demand(id<=LIMITS.requests,'REQUEST_CEILING');
      const [role,method,params]=SCHEDULE[id-1],spacing=await slow();
      const inf=role==='primary'?INFURA[method]:0,alc=role==='independent'?ALCHEMY[method]:[0,0];
      demand(Number.isInteger(inf)&&Array.isArray(alc)&&
        r.estimatedInfuraCredits+inf<=LIMITS.infuraCredits&&r.estimatedAlchemyBillingCu+alc[0]<=LIMITS.alchemyBillingCu&&
        r.estimatedAlchemyThroughputCu+alc[1]<=LIMITS.alchemyThroughputCu,'CREDIT_CEILING');
      r.requests=id;r.httpEnvelopes++;r.estimatedInfuraCredits+=inf;r.estimatedAlchemyBillingCu+=alc[0];r.estimatedAlchemyThroughputCu+=alc[1];
      const entry={id,role,method,status:'failed',httpStatus:null,spacingMs:spacing};r.calls.push(entry);
      let response;
      try{response=await fetcher(urls[role],{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({jsonrpc:'2.0',id,method,params}),signal:AbortSignal.timeout(LIMITS.timeoutMs),redirect:'error'});}
      catch{throw new Refusal('NETWORK_OR_REDIRECT_FAILURE');}
      entry.httpStatus=Number.isInteger(response.status)&&response.status>=100&&response.status<=599?response.status:null;
      if(response.status!==200||!response.ok){
        entry.retryAfterPresent=Boolean(response.headers?.get('retry-after'));
        throw new Refusal(response.status===429?'RATE_LIMITED':response.status===402?'PAYMENT_REQUIRED':
          [401,403].includes(response.status)?'AUTH_REFUSED':'HTTP_PROVIDER_FAILURE');
      }
      const body=await readBody(response);anchor=tick();
      demand(obj(body)&&body.jsonrpc==='2.0'&&body.id===id&&Object.hasOwn(body,'result')!==Object.hasOwn(body,'error'),'RPC_ENVELOPE_INVALID');
      if(Object.hasOwn(body,'error')){
        demand(obj(body.error)&&Number.isInteger(body.error.code)&&typeof body.error.message==='string','RPC_ERROR_INVALID');
        entry.rpcErrorCode=body.error.code;
        throw new Refusal([-32601,-32004].includes(body.error.code)?'METHOD_UNSUPPORTED':'RPC_PROVIDER_ERROR');
      }
      return {entry,result:body.result};
    }
    for(let i=0;i<2;i++){const {entry,result}=await call();demand(num(result)===1,'WRONG_CHAIN');entry.status='verified';}
    const first=await call(),h=header(first.result,baseline);first.entry.status='verified';
    const second=await call(),other=header(second.result,baseline);
    demand(hash(h)===hash(other),'HEADER_CROSSCHECK_MISMATCH');second.entry.status='verified';
    r.observations.headerDigest=hash(h);r.observations.transactionCount=h.transactions.length;
    const singles=[];
    for(const address of ADDRESSES){
      const {entry,result}=await call(),logs=logSet(result,h,[address]);
      if(address===ADDRESSES[0])demand(logs.length===baseline.wethCount&&hash(logs)===baseline.wethDigest,'WETH_PRIOR_EVIDENCE_MISMATCH');
      singles.push(logs);entry.status='verified';
    }
    const union=sortedUnique(singles.flat()),grouped=await call(),groupedLogs=logSet(grouped.result,h,ADDRESSES);
    demand(hash(union)===hash(groupedLogs),'GROUPED_SINGLE_LOG_MISMATCH');grouped.entry.status='verified';
    r.observations.singleCounts=singles.map(s=>s.length);r.observations.singleUnionDigest=hash(union);
    r.observations.groupedCount=groupedLogs.length;r.observations.groupedDigest=hash(groupedLogs);
    const bulk=await call(),receipt=blockReceiptLogs(bulk.result,h);
    demand(hash(receipt.targets)===hash(groupedLogs),'BULK_RECEIPT_LOG_MISMATCH');bulk.entry.status='verified';
    r.observations.receiptCount=bulk.result.length;r.observations.receiptTotalLogs=receipt.totalLogs;
    r.observations.receiptMatchedCount=receipt.targets.length;r.observations.receiptMatchedDigest=hash(receipt.targets);
    r.status='method-capability-passed';r.completed=true;
  }catch(error){r.failure=error instanceof Refusal?error.code:'LOCAL_OR_BODY_FAILURE';}
  return r;
}
async function main(){
  const receipt=await probe();
  const dir=path.resolve(__dirname,'../../docs/bd-07-method-probe-results');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'method-capability-v1.json'),JSON.stringify(receipt,null,2)+'\n',{mode:0o600});
  console.log(receipt.status,receipt.requests,receipt.failure||'');
  if(!receipt.completed)process.exitCode=1;
}
module.exports={probe,authorize,endpoint,header,normalizeLog,logSet,blockReceiptLogs,hash,BASELINE,ADDRESSES,TOPIC,SCHEDULE,LIMITS,BRANCH,BLOCK,TAG};
if(require.main===module)main().catch(()=>{console.error('METHOD_PROBE_ARTIFACT_FAILURE');process.exitCode=1;});
