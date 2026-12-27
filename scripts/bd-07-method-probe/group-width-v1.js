'use strict';
// Capability only. Exact fixed archived sample, no collection or proof.
// Reuse E1's reviewed strict Infura endpoint validator.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {performance}=require('node:perf_hooks');
const {endpoint}=require('./probe-v1.js');
const BRANCH='refs/heads/research/bd07-group-width-capability-v1';
const PLAN_SHA='0e32027c2f6bc0597a03a6b3ce49b40eff116bb312c075847561855754938cb8';
const PLAN_PATH=path.resolve(__dirname,'../../docs/research/buyer-data/references/bd07-group-width-capability-plan-v1.json');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const hash=v=>sha(JSON.stringify(v));
class Refusal extends Error{constructor(code){super(code);this.code=code;}}
const demand=(ok,code)=>{if(!ok)throw new Refusal(code);};
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const hex=(v,n)=>typeof v==='string'&&new RegExp('^0x[0-9a-f]{'+n+'}$','i').test(v);
const qty=v=>typeof v==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(v)&&BigInt(v)<=BigInt(Number.MAX_SAFE_INTEGER);
function num(v){demand(qty(v),'INVALID_QUANTITY');return Number(BigInt(v));}
const tag=n=>'0x'+n.toString(16);
const SHA=/^[a-f0-9]{40}$/;
const bytes=fs.readFileSync(PLAN_PATH);
demand(sha(bytes)===PLAN_SHA,'FIXED_SAMPLE_MANIFEST_MISMATCH');
const PLAN=JSON.parse(bytes);
const LIMITS=Object.freeze({requests:4,estimatedInfuraCredits:770,paidBudgetUsd:0,minSpacingMs:2500,timeoutMs:30000,maxBodyBytes:16*1024*1024});
demand(PLAN.schema==='weaver-bd07-group-width-capability-plan/v1'&&PLAN.chainId===1&&PLAN.fromBlock===20000750&&PLAN.toBlock===20000999&&PLAN.firstHalfCount===22&&
 PLAN.logResultCapExclusive===10000&&PLAN.retry===false&&PLAN.fallback===false&&JSON.stringify(PLAN.limits)===JSON.stringify(LIMITS)&&
 PLAN.pools.length===44&&PLAN.pools.every(p=>hex(p.address,40)&&p.address===p.address.toLowerCase()&&Number.isInteger(p.creationBlock)&&p.creationBlock>=20000000&&p.creationBlock<=PLAN.toBlock)&&
 PLAN.pools.every((p,i)=>i===0||PLAN.pools[i-1].address<p.address),'FIXED_SAMPLE_MANIFEST_INVALID');
const ALL=Object.freeze(PLAN.pools.map(p=>p.address)),HALVES=Object.freeze([Object.freeze(ALL.slice(0,22)),Object.freeze(ALL.slice(22))]);
const CREATED=new Map(PLAN.pools.map(p=>[p.address,p.creationBlock]));
const TOPIC=PLAN.topic;
const schedule=Object.freeze([['eth_chainId',[]],...[ALL,...HALVES].map(address=>['eth_getLogs',[{address,fromBlock:tag(PLAN.fromBlock),toBlock:tag(PLAN.toBlock),topics:[TOPIC]}]])]);
function authorize(env){
 demand(env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_REF===BRANCH&&SHA.test(env.GITHUB_SHA||'')&&
  env.BD07_GROUP_APPROVED_SHA===env.GITHUB_SHA&&env.BD07_GROUP_FREE_TIER_CONFIRMED==='true','MANUAL_GROUP_PROBE_APPROVAL_REQUIRED');
}
function normalizedLogs(raw,addresses){
 demand(Array.isArray(raw)&&raw.length>0&&raw.length<PLAN.logResultCapExclusive,'NONEMPTY_UNCAPPED_LOGS_REQUIRED');
 const rows=[],ids=new Set(),logIds=new Set(),blockHashes=new Map(),txByIndex=new Map(),indexByTx=new Map();
 for(const l of raw){
  demand(obj(l)&&hex(l.address,40)&&hex(l.transactionHash,64)&&hex(l.blockHash,64)&&l.removed===false&&
   Array.isArray(l.topics)&&l.topics.length===3&&l.topics.every(t=>hex(t,64))&&l.topics[0].toLowerCase()===TOPIC&&
   l.topics.slice(1).every(t=>/^0x0{24}[0-9a-f]{40}$/i.test(t))&&hex(l.data,256),'INVALID_V2_SWAP_LOG');
  const row={chainId:1,blockNumber:num(l.blockNumber),blockHash:l.blockHash.toLowerCase(),transactionHash:l.transactionHash.toLowerCase(),
   transactionIndex:num(l.transactionIndex),logIndex:num(l.logIndex),address:l.address.toLowerCase(),topics:l.topics.map(t=>t.toLowerCase()),data:l.data.toLowerCase()};
  demand(addresses.includes(row.address)&&row.blockNumber>=PLAN.fromBlock&&row.blockNumber<=PLAN.toBlock&&row.blockNumber>=CREATED.get(row.address),'LOG_OUTSIDE_FIXED_SAMPLE');
  const eventId=row.transactionHash+':'+row.logIndex,blockLogId=row.blockNumber+':'+row.logIndex,txSlot=row.blockNumber+':'+row.transactionIndex;
  demand(!ids.has(eventId)&&!logIds.has(blockLogId),'DUPLICATE_LOG_IDENTITY');ids.add(eventId);logIds.add(blockLogId);
  demand(!blockHashes.has(row.blockNumber)||blockHashes.get(row.blockNumber)===row.blockHash,'BLOCK_HASH_DISAGREEMENT');
  demand(!txByIndex.has(txSlot)||txByIndex.get(txSlot)===row.transactionHash,'TRANSACTION_SLOT_DISAGREEMENT');
  demand(!indexByTx.has(row.transactionHash)||indexByTx.get(row.transactionHash)===txSlot,'TRANSACTION_POSITION_DISAGREEMENT');
  blockHashes.set(row.blockNumber,row.blockHash);txByIndex.set(txSlot,row.transactionHash);indexByTx.set(row.transactionHash,txSlot);rows.push(row);
 }
 return rows.sort(order);
}
const order=(a,b)=>a.blockNumber-b.blockNumber||a.transactionIndex-b.transactionIndex||a.logIndex-b.logIndex||a.transactionHash.localeCompare(b.transactionHash);
async function readBody(response){
 demand(response.body&&typeof response.body.getReader==='function','BODY_STREAM_INVALID');
 const reader=response.body.getReader(),chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
  demand(size<=LIMITS.maxBodyBytes,'RESPONSE_TOO_LARGE');chunks.push(Buffer.from(value));}}
 catch(error){await reader.cancel().catch(()=>{});throw error;}finally{reader.releaseLock();}
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new Refusal('NON_JSON_RESPONSE');}
}
async function probe({env=process.env,fetcher=globalThis.fetch,clock=()=>performance.now(),pause=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 const r={schema:'weaver-bd07-group-width-capability/v1',sourceSha:SHA.test(env.GITHUB_SHA||'')?env.GITHUB_SHA:null,
  sampleManifestSha256:PLAN_SHA,sourceStageZipSha256:PLAN.stageZipSha256,sourceCheckpointSha256:PLAN.checkpointSha256,
  status:'blocked',completed:false,originalFullProofAccepted:false,originalStageAccepted:false,captureReplayAccepted:false,
  scope:{chainId:1,fromBlock:PLAN.fromBlock,toBlock:PLAN.toBlock,poolCount:44,halfCounts:[22,22],topic:TOPIC},
  limits:LIMITS,requests:0,httpEnvelopes:0,estimatedInfuraCredits:0,freeTierOwnerConfirmed:false,billingIndependentlyVerified:false,
  calls:[],observations:{}};
 let anchor=null,last=null;
 function tick(){const t=clock();demand(Number.isFinite(t)&&(last===null||t>=last),'PACING_FAILED');last=t;return t;}
 async function slow(){
  let now=tick();if(anchor===null)return null;const deadline=anchor+LIMITS.minSpacingMs;demand(deadline>anchor,'PACING_FAILED');
  for(let n=0;now<deadline;n++){demand(n<8,'PACING_FAILED');const before=now;await pause(Math.ceil(deadline-now)+1);now=tick();demand(now>before,'PACING_FAILED');}
  return Math.floor(now-anchor);
 }
 try{
  authorize(env);r.freeTierOwnerConfirmed=true;
  let url;try{url=endpoint(env.BD07_PRIMARY_RPC_URL,'primary');}catch{throw new Refusal('ENDPOINT_INVALID');}
  async function call(){
   const id=r.requests+1;demand(id<=LIMITS.requests,'REQUEST_CEILING');
   const [method,params]=schedule[id-1],cost=method==='eth_chainId'?5:255,spacing=await slow();
   demand(r.estimatedInfuraCredits+cost<=LIMITS.estimatedInfuraCredits,'CREDIT_CEILING');
   r.requests=id;r.httpEnvelopes++;r.estimatedInfuraCredits+=cost;
   const row={id,method,status:'failed',httpStatus:null,spacingMs:spacing,filterAddressCount:method==='eth_getLogs'?params[0].address.length:null};r.calls.push(row);
   let response;try{response=await fetcher(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id,method,params}),
    signal:AbortSignal.timeout(LIMITS.timeoutMs),redirect:'error'});}catch{throw new Refusal('NETWORK_OR_REDIRECT_FAILURE');}
   row.httpStatus=Number.isInteger(response.status)&&response.status>=100&&response.status<=599?response.status:null;
   if(response.status!==200||!response.ok){
    row.retryAfterPresent=Boolean(response.headers?.get('retry-after'));
    throw new Refusal(response.status===429?'RATE_LIMITED':response.status===402?'PAYMENT_REQUIRED':[401,403].includes(response.status)?'AUTH_REFUSED':'HTTP_PROVIDER_FAILURE');
   }
   const body=await readBody(response);anchor=tick();
   demand(obj(body)&&body.jsonrpc==='2.0'&&body.id===id&&Object.hasOwn(body,'error')!==Object.hasOwn(body,'result'),'RPC_ENVELOPE_INVALID');
   if(Object.hasOwn(body,'error')){
    demand(obj(body.error)&&Number.isInteger(body.error.code)&&typeof body.error.message==='string','RPC_ERROR_INVALID');row.rpcErrorCode=body.error.code;
    // This capability check never splits or retries itself: even a legitimate
    // range limit is a blocked representative-method result.
    throw new Refusal([-32601,-32004].includes(body.error.code)?'METHOD_UNSUPPORTED':'RPC_PROVIDER_ERROR');
   }
   return {row,result:body.result};
  }
  const chain=await call();demand(num(chain.result)===1,'WRONG_CHAIN');chain.row.status='verified';
  const group=await call(),grouped=normalizedLogs(group.result,ALL);group.row.status='verified';
  r.observations.groupedCount=grouped.length;r.observations.groupedDigest=hash(grouped);
  const a=await call(),left=normalizedLogs(a.result,HALVES[0]);a.row.status='verified';
  const b=await call(),right=normalizedLogs(b.result,HALVES[1]);b.row.status='verified';
  const union=[...left,...right].sort(order);r.observations.halfCounts=[left.length,right.length];r.observations.halfDigests=[hash(left),hash(right)];r.observations.unionCount=union.length;r.observations.unionDigest=hash(union);
  demand(hash(grouped)===hash(union),'GROUPED_HALVES_LOG_MISMATCH');
  r.observations.uniqueSwapBlocks=new Set(grouped.map(x=>x.blockNumber)).size;
  r.observations.uniqueSwapTransactions=new Set(grouped.map(x=>x.transactionHash)).size;
  r.completed=true;r.status='group-width-capability-passed';
 }catch(error){r.failure=error instanceof Refusal?error.code:'LOCAL_OR_BODY_FAILURE';}
 return r;
}
async function main(){
 const receipt=await probe(),dir=path.resolve(__dirname,'../../docs/bd-07-group-width-results');
 fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'group-width-capability-v1.json'),JSON.stringify(receipt,null,2)+'\n',{mode:0o600});
 console.log(receipt.status,receipt.requests,receipt.failure||'');if(!receipt.completed)process.exitCode=1;
}
if(require.main===module)main().catch(()=>{console.error('GROUP_PROBE_ARTIFACT_FAILURE');process.exitCode=1;});
module.exports={probe,authorize,normalizedLogs,PLAN_SHA,PLAN,ALL,HALVES,BRANCH,schedule,LIMITS,hash};
