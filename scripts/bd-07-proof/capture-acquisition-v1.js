'use strict';
// E2 offline adapter only. A mandatory injected fixture transport returns
// mocked JSON-RPC envelopes. There is no network transport, credential reader,
// workflow or live acceptance path. All accounting describes fixture attempts.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const E=require('./capture-replay-v1.js'),P=E.PLAN,T=E.TOPIC;
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const E1_ZIP='e267d9832600f7447b745dfa36c93e8e9910a43c75cd981be9d2bae45f20dfa2';
const E1_JSON='220f50c885f7f9c3dcdbf08f1d497e58b93ebb89accd30c5ff86e8c1260ccf3f';
const base=path.resolve(__dirname,'../../docs/bd-07-proof/method-capability-evidence/run-52155712477');
const fail=code=>{throw Object.assign(new Error(code),{code});};
const requireThat=(ok,code)=>{if(!ok)fail(code);};
requireThat(sha(fs.readFileSync(path.join(base,'method-capability.zip')))===E1_ZIP&&
 sha(fs.readFileSync(path.join(base,'method-capability-v1.json')))===E1_JSON,'E1_LINEAGE_MISMATCH');
const eq=(a,b)=>E.digest(a)===E.digest(b);
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const tag=n=>'0x'+n.toString(16),int=n=>Number.isSafeInteger(n)&&n>=0;
const logical=(role,method)=>({role,method});
const LIMIT=10000;
const CAP=Object.freeze({logicalRequests:2000,primaryCredits:510000,independentBillingCu:40000,independentThroughputCu:1000000,
 paidBudgetUsd:0,maxResponseBytes:16*1024*1024,maxCapturedResultBytes:128*1024*1024,maxSplitDepth:16});
requireThat(CAP.logicalRequests===P.requestCeiling&&CAP.primaryCredits===P.primary.estimatedCreditCeiling&&
 CAP.independentBillingCu===P.independent.estimatedBillingCuCeiling&&CAP.independentThroughputCu===P.independent.estimatedThroughputCuCeiling&&CAP.paidBudgetUsd===P.paidBudgetUsd,'E2_CAP_PLAN_MISMATCH');
const rangeError=(code,msg)=>{
 // Specific known Infura JSON-RPC limit semantics only. Generic -32005,
 // HTTP 429, quota, rate or malformed response NEVER yields splitting.
 if(code!==-32005||typeof msg!=='string')return null;
 if(msg==='query timeout exceeded')return 'QUERY_DURATION_LIMIT';
 if(/^query returned more than (?:10,000|10000) results(?:\.|$)/i.test(msg))return 'QUERY_RESULT_LIMIT';
 return null;
};
function initRange(address,topic,lo,hi){return {addresses:Array.isArray(address)?address:[address],scalar:!Array.isArray(address),topic,lo,hi,depth:0};}
function rangeParams(s){return [{address:s.scalar?s.addresses[0]:s.addresses,fromBlock:tag(s.lo),toBlock:tag(s.hi),topics:[s.topic]}];}
function split(s){
 requireThat(s.depth<CAP.maxSplitDepth,'SHARD_DEPTH_LIMIT');
 const depth=s.depth+1;
 if(s.lo<s.hi){const mid=Math.floor((s.lo+s.hi)/2);return [{...s,hi:mid,depth},{...s,lo:mid+1,depth}];}
 if(s.addresses.length>1){const mid=Math.floor(s.addresses.length/2);return [{...s,addresses:s.addresses.slice(0,mid),depth},{...s,addresses:s.addresses.slice(mid),depth}];}
 fail('UNSPLITTABLE_LOG_COVERAGE_UNKNOWN');
}
function assertPartition(parent,children){
 requireThat(children.length===2&&children.every(c=>c.topic===parent.topic&&c.depth===parent.depth+1&&c.scalar===parent.scalar),'INVALID_SHARD_PARTITION');
 const [a,b]=children;
 const time=a.lo===parent.lo&&b.hi===parent.hi&&a.hi+1===b.lo&&eq(a.addresses,parent.addresses)&&eq(b.addresses,parent.addresses);
 const addresses=a.lo===parent.lo&&b.lo===parent.lo&&a.hi===parent.hi&&b.hi===parent.hi&&eq([...a.addresses,...b.addresses],parent.addresses)&&new Set([...a.addresses,...b.addresses]).size===parent.addresses.length;
 requireThat(time||addresses,'INVALID_SHARD_PARTITION');
}
const sorting=(a,b)=>a.blockNumber-b.blockNumber||a.transactionIndex-b.transactionIndex||a.logIndex-b.logIndex||a.transactionHash.localeCompare(b.transactionHash);
function rawLog(l){return {...l,blockNumber:tag(l.blockNumber),transactionIndex:tag(l.transactionIndex),logIndex:tag(l.logIndex),removed:false};}
const rawHeader=h=>({number:tag(h.number),hash:h.hash,parentHash:h.parentHash,transactions:h.transactions});
const rawReceipt=r=>({transactionHash:r.transactionHash,transactionIndex:tag(r.transactionIndex),blockNumber:tag(r.blockNumber),blockHash:r.blockHash,status:r.status,logs:r.logs.map(rawLog)});
const methodWeight=(role,method)=>P[role].methods[method];
const envelope=(id,result)=>({jsonrpc:'2.0',id,result});
const sortedUnique=(logs,ids)=>{for(const l of logs){const id=P.chainId+':'+l.transactionHash+':'+l.logIndex;
 requireThat(!ids.has(id),'DUPLICATE_EVENT_ID');ids.add(id);}return logs.sort(sorting);};
function planMetrics(pools,factories,swaps){
 const blocks=[...new Set([...factories,...swaps].map(l=>l.blockNumber))].sort((a,b)=>a-b);
 const swapBlocks=[...new Set(swaps.map(l=>l.blockNumber))].sort((a,b)=>a-b);
 // Reserve both chosen protocol receipt slots and the eventual two header
 // crosschecks until actual selected blocks are known. If same selected
 // block, release one known redundant header; no optimistic assumptions.
 const chosen=['v2','v3'].map(v=>[...swaps].sort(sorting).find(l=>pools.get(l.address)?.protocolVersion===v));
 const k=chosen.every(Boolean)?new Set(chosen.map(l=>l.blockNumber)).size:2;
 return {blocks,swapBlocks,chosen,k,work:[...blocks.map(()=>logical('primary','eth_getBlockByNumber')),
  ...swapBlocks.map(()=>logical('independent','eth_getBlockReceipts')),logical('primary','eth_getTransactionReceipt'),logical('primary','eth_getTransactionReceipt'),
  ...Array.from({length:k},()=>logical('independent','eth_getBlockByNumber'))]};
}
function projection(records){
 // E0 accepts only original fixed root queries. Build an explicitly
 // synthetic fixture projection of validated leaf unions and direct calls.
 // Its fake sequence/timing is NOT the actual attempt ledger; it is solely
 // input to E0's independent semantic/coverage verifier. Actual requests,
 // failures, costs and times are in the E2 manifest and compared separately.
 let at=0;
 return E.sealFixture(records.map((r,i)=>{
  const id=i+1;at+=r.role==='primary'?1500:2000;
  const record={seq:id,requestId:id,role:r.role,method:r.method,params:r.params,issuedAtMs:at,completedAtMs:at+1,httpStatus:200,response:envelope(id,r.result)};
  at++;return record;
 }));
}
async function acquireCore({transport,clock,pause,knownMinimum=null,registryCheck=null,inventoryCheck=null}={},kind='fixture'){
 const fixture=kind==='fixture';requireThat(fixture||kind==='guarded-transcript','ACQUISITION_MODE_INVALID');
 requireThat(!fixture||(!knownMinimum&&!registryCheck&&!inventoryCheck),'ACQUISITION_MODE_INVALID');
 if(knownMinimum)requireThat(['rootLogQueries','primaryHeaders','independentBulkReceipts'].every(k=>int(knownMinimum[k])),'PRIOR_ADMISSION_INVALID');
 requireThat(typeof transport==='function'&&typeof clock==='function'&&typeof pause==='function','OFFLINE_FIXTURE_TRANSPORT_REQUIRED');
 let ledger=E.budget(),lastCompleted=null,lastClock=null,origin=null,capturedResultBytes=0;
 const attempts=[],rootResults=[],partitions=[],admissions=[],pools=new Map(),factories=[],swaps=[],factoryIds=new Set(),swapIds=new Set();
 const state={...(fixture?{schema:'weaver-bd07-fixture-acquisition/v1',fixtureOnly:true,liveCalls:0}:{schema:'weaver-bd07-guarded-transport-transcript/v1',transportTranscriptOnly:true}),planSha256:E.PLAN_SHA,e1ArchiveSha256:E1_ZIP,e1ReceiptSha256:E1_JSON,
  originalFullProofAccepted:false,originalStageAccepted:false,liveCaptureAccepted:false,completed:false,status:'blocked',scope:{chainId:1,fromBlock:P.fromBlock,toBlock:P.toBlock},
  caps:CAP,attempts,partitions,admissions};
 const weighted={primary:[],independent:[]};
 function now(){
  const v=clock();requireThat(int(v)&&(lastClock===null||v>=lastClock),'FIXTURE_CLOCK_INVALID');
  if(origin===null)origin=v;
  lastClock=v;return v-origin;
 }
 async function pace(role,method){
  const spacing=role==='primary'?1500:2000,window=role==='primary'?1000:10000,limit=role==='primary'?500:3000;
  const w=methodWeight(role,method);requireThat(w!==undefined,'RPC_METHOD_NOT_ALLOWED');
  const cost=role==='primary'?w:w[1];
  let t=now(),required=lastCompleted===null?t:lastCompleted+spacing;
  for(let tries=0;;tries++){
   const active=weighted[role].filter(x=>t-x.at<window);weighted[role]=active;
   let sum=active.reduce((n,x)=>n+x.weight,0);
   if(sum+cost>limit){for(const x of active){sum-=x.weight;required=Math.max(required,x.at+window);if(sum+cost<=limit)break;}}
   if(t>=required){weighted[role].push({at:t,weight:cost});return t;}
   requireThat(tries<16,'FIXTURE_PACING_FAILED');const before=t;
   await pause(required-t);t=now();requireThat(t>before,'FIXTURE_PACING_FAILED');
  }
 }
 function reserve(work,stage){
  const projected=E.reserveKnown(ledger,work);
  admissions.push({stage,atAttempt:attempts.length,mandatoryRemaining:work.length,projected});
  return projected;
 }
 async function issue(role,method,params,reserved=[]){
  reserve([logical(role,method),...reserved],'pre-issue');
  const next=E.debit(ledger,role,[method]),id=attempts.length+1,issuedAtMs=await pace(role,method);
  ledger=next;const a={seq:id,role,method,params,issuedAtMs,completedAtMs:null,httpStatus:null,outcome:'blocked'};attempts.push(a);
  let reply;
  try{reply=await transport({id,jsonrpc:'2.0',role,method,params:structuredClone(params)});}
  catch(error){
   const safe=['WALL_TIME_EXHAUSTED','RPC_TIMEOUT','NETWORK_OR_REDIRECT_FAILURE','RESPONSE_TOO_LARGE','NON_JSON_RESPONSE','RPC_ENVELOPE_INVALID','RPC_RESULT_INVALID','RPC_REQUEST_NOT_ALLOWED','ENDPOINT_INVALID','INVALID_RPC_ERROR'];
   a.outcome=!fixture&&safe.includes(error?.code)?error.code:'TRANSPORT_FAILURE';fail(a.outcome);
  }
  a.completedAtMs=now();lastCompleted=a.completedAtMs;
  a.httpStatus=Number.isInteger(reply?.httpStatus)&&reply.httpStatus>=100&&reply.httpStatus<=599?reply.httpStatus:null;
  if(a.httpStatus!==200){if(!fixture)a.retryAfterPresent=reply?.retryAfterPresent===true;
   a.outcome=a.httpStatus===429?'RATE_LIMITED':a.httpStatus===402?'PAYMENT_REQUIRED':[401,403].includes(a.httpStatus)?'AUTH_REFUSED':'HTTP_PROVIDER_FAILURE';fail(a.outcome);}
  const b=reply.body;
  requireThat(obj(b)&&b.id===id&&b.jsonrpc==='2.0'&&Object.hasOwn(b,'result')!==Object.hasOwn(b,'error'),'RPC_ENVELOPE_INVALID');
  if(Object.hasOwn(b,'error')){
   requireThat(obj(b.error)&&Number.isInteger(b.error.code)&&typeof b.error.message==='string','RPC_ERROR_INVALID');
   const code=role==='primary'&&method==='eth_getLogs'?rangeError(b.error.code,b.error.message):null;
   a.rpcErrorCode=b.error.code;a.outcome=code||'RPC_PROVIDER_ERROR';
   if(!code)fail(a.outcome);return {split:true,criterion:code};
  }
  // Fixture input only, byte cap checked before storing. Future live
  // transport must cap streaming body before parse and sanitize receipt data.
  const result=b.result;
  const bytes=Buffer.byteLength(JSON.stringify(result));
  requireThat(bytes<=CAP.maxResponseBytes,'RESPONSE_TOO_LARGE');
  requireThat(capturedResultBytes+bytes<=CAP.maxCapturedResultBytes,'CAPTURE_BYTES_EXHAUSTED');capturedResultBytes+=bytes;
  if(method==='eth_getLogs'){
   requireThat(Array.isArray(result),'INVALID_LOG_RESULT');
   if(result.length>=LIMIT){a.outcome='QUERY_RESULT_CAP';a.resultCount=result.length;a.resultDigest=E.digest(result);a.result=structuredClone(result);return {split:true,criterion:a.outcome};}
  }
  a.outcome='success';a.result=structuredClone(result);
  return {split:false,result};
 }
 function knownWork(pendingLogs,currentRootAccounted=0){
  const metrics=planMetrics(pools,factories,swaps);
  // Before live reads, reserve previously proven disjoint-window block
  // lower bounds; replace each by larger actually observed cardinality.
  // The current root call is separately metered by issue().
  const rootsDone=rootResults.filter(x=>x.method==='eth_getLogs').length;
  const logs=Math.max(pendingLogs,(knownMinimum?.rootLogQueries??0)-rootsDone-currentRootAccounted);
  const supplementHeaders=Math.max(0,(knownMinimum?.primaryHeaders??0)-metrics.blocks.length);
  const supplementReceipts=Math.max(0,(knownMinimum?.independentBulkReceipts??0)-metrics.swapBlocks.length);
  return [...Array.from({length:logs},()=>logical('primary','eth_getLogs')),...metrics.work,
   ...Array.from({length:supplementHeaders},()=>logical('primary','eth_getBlockByNumber')),
   ...Array.from({length:supplementReceipts},()=>logical('independent','eth_getBlockReceipts'))];
 }
 async function direct(role,method,params,reserved){
  const r=await issue(role,method,params,reserved);
  requireThat(!r.split,'UNEXPECTED_NONLOG_SPLIT');rootResults.push({role,method,params,result:r.result});return r.result;
 }
 function adopt(logs,kind,version){
  if(kind==='factory'){
   sortedUnique(logs,factoryIds);for(const l of logs){const p=E.poolFrom(l,version);
    requireThat(!pools.has(p.poolAddress),'DUPLICATE_POOL_REGISTRY');pools.set(p.poolAddress,p);factories.push(l);}
  }else{
   sortedUnique(logs,swapIds);for(const l of logs){const p=pools.get(l.address);requireThat(p&&p.protocolVersion===version,'SWAP_OUTSIDE_POOL_REGISTRY');
    E.swapFrom(l,p);swaps.push(l);}
  }
 }
 async function scanRoot(root,kind,version,remainingRoots){
  const queue=[root],leaves=[],logs=[];
  while(queue.length){
   const s=queue.shift();
   let pending=remainingRoots+queue.length;
   // Include every known mandatory future pool root, even during factory
   // discovery. Recompute after each successful leaf, never ignore pending
   // known validation simply because the second factory is not known yet.
   if(kind==='factory')pending+=E.planShards([...pools.values()]).length;
   const result=await issue('primary','eth_getLogs',rangeParams(s),knownWork(pending,1));
   if(result.split){
    const children=split(s);assertPartition(s,children);
    reserve(knownWork(pending+children.length),'split-admission');
    partitions.push({root:rangeParams(root),parent:s,children,criterion:result.criterion,attempt:attempts.length});
    queue.unshift(...children);continue;
   }
   const leaf=result.result.map(E.normalizedLog);
   for(const l of leaf){
    requireThat(s.addresses.includes(l.address)&&l.topics[0]===s.topic&&l.blockNumber>=s.lo&&l.blockNumber<=s.hi,'LOG_OUTSIDE_SHARD');
    if(kind==='swap')requireThat(l.blockNumber>=pools.get(l.address)?.creationBlock,'PRECREATION_SWAP');
   }
   adopt(leaf,kind,version);leaves.push(s);logs.push(...leaf);
   // Observed blocks create mandatory downstream work. Reserve immediately
   // at the newly known lower bound, before issuing any additional call.
   const updated=remainingRoots+queue.length+(kind==='factory'?E.planShards([...pools.values()]).length:0);
   reserve(knownWork(updated,queue.length===0?1:0),'post-leaf-admission');
  }
  // Each accepted root is an exhaustive terminal partition of time × address.
  // Derived aggregate is used only for offline semantic projection, not a
  // claim of another RPC response or successful unsplit parent.
  rootResults.push({role:'primary',method:'eth_getLogs',params:rangeParams(root),result:logs.sort(sorting).map(rawLog)});
 }
 try{
  const bootstrap=[['primary','eth_chainId',[]],['primary','eth_getBlockByNumber',['finalized',false]],
   ['independent','eth_chainId',[]],['independent','eth_getBlockByNumber',['finalized',false]]];
  for(let i=0;i<bootstrap.length;i++){
   const [role,m,params]=bootstrap[i],r=await direct(role,m,params,[...bootstrap.slice(i+1).map(([a,b])=>logical(a,b)),...knownWork(2)]);
   if(m==='eth_chainId')requireThat(r==='0x1','CHAIN_ID_MISMATCH');else E.header(r);
  }
  for(const [i,v] of ['v2','v3'].entries())await scanRoot(initRange(P.factories[v],T[v+'Created'],P.fromBlock,P.toBlock),'factory',v,1-i);
  requireThat(pools.size>0,'EMPTY_POOL_REGISTRY');
  if(registryCheck)registryCheck([...pools.values()]);
  const roots=E.planShards([...pools.values()]);
  for(const [i,s] of roots.entries())await scanRoot(initRange(s.params[0].address,s.params[0].topics[0],s.lo,s.hi),'swap',s.version,roots.length-i-1);
  const metrics=planMetrics(pools,factories,swaps);
  if(knownMinimum)requireThat(metrics.blocks.length>=knownMinimum.primaryHeaders&&metrics.swapBlocks.length>=knownMinimum.independentBulkReceipts,'PRIOR_OBSERVED_BLOCK_INVENTORY_MISMATCH');
  if(inventoryCheck)inventoryCheck(rootResults,metrics);
  requireThat(metrics.chosen.every(Boolean),'EMPTY_OR_MISSING_PROTOCOL_RESULTS');
  // E0 v1 disallows duplicate request evidence. Refuse a shared first
  // transaction rather than altering its frozen deterministic selection.
  requireThat(metrics.chosen[0].transactionHash!==metrics.chosen[1].transactionHash,'SHARED_SELECTED_TX_REQUIRES_REVIEW');
  reserve(metrics.work,'complete-log-inventory');
  const work=[];
  for(const n of metrics.blocks)work.push(['primary','eth_getBlockByNumber',[tag(n),false],n]);
  for(const n of metrics.swapBlocks)work.push(['independent','eth_getBlockReceipts',[tag(n)],n]);
  const visited=new Set();for(const x of metrics.chosen){work.push(['primary','eth_getTransactionReceipt',[x.transactionHash],x.blockNumber]);
   if(!visited.has(x.blockNumber)){visited.add(x.blockNumber);work.push(['independent','eth_getBlockByNumber',[tag(x.blockNumber),false],x.blockNumber]);}}
  const headers=new Map(),receipts=new Map();
  for(let i=0;i<work.length;i++){
   const [role,m,params,n]=work[i],r=await direct(role,m,params,work.slice(i+1).map(([a,b])=>logical(a,b)));
   // Stop before additional work if a successful HTTP response does not
   // contain valid evidence. E0 also verifies the complete join.
   if(m==='eth_getBlockByNumber'){
    const h=E.header(r,n);
    if(role==='primary'){headers.set(n,h);const prev=headers.get(n-1);requireThat(!prev||h.parentHash===prev.hash,'HEADER_CONTINUITY_MISMATCH');
     for(const l of [...factories,...swaps].filter(x=>x.blockNumber===n))E.assertLogHeader(l,h);}
    else requireThat(eq(h,headers.get(n)),'INDEPENDENT_HEADER_MISMATCH');
   }else if(m==='eth_getBlockReceipts'){
    const rs=E.blockReceipts(r,headers.get(n));
    requireThat(rs.flatMap(row=>row.logs).every((l,i)=>l.logIndex===i),'BLOCK_RECEIPT_TX_LOG_ORDER_MISMATCH');
    for(const receipt of rs){requireThat(!receipts.has(receipt.transactionHash),'DUPLICATE_TRANSACTION_RECEIPT');receipts.set(receipt.transactionHash,receipt);}
   }
   else requireThat(eq(E.normalizedReceipt(r,headers.get(n)),receipts.get(params[0])),'INDEPENDENT_RECEIPT_MISMATCH');
  }
  const projected=projection(rootResults),verified=E.verifyCapture(projected,{validatedLeafProjection:true});
  state.projectedFixture=projected;state.projectedFixtureDigest=E.digest(projected);
  state.canonicalEventDigest=E.digest(verified.rows);state.canonicalPoolDigest=E.digest(verified.pools);state.canonicalCoverageDigest=E.digest(verified.coverage);
  state.counts={pools:verified.pools.length,events:verified.rows.length,coverage:verified.coverage.length};
  state.status=fixture?'fixture-acquisition-passed':'transport-acquisition-complete';state.completed=true;
 }catch(error){state.failure=typeof error?.code==='string'?error.code:'OFFLINE_ADAPTER_FAILURE';}
 state[fixture?'estimatedFixtureLedger':'estimatedTransportLedger']=ledger;state.capturedResultBytes=capturedResultBytes;
 return {...state,manifestDigest:E.digest(state)};
}
const acquireFixture=options=>acquireCore(options,'fixture');
// Transport transcript deliberately makes no live/fixture evidentiary claim.
// Guarded E3 envelope separately records whether it used mock or authorized actual transport.
const acquireGuardedTranscript=options=>acquireCore(options,'guarded-transcript');
function assertManifest(pack,kind='fixture'){
 const fixture=kind==='fixture';
 const correct=fixture?pack?.fixtureOnly===true&&pack.liveCalls===0&&pack.schema==='weaver-bd07-fixture-acquisition/v1':pack?.transportTranscriptOnly===true&&pack.schema==='weaver-bd07-guarded-transport-transcript/v1';
 requireThat(obj(pack)&&correct&&pack.planSha256===E.PLAN_SHA,'ACQUISITION_MANIFEST_INVALID');
 const {manifestDigest,...body}=pack;requireThat(E.digest(body)===manifestDigest&&eq(pack.caps,CAP)&&pack.e1ArchiveSha256===E1_ZIP&&pack.e1ReceiptSha256===E1_JSON,'ACQUISITION_MANIFEST_DIGEST_MISMATCH');
 requireThat(pack.completed&&pack.status===(fixture?'fixture-acquisition-passed':'transport-acquisition-complete')&&pack.originalFullProofAccepted===false&&pack.originalStageAccepted===false&&pack.liveCaptureAccepted===false,'ACQUISITION_NOT_COMPLETE');
 requireThat(pack.projectedFixtureDigest===E.digest(pack.projectedFixture),'PROJECTION_DIGEST_MISMATCH');
 // Audit exact request/attempt ledger independently of the E0 projection.
 let ledger=E.budget(),bytes=0;for(const [i,a] of pack.attempts.entries()){
  requireThat(a.seq===i+1&&a.httpStatus===200&&int(a.issuedAtMs)&&int(a.completedAtMs)&&a.completedAtMs>=a.issuedAtMs,'INVALID_ATTEMPT_RECORD');
  if(i)requireThat(a.issuedAtMs-pack.attempts[i-1].completedAtMs>=(a.role==='primary'?1500:2000),'FIXTURE_PACING_VIOLATION');
  const cost=methodWeight(a.role,a.method),window=a.role==='primary'?1000:10000,limit=a.role==='primary'?500:3000;
  const sum=pack.attempts.slice(0,i+1).filter(b=>b.role===a.role&&a.issuedAtMs-b.issuedAtMs<window).reduce((s,b)=>{
   const w=methodWeight(b.role,b.method);return s+(b.role==='primary'?w:w[1]);},0);
  requireThat(cost!==undefined&&sum<=limit,'FIXTURE_THROUGHPUT_VIOLATION');
  if(Object.hasOwn(a,'result')){const n=Buffer.byteLength(JSON.stringify(a.result));requireThat(n<=CAP.maxResponseBytes,'RESPONSE_TOO_LARGE');bytes+=n;}
  ledger=E.debit(ledger,a.role,[a.method]);
 }
 requireThat(eq(ledger,pack[fixture?'estimatedFixtureLedger':'estimatedTransportLedger'])&&bytes===pack.capturedResultBytes&&bytes<=CAP.maxCapturedResultBytes,'ATTEMPT_LEDGER_MISMATCH');
 const v=E.verifyCapture(pack.projectedFixture,{validatedLeafProjection:true});
 requireThat(pack.canonicalEventDigest===E.digest(v.rows)&&pack.canonicalPoolDigest===E.digest(v.pools)&&pack.canonicalCoverageDigest===E.digest(v.coverage),'PROJECTION_SEMANTIC_MISMATCH');
 return v;
}
async function verifyCore(pack,kind='fixture',checks={}){
 assertManifest(pack,kind);
 // Re-execute deterministic acquisition from immutable attempt transcript
 // using only its exact requested method/params, reconstructing classified
 // provider range errors. No network or mutable transport is accessed.
 let cursor=0,time=0;
 const rebuilt=await acquireCore({...checks,clock:()=>time,pause:async ms=>{
  // Replay a real monotonic transcript's observed timer overshoot, not
  // the minimum ideal interval. The immutable timing audit independently
  // ensures this value satisfies all safety constraints.
  time=kind==='fixture'?time+ms:Math.max(time+ms,pack.attempts[cursor]?.issuedAtMs??0);
 },transport:async req=>{
  const a=pack.attempts[cursor++];requireThat(a&&a.seq===req.id&&a.role===req.role&&a.method===req.method&&eq(a.params,req.params),'TRANSCRIPT_REQUEST_MISMATCH');
  requireThat(time===a.issuedAtMs,'TRANSCRIPT_TIMING_MISMATCH');time=a.completedAtMs;
  if(a.outcome==='success')return {httpStatus:200,body:envelope(req.id,a.result)};
  if(a.outcome==='QUERY_DURATION_LIMIT'||a.outcome==='QUERY_RESULT_LIMIT')return {httpStatus:200,body:{jsonrpc:'2.0',id:req.id,error:{code:-32005,
   message:a.outcome==='QUERY_DURATION_LIMIT'?'query timeout exceeded':'query returned more than 10000 results'}}};
  if(a.outcome==='QUERY_RESULT_CAP')return {httpStatus:200,body:envelope(req.id,a.result)};
  fail('UNREPLAYABLE_CLASSIFIED_ATTEMPT');
 }},kind);
 requireThat(cursor===pack.attempts.length&&eq(rebuilt,pack),'TRANSCRIPT_REPLAY_MISMATCH');return true;
}
const verifyFixture=pack=>verifyCore(pack,'fixture');
const verifyGuardedTranscript=(pack,checks={})=>verifyCore(pack,'guarded-transcript',checks);
async function replayFixture(pack,mode,checkpoint=null){
 await verifyFixture(pack);
 const result=E.offlineReplay(pack.projectedFixture,mode,mode==='resume'?checkpoint?.projectionCheckpoint:null,{validatedLeafProjection:true});
 if(mode==='interrupted')return {schema:'weaver-bd07-e2-fixture-checkpoint/v1',manifestDigest:pack.manifestDigest,projectionCheckpoint:result,checkpointDigest:E.digest([pack.manifestDigest,result])};
 if(mode==='resume')requireThat(checkpoint?.schema==='weaver-bd07-e2-fixture-checkpoint/v1'&&checkpoint.manifestDigest===pack.manifestDigest&&
  checkpoint.checkpointDigest===E.digest([pack.manifestDigest,checkpoint.projectionCheckpoint]),'ACQUISITION_CHECKPOINT_MISMATCH');
 return {...result,acquisitionFixtureDigest:pack.manifestDigest,actualFixtureAttemptLedger:pack.estimatedFixtureLedger,independentLiveMultiReplayVerified:false};
}
function atomic(file,value){
 const tmp=file+'.tmp',fd=fs.openSync(tmp,'wx');
 try{fs.writeFileSync(fd,JSON.stringify(value,null,2)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 fs.renameSync(tmp,file);const d=fs.openSync(path.dirname(file),'r');try{fs.fsyncSync(d);}finally{fs.closeSync(d);}
}
async function cli(){
 const [mode,file,dir]=process.argv.slice(2);
 requireThat(file&&dir&&['clean-1','clean-2','interrupted','resume','finalize'].includes(mode),'OFFLINE_FIXTURE_REPLAY_USAGE');
 const pack=JSON.parse(fs.readFileSync(file,'utf8')),ck=path.join(dir,'acquisition-checkpoint.json');
 fs.mkdirSync(dir,{recursive:true});
 if(mode==='interrupted'){atomic(ck,await replayFixture(pack,mode));process.exitCode=10;return;}
 if(mode==='finalize'){
  const expected=await replayFixture(pack,'clean-1'),resumed=await replayFixture(pack,'resume',JSON.parse(fs.readFileSync(ck,'utf8')));
  for(const name of ['clean-1','clean-2','resume'])requireThat(eq(expected,JSON.parse(fs.readFileSync(path.join(dir,name+'.json'),'utf8'))),'E2_REPLAY_OUTPUT_MISMATCH');
  requireThat(eq(expected,resumed),'E2_REPLAY_OUTPUT_MISMATCH');
  atomic(path.join(dir,'acquisition-replay-manifest.json'),{...expected,fixtureReplayVerified:true,independentLiveMultiReplayVerified:false});return;
 }
 atomic(path.join(dir,mode+'.json'),await replayFixture(pack,mode,mode==='resume'?JSON.parse(fs.readFileSync(ck,'utf8')):null));
}
if(require.main===module)cli().catch(error=>{console.error(error.code||'E2_OFFLINE_REPLAY_FAILURE');process.exitCode=1;});
module.exports={CAP,acquireFixture,verifyFixture,replayFixture,acquireGuardedTranscript,verifyGuardedTranscript,split,initRange,rangeError};
