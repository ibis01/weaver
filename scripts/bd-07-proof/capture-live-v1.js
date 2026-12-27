'use strict';
// Guarded capture-once transport candidate. Not registered on any workflow.
// The only network entrypoint requires exact owner-approved workflow dispatch.
// Unit tests use mockCapture() with mandatory injected fetch/clock/sleep.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {performance}=require('node:perf_hooks');
const E=require('./capture-replay-v1'),A=require('./capture-acquisition-v1');
const {endpoint}=require('../bd-07-method-probe/probe-v1');
const Group=require('../bd-07-method-probe/group-width-v1');
const BASE=path.resolve(__dirname,'../../docs/bd-07-proof');
const PLAN_SHA='bbdf40e87ebdb20cb59f015f1a2dda8c1d5941c2f812c8bc81d11985b40b4154';
const BRANCH='refs/heads/docs/bd-00-reference-architecture';
const GROUP_PLAN=path.resolve(BASE,'../research/buyer-data/references/bd07-group-width-capability-plan-v1.json');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const fail=code=>{throw Object.assign(new Error(code),{code});};
const demand=(ok,code)=>{if(!ok)fail(code);};
const eq=(a,b)=>E.digest(a)===E.digest(b);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const hex=(x,n)=>typeof x==='string'&&new RegExp('^0x[0-9a-f]{'+n+'}$','i').test(x);
const quantity=x=>typeof x==='string'&&x.length<=16&&/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(x)&&BigInt(x)<=BigInt(Number.MAX_SAFE_INTEGER);
const SHA=/^[a-f0-9]{40}$/;
const planBytes=fs.readFileSync(path.join(BASE,'capture-live-plan-v1.json'));
demand(sha(planBytes)===PLAN_SHA,'LIVE_CAPTURE_PLAN_MISMATCH');
const P=JSON.parse(planBytes);
for(const [file,hash] of [
 [GROUP_PLAN,P.groupWidthPlanSha256],
 [path.join(BASE,'group-width-evidence/run-52160821880/group-width.zip'),P.groupWidthArtifactSha256],
 [path.join(BASE,'group-width-evidence/run-52160821880/group-width-capability-v1.json'),P.groupWidthReceiptSha256]
])demand(sha(fs.readFileSync(file))===hash,'GROUP_WIDTH_LINEAGE_MISMATCH');
demand(P.e0PlanSha256===E.PLAN_SHA&&P.chainId===E.PLAN.chainId&&P.fromBlock===E.PLAN.fromBlock&&P.toBlock===E.PLAN.toBlock&&
 P.requestCeiling===A.CAP.logicalRequests&&P.estimatedInfuraCreditCeiling===A.CAP.primaryCredits&&P.estimatedAlchemyBillingCuCeiling===A.CAP.independentBillingCu&&
 P.estimatedAlchemyThroughputCuCeiling===A.CAP.independentThroughputCu&&P.paidBudgetUsd===0&&P.maxResponseBytes===A.CAP.maxResponseBytes&&
 P.maxCapturedResultBytes===A.CAP.maxCapturedResultBytes&&P.minPrimarySpacingMs===E.PLAN.proposedMinPrimarySpacingMs&&
 P.minIndependentSpacingMs===E.PLAN.proposedMinIndependentSpacingMs&&P.retry===false&&P.fallback===false&&P.liveMultiReplay===false,'LIVE_CAPTURE_PLAN_MISMATCH');
const safeQ=x=>{demand(quantity(x),'RPC_RESULT_INVALID');return x.toLowerCase();};
const safeH=(x,n)=>{demand(hex(x,n),'RPC_RESULT_INVALID');return x.toLowerCase();};
const num=x=>Number(BigInt(x));
function authorize(env){
 demand(env.GITHUB_ACTIONS==='true'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_REF===BRANCH&&SHA.test(env.GITHUB_SHA||'')&&
  env.BD07_CAPTURE_APPROVED_SHA===env.GITHUB_SHA&&env.BD07_CAPTURE_FREE_TIER_CONFIRMED==='true'&&env.BD07_CAPTURE_VERSION==='v1','MANUAL_CAPTURE_APPROVAL_REQUIRED');
}
function requestAllowed(q){
 demand(obj(q)&&q.jsonrpc==='2.0'&&Number.isSafeInteger(q.id)&&q.id>=1&&q.id<=P.requestCeiling&&
  ['primary','independent'].includes(q.role)&&Array.isArray(q.params)&&Object.hasOwn(E.PLAN[q.role].methods,q.method),'RPC_REQUEST_NOT_ALLOWED');
 const p=q.params,n=x=>quantity(x)&&num(x)>=P.fromBlock&&num(x)<=P.toBlock;
 if(q.method==='eth_chainId')demand(p.length===0,'RPC_REQUEST_NOT_ALLOWED');
 else if(q.method==='eth_getBlockByNumber')demand(p.length===2&&p[1]===false&&(p[0]==='finalized'||n(p[0])),'RPC_REQUEST_NOT_ALLOWED');
 else if(q.method==='eth_getTransactionReceipt')demand(q.role==='primary'&&p.length===1&&hex(p[0],64),'RPC_REQUEST_NOT_ALLOWED');
 else if(q.method==='eth_getBlockReceipts')demand(q.role==='independent'&&p.length===1&&n(p[0]),'RPC_REQUEST_NOT_ALLOWED');
 else if(q.method==='eth_getLogs'){
  const f=p[0];demand(q.role==='primary'&&p.length===1&&obj(f)&&Object.keys(f).sort().join()==='address,fromBlock,toBlock,topics'&&n(f.fromBlock)&&n(f.toBlock)&&num(f.fromBlock)<=num(f.toBlock)&&
   Array.isArray(f.topics)&&f.topics.length===1,'RPC_REQUEST_NOT_ALLOWED');
  if(typeof f.address==='string')demand(['v2','v3'].some(v=>f.address===E.PLAN.factories[v]&&f.topics[0]===E.TOPIC[v+'Created']),'RPC_REQUEST_NOT_ALLOWED');
  else demand(Array.isArray(f.address)&&f.address.length>0&&f.address.length<=E.PLAN.addressGroupSize&&f.address.every((x,i)=>hex(x,40)&&x===x.toLowerCase()&&(i===0||f.address[i-1]<x))&&
   [E.TOPIC.v2Swap,E.TOPIC.v3Swap].includes(f.topics[0])&&num(f.toBlock)-num(f.fromBlock)+1<=E.PLAN.windowBlocks,'RPC_REQUEST_NOT_ALLOWED');
 }else fail('RPC_REQUEST_NOT_ALLOWED');
}
function safeLog(x){
 demand(obj(x)&&x.removed===false&&Array.isArray(x.topics)&&x.topics.length<=4&&typeof x.data==='string'&&/^0x(?:[0-9a-f]{2})*$/i.test(x.data),'RPC_RESULT_INVALID');
 return {address:safeH(x.address,40),blockHash:safeH(x.blockHash,64),transactionHash:safeH(x.transactionHash,64),
  blockNumber:safeQ(x.blockNumber),transactionIndex:safeQ(x.transactionIndex),logIndex:safeQ(x.logIndex),
  topics:x.topics.map(v=>safeH(v,64)),data:x.data.toLowerCase(),removed:false};
}
function safeReceipt(x){
 demand(obj(x)&&['0x0','0x1'].includes(x.status)&&Array.isArray(x.logs),'RPC_RESULT_INVALID');
 return {transactionHash:safeH(x.transactionHash,64),transactionIndex:safeQ(x.transactionIndex),blockNumber:safeQ(x.blockNumber),
  blockHash:safeH(x.blockHash,64),status:x.status,logs:x.logs.map(safeLog)};
}
function safeResult(method,x){
 if(method==='eth_chainId')return safeQ(x);
 if(method==='eth_getBlockByNumber'){
  demand(obj(x)&&Array.isArray(x.transactions),'RPC_RESULT_INVALID');
  return {number:safeQ(x.number),hash:safeH(x.hash,64),parentHash:safeH(x.parentHash,64),transactions:x.transactions.map(t=>safeH(t,64)),
   timestamp:safeQ(x.timestamp),receiptsRoot:safeH(x.receiptsRoot,64)};
 }
 if(method==='eth_getLogs'){demand(Array.isArray(x),'RPC_RESULT_INVALID');return x.map(safeLog);}
 if(method==='eth_getBlockReceipts'){demand(Array.isArray(x),'RPC_RESULT_INVALID');return x.map(safeReceipt);}
 if(method==='eth_getTransactionReceipt')return safeReceipt(x);
 fail('RPC_REQUEST_NOT_ALLOWED');
}
async function readBody(response,signal){
 demand(response.body&&typeof response.body.getReader==='function','RPC_RESULT_INVALID');
 const reader=response.body.getReader(),chunks=[];let bytes=0;
 try{while(true){
  if(signal.aborted)fail('RPC_TIMEOUT');const {done,value}=await reader.read();if(done)break;
  bytes+=value.byteLength;demand(bytes<=P.maxResponseBytes,'RESPONSE_TOO_LARGE');chunks.push(Buffer.from(value));
 }}catch(error){await reader.cancel().catch(()=>{});if(signal.aborted)fail('RPC_TIMEOUT');throw error;}finally{reader.releaseLock();}
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{fail('NON_JSON_RESPONSE');}
}
function sanitizeEnvelope(q,b){
 demand(obj(b)&&b.jsonrpc==='2.0'&&b.id===q.id&&Object.hasOwn(b,'result')!==Object.hasOwn(b,'error'),'RPC_ENVELOPE_INVALID');
 if(Object.hasOwn(b,'error')){
  demand(obj(b.error)&&Number.isInteger(b.error.code)&&typeof b.error.message==='string','INVALID_RPC_ERROR');
  // Keep only allowlisted provider classifications, never untrusted error
  // text (it could contain a credential or an endpoint). Retain code.
  const cls=q.role==='primary'&&q.method==='eth_getLogs'?A.rangeError(b.error.code,b.error.message):null;
  return {jsonrpc:'2.0',id:q.id,error:{code:b.error.code,message:cls==='QUERY_DURATION_LIMIT'?'query timeout exceeded':cls==='QUERY_RESULT_LIMIT'?'query returned more than 10000 results':'RPC_PROVIDER_ERROR'}};
 }
 return {jsonrpc:'2.0',id:q.id,result:safeResult(q.method,b.result)};
}
function makeTransport({env,fetcher,clock,start,telemetry,onIssued=null}){
 let urls;
 try{urls={primary:endpoint(env.BD07_PRIMARY_RPC_URL,'primary'),independent:endpoint(env.BD07_ALCHEMY_RPC_URL,'crosscheck')};}
 catch{fail('ENDPOINT_INVALID');}
 return async q=>{
  requestAllowed(q);
  const remaining=P.maxCaptureWallMs-(clock()-start);
  demand(remaining>0,'WALL_TIME_EXHAUSTED');
  demand(telemetry.length<P.requestCeiling&&q.id===telemetry.length+1,'RPC_REQUEST_NOT_ALLOWED');
  // This is the real HTTP issuance counter, distinct from reserved logical
  // attempts in the acquisition core. No retry, fallback, or batch.
  const row={id:q.id,role:q.role,method:q.method,httpStatus:null,status:'failed'};
  if(onIssued)await onIssued(q);telemetry.push(row);
  const signal=AbortSignal.timeout(Math.max(1,Math.min(P.perRequestTimeoutMs,Math.floor(remaining))));
  let response;
  try{response=await fetcher(urls[q.role],{method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({jsonrpc:q.jsonrpc,id:q.id,method:q.method,params:q.params}),redirect:'error',signal});}
  catch{fail(signal.aborted?'RPC_TIMEOUT':'NETWORK_OR_REDIRECT_FAILURE');}
  row.httpStatus=Number.isInteger(response.status)&&response.status>=100&&response.status<=599?response.status:null;
  if(response.status!==200||!response.ok){
   row.retryAfterPresent=Boolean(response.headers?.get('retry-after'));
   return {httpStatus:row.httpStatus,retryAfterPresent:row.retryAfterPresent};
  }
  const b=sanitizeEnvelope(q,await readBody(response,signal));
  row.status=Object.hasOwn(b,'result')?'success-envelope':'rpc-error-envelope';
  return {httpStatus:200,body:b};
 };
}
function headerFieldsCrosscheck(t){
 const primary=new Map(t.attempts.filter(a=>a.role==='primary'&&a.method==='eth_getBlockByNumber'&&a.params[0]!=='finalized'&&a.outcome==='success').map(a=>[a.params[0],a.result]));
 for(const a of t.attempts.filter(a=>a.role==='independent'&&a.method==='eth_getBlockByNumber'&&a.params[0]!=='finalized'&&a.outcome==='success')){
  demand(primary.has(a.params[0])&&eq(primary.get(a.params[0]),a.result),'FULL_SELECTED_HEADER_MISMATCH');
 }
}
function priorRegistryCheck(pools){
 const ordered=[...pools].sort((a,b)=>a.creationBlock-b.creationBlock||a.logIndex-b.logIndex||a.poolAddress.localeCompare(b.poolAddress));
 demand(ordered.length===P.priorObservedPoolCount&&E.digest(ordered)===P.priorObservedRegistryCanonicalDigest,'PRIOR_POOL_REGISTRY_MISMATCH');
}
function priorInventoryCheck(roots,metrics){
 demand(metrics.blocks.length>=P.priorKnownMinimum.primaryHeaders&&metrics.swapBlocks.length>=P.priorKnownMinimum.independentBulkReceipts,'PRIOR_OBSERVED_BLOCK_INVENTORY_MISMATCH');
 const selected=roots.filter(q=>q.method==='eth_getLogs'&&Array.isArray(q.params[0].address)&&eq(q.params[0].address,Group.ALL)&&
  q.params[0].topics[0]===Group.PLAN.topic&&num(q.params[0].fromBlock)===Group.PLAN.fromBlock&&num(q.params[0].toBlock)===Group.PLAN.toBlock);
 demand(selected.length===1,'PRIOR_GROUP_QUERY_MISSING');
 const rows=Group.normalizedLogs(selected[0].result,Group.ALL);
 demand(rows.length===P.priorGroupCount&&Group.hash(rows)===P.priorGroupDigest&&new Set(rows.map(x=>x.blockNumber)).size===P.priorGroupSwapBlocks,'PRIOR_GROUP_EVIDENCE_MISMATCH');
}
const priorChecks=Object.freeze({knownMinimum:P.priorKnownMinimum,registryCheck:priorRegistryCheck,inventoryCheck:priorInventoryCheck});
async function run({env,fetcher,clock,pause,evidenceMode}){
 authorize(env);demand(['guarded-network','mock-transport-fixture'].includes(evidenceMode),'CAPTURE_MODE_INVALID');
 const start=clock(),telemetry=[];
 const mock=evidenceMode==='mock-transport-fixture',checks=mock?{}:priorChecks;
 demand(Number.isSafeInteger(start),'CAPTURE_CLOCK_INVALID');
 let prev=start;
 function boundedClock(){const t=clock();demand(Number.isSafeInteger(t)&&t>=prev,'CAPTURE_CLOCK_INVALID');prev=t;demand(t-start<=P.maxCaptureWallMs,'WALL_TIME_EXHAUSTED');return t;}
 const transport=makeTransport({env,fetcher,clock:boundedClock,start,telemetry});
 const t=await A.acquireGuardedTranscript({...checks,transport,clock:boundedClock,pause:async ms=>{
  demand(boundedClock()-start+ms<=P.maxCaptureWallMs,'WALL_TIME_EXHAUSTED');await pause(ms);
 }});
 const receipt={schema:'weaver-bd07-guarded-capture/v1',sourceSha:env.GITHUB_SHA,planSha256:PLAN_SHA,evidenceMode,
  fixtureOnly:mock,ownerFreeTierConfirmed:true,billingIndependentlyVerified:false,paidBudgetUsd:0,
  originalFullProofAccepted:false,originalStageAccepted:false,liveCaptureAccepted:false,independentLiveMultiReplayVerified:false,
  captureComplete:false,status:'blocked',scope:{chainId:P.chainId,fromBlock:P.fromBlock,toBlock:P.toBlock},
  logicalAttemptsReserved:t.estimatedTransportLedger.logicalRequests,issuedHttpEnvelopes:telemetry.length,liveCalls:mock?0:telemetry.length,
  transportTelemetry:telemetry,transcript:t};
 if(!t.completed){receipt.failure=t.failure;return {...receipt,manifestDigest:E.digest(receipt)};}
 try{
  demand(telemetry.length===t.estimatedTransportLedger.logicalRequests,'TRANSPORT_LEDGER_MISMATCH');
  headerFieldsCrosscheck(t);
  await A.verifyGuardedTranscript(t,checks);
  receipt.captureComplete=true;receipt.status=mock?'mock-capture-complete':'capture-complete-await-offline-replay-and-review';
 }catch(error){receipt.failure=typeof error?.code==='string'?error.code:'CAPTURE_VERIFICATION_FAILED';}
 return {...receipt,manifestDigest:E.digest(receipt)};
}
const mockCapture=options=>{
 demand(typeof options?.fetcher==='function'&&typeof options.clock==='function'&&typeof options.pause==='function','MOCK_TRANSPORT_REQUIRED');
 return run({...options,evidenceMode:'mock-transport-fixture'});
};
async function actualCapture(){
 // No argument allowing arbitrary URLs, transport, sample or scope.
 const env=process.env;authorize(env);
 return run({env,fetcher:globalThis.fetch,clock:()=>Math.floor(performance.now()),pause:ms=>new Promise(r=>setTimeout(r,Math.ceil(ms)+1)),evidenceMode:'guarded-network'});
}
async function verifyCapture(pack){
 demand(obj(pack)&&pack.schema==='weaver-bd07-guarded-capture/v1'&&pack.planSha256===PLAN_SHA&&SHA.test(pack.sourceSha||'')&&pack.captureComplete&&
  pack.ownerFreeTierConfirmed===true&&pack.billingIndependentlyVerified===false&&pack.paidBudgetUsd===0&&pack.originalFullProofAccepted===false&&pack.originalStageAccepted===false&&
  pack.liveCaptureAccepted===false&&pack.independentLiveMultiReplayVerified===false,'CAPTURE_NOT_COMPLETE');
 const {manifestDigest,...body}=pack;demand(E.digest(body)===manifestDigest,'CAPTURE_MANIFEST_DIGEST_MISMATCH');
 const mock=pack.evidenceMode==='mock-transport-fixture';demand((mock&&pack.fixtureOnly===true&&pack.liveCalls===0&&pack.status==='mock-capture-complete')||
  (pack.evidenceMode==='guarded-network'&&pack.fixtureOnly===false&&pack.liveCalls===pack.issuedHttpEnvelopes&&pack.status==='capture-complete-await-offline-replay-and-review'),'CAPTURE_MODE_INVALID');
 const t=pack.transcript;demand(eq(pack.scope,{chainId:P.chainId,fromBlock:P.fromBlock,toBlock:P.toBlock})&&pack.logicalAttemptsReserved===t.estimatedTransportLedger.logicalRequests&&
  pack.issuedHttpEnvelopes===t.estimatedTransportLedger.logicalRequests&&pack.transportTelemetry.length===t.attempts.length,'TRANSPORT_LEDGER_MISMATCH');
 for(const [i,a] of t.attempts.entries()){
  const row=pack.transportTelemetry[i];requestAllowed({id:a.seq,jsonrpc:'2.0',role:a.role,method:a.method,params:a.params});
  demand(row.id===a.seq&&row.role===a.role&&row.method===a.method&&row.httpStatus===a.httpStatus&&row.httpStatus===200&&
   row.status===(['QUERY_DURATION_LIMIT','QUERY_RESULT_LIMIT'].includes(a.outcome)?'rpc-error-envelope':'success-envelope'),'TRANSPORT_ATTEMPT_MISMATCH');
  if(Object.hasOwn(a,'result'))demand(eq(safeResult(a.method,a.result),a.result),'UNSANITIZED_RESULT');
 }
 headerFieldsCrosscheck(t);await A.verifyGuardedTranscript(t,mock?{}:priorChecks);return true;
}
async function replayCapture(pack,mode,checkpoint=null){
 await verifyCapture(pack);
 if(mode==='resume')demand(checkpoint?.schema==='weaver-bd07-guarded-capture-checkpoint/v1'&&checkpoint.captureManifestDigest===pack.manifestDigest&&
  checkpoint.checkpointDigest===E.digest([pack.manifestDigest,checkpoint.projectionCheckpoint]),'LIVE_CAPTURE_CHECKPOINT_MISMATCH');
 const r=E.offlineReplay(pack.transcript.projectedFixture,mode,mode==='resume'?checkpoint.projectionCheckpoint:null,{validatedLeafProjection:true});
 if(mode==='interrupted')return {schema:'weaver-bd07-guarded-capture-checkpoint/v1',captureManifestDigest:pack.manifestDigest,projectionCheckpoint:r,
  checkpointDigest:E.digest([pack.manifestDigest,r])};
 // Projection has fixture-only flags by design. Never relabel it as an
 // independent live replay, or claim original/staged proof completion.
 return {schema:'weaver-bd07-capture-offline-replay/v1',captureManifestDigest:pack.manifestDigest,evidenceMode:pack.evidenceMode,
  fixtureOnly:pack.fixtureOnly,offlineReplayFromSingleCapture:true,independentLiveMultiReplayVerified:false,
  originalFullProofAccepted:false,originalStageAccepted:false,liveCaptureAccepted:false,projectionFixtureOnly:true,
  canonicalEventDigest:r.canonicalEventDigest,canonicalPoolDigest:r.canonicalPoolDigest,canonicalCoverageDigest:r.canonicalCoverageDigest,counts:r.counts,
  actualCaptureAttemptLedger:pack.transcript.estimatedTransportLedger,issuedHttpEnvelopes:pack.issuedHttpEnvelopes,liveCalls:pack.liveCalls};
}
function atomic(file,value){
 const tmp=file+'.tmp',fd=fs.openSync(tmp,'wx');try{fs.writeFileSync(fd,JSON.stringify(value,null,2)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 fs.renameSync(tmp,file);const d=fs.openSync(path.dirname(file),'r');try{fs.fsyncSync(d);}finally{fs.closeSync(d);}
}
async function cli(){
 const [mode,file,dir]=process.argv.slice(2);
 if(mode==='capture'){
  demand(file===undefined&&dir===undefined,'NO_CAPTURE_OVERRIDES');
  const r=await actualCapture(),out=path.join(BASE,'e3-capture-results');
  fs.mkdirSync(out,{recursive:true});atomic(path.join(out,'capture-manifest.json'),r);
  console.log(r.status,r.logicalAttemptsReserved,r.issuedHttpEnvelopes,r.failure||'');if(!r.captureComplete)process.exitCode=1;return;
 }
 demand(file&&dir&&['clean-1','clean-2','interrupted','resume','finalize'].includes(mode),'OFFLINE_CAPTURE_REPLAY_USAGE');
 const pack=JSON.parse(fs.readFileSync(file,'utf8')),ck=path.join(dir,'capture-checkpoint.json');
 fs.mkdirSync(dir,{recursive:true});
 if(mode==='interrupted'){atomic(ck,await replayCapture(pack,mode));process.exitCode=10;return;}
 if(mode==='finalize'){
  const expected=await replayCapture(pack,'clean-1'),resumed=await replayCapture(pack,'resume',JSON.parse(fs.readFileSync(ck,'utf8')));
  for(const name of ['clean-1','clean-2','resume'])demand(eq(expected,JSON.parse(fs.readFileSync(path.join(dir,name+'.json'),'utf8'))),'CAPTURE_REPLAY_OUTPUT_MISMATCH');
  demand(eq(expected,resumed),'CAPTURE_REPLAY_OUTPUT_MISMATCH');atomic(path.join(dir,'capture-replay-manifest.json'),{...expected,offlineReplayVerified:true,reviewRequired:true});return;
 }
 atomic(path.join(dir,mode+'.json'),await replayCapture(pack,mode,mode==='resume'?JSON.parse(fs.readFileSync(ck,'utf8')):null));
}
if(require.main===module)cli().catch(error=>{console.error(error.code||'E3_CAPTURE_FAILURE');process.exitCode=1;});
module.exports={P,PLAN_SHA,BRANCH,authorize,requestAllowed,sanitizeEnvelope,mockCapture,verifyCapture,replayCapture,priorRegistryCheck,priorInventoryCheck,makeTransport};
