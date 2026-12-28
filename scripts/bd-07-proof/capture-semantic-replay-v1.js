'use strict';
// Offline E4b adapter. Streams framed mock acquisition, or incrementally
// replays existing immutable frame stores into a fresh bounded disk index.
// No network client, live environment mode, endpoint or credential support.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const E=require('./capture-replay-v1'),A=require('./capture-acquisition-v1'),F=require('./capture-frame-store-v1'),S=require('./capture-semantic-index-v1');
const fail=code=>{throw Object.assign(new Error(code),{code});},need=(ok,code)=>{if(!ok)fail(code);},eq=(a,b)=>F.digest(a)===F.digest(b);
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const summary=r=>{const {peakIndexScratchBytes,...s}=r;return s;};
function atomic(file,value){const tmp=file+'.tmp',fd=fs.openSync(tmp,'wx',0o600);try{fs.writeFileSync(fd,F.canonical(value));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 fs.renameSync(tmp,file);const dir=fs.openSync(path.dirname(file),'r');try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}}
function prefixChain(frames,n){let d=hash(Buffer.from('weaver-bd07-frame-chain/v1'));for(let i=0;i<n;i++)d=F.digest([d,frames[i]]);return d;}
function fixtureSource({writer,transport,clock,pause,guarded=false,onReserved=null,onRetained=null}){
 need(typeof transport==='function'&&typeof clock==='function'&&typeof pause==='function','OFFLINE_FIXTURE_TRANSPORT_REQUIRED');
 let origin=null,lastClock=null,last=null;const weights={primary:[],independent:[]};
 const now=()=>{const t=clock();need(Number.isSafeInteger(t)&&t>=0&&(lastClock===null||t>=lastClock),'FIXTURE_CLOCK_INVALID');lastClock=t;if(origin===null)origin=t;return t-origin;};
 return async expected=>{
  const {seq,role,method,params}=expected,spacing=role==='primary'?1500:2000,window=role==='primary'?1000:10000,limit=role==='primary'?500:3000;
  const w=E.PLAN[role].methods[method],cost=role==='primary'?w:w[1];let t=now(),required=last===null?t:last+spacing;
  for(let i=0;;i++){
   weights[role]=weights[role].filter(x=>t-x.at<window);let sum=weights[role].reduce((s,x)=>s+x.weight,0);
   if(sum+cost>limit)for(const x of weights[role]){sum-=x.weight;required=Math.max(required,x.at+window);if(sum+cost<=limit)break;}
   if(t>=required){weights[role].push({at:t,weight:cost});break;}
   need(i<16,'FIXTURE_PACING_FAILED');const before=t;await pause(required-t);t=now();need(t>before,'FIXTURE_PACING_FAILED');
  }
  const a={seq,role,method,params,issuedAtMs:t,completedAtMs:null,httpStatus:null,outcome:'blocked'};
  if(guarded)writer.preflight();if(onReserved)await onReserved(expected,a);
  const persist=async()=>{const row=await writer.append(a);if(onRetained)await onRetained(expected,a,row);return a;};
  let r;try{r=await transport({id:seq,jsonrpc:'2.0',role,method,params:structuredClone(params)});}
  catch(error){const safe=['WALL_TIME_EXHAUSTED','RPC_TIMEOUT','NETWORK_OR_REDIRECT_FAILURE','RESPONSE_TOO_LARGE','NON_JSON_RESPONSE','RPC_ENVELOPE_INVALID','RPC_RESULT_INVALID','RPC_REQUEST_NOT_ALLOWED','ENDPOINT_INVALID','INVALID_RPC_ERROR'];a.outcome=guarded&&safe.includes(error?.code)?error.code:'TRANSPORT_FAILURE';return persist();}
  a.completedAtMs=now();last=a.completedAtMs;a.httpStatus=Number.isInteger(r?.httpStatus)&&r.httpStatus>=100&&r.httpStatus<=599?r.httpStatus:null;
  if(a.httpStatus!==200){a.outcome=a.httpStatus===429?'RATE_LIMITED':a.httpStatus===402?'PAYMENT_REQUIRED':[401,403].includes(a.httpStatus)?'AUTH_REFUSED':'HTTP_PROVIDER_FAILURE';a.retryAfterPresent=r?.retryAfterPresent===true;return persist();}
  const b=r.body;
  if(!b||typeof b!=='object'||Array.isArray(b)||b.jsonrpc!=='2.0'||b.id!==seq||Object.hasOwn(b,'result')===Object.hasOwn(b,'error')){
   a.outcome='RPC_ENVELOPE_INVALID';return persist();
  }
  if(Object.hasOwn(b,'error')){
   if(!b.error||!Number.isSafeInteger(b.error.code)||typeof b.error.message!=='string')a.outcome='INVALID_RPC_ERROR';
   else{a.rpcErrorCode=b.error.code;a.outcome=role==='primary'&&method==='eth_getLogs'&&A.rangeError(b.error.code,b.error.message)||'RPC_PROVIDER_ERROR';}
  }else{a.result=b.result;a.outcome='success';if(method==='eth_getLogs'&&Array.isArray(a.result)&&a.result.length>=10000){
   a.outcome='QUERY_RESULT_CAP';a.resultCount=a.result.length;a.resultDigest=E.digest(a.result);}}
  return persist();
 };
}
async function acquireFixtureFramed({root,indexFile,transport,clock,pause,indexOptions={},limits}={}){
 need(typeof transport==='function'&&typeof clock==='function'&&typeof pause==='function','OFFLINE_FIXTURE_TRANSPORT_REQUIRED');
 const writer=F.createWriter(root,{limits}),source=fixtureSource({writer,transport,clock,pause});
 const result=await S.semanticRun({source,indexFile,indexOptions});
 const complete=result.status==='semantic-fixture-complete';
 const manifest=writer.seal({sourceClass:'offline-fixture',status:complete?'fixture-complete':'blocked',metadata:{semanticPlanSha256:S.PLAN_SHA,semanticSummary:summary(result)}});
 return {offlineFixture:true,manifest,semantic:result};
}
async function replayFrames(root,indexFile,{mode='clean',checkpoint=null,indexOptions={},onMetrics=()=>{}}={}){
 const reader=F.openReader(root),m=reader.manifest,legacy=m.sourceClass==='legacy-failure-import',n=m.frames.length;
 need(['clean','interrupted','resume','audit'].includes(mode),'SEMANTIC_REPLAY_MODE_INVALID');
 need(legacy?mode==='audit'&&m.status==='blocked':mode!=='audit'&&m.status==='fixture-complete','SEMANTIC_REPLAY_SOURCE_INVALID');
 if(legacy){
  need(m.metadata.sourceArtifactSha256===F.P.blockedE3ArtifactZipSha256&&m.metadata.captureManifestSha256===F.P.blockedE3CaptureManifestSha256&&
   m.metadata.sourceFailure==='CAPTURE_BYTES_EXHAUSTED','LEGACY_FAILURE_LINEAGE_MISMATCH');
 }
 let cut=null,saved=null,checked=false,cursor=0;
 if(mode==='interrupted'){cut=Math.max(1,Math.floor(n/2));need(cut<n,'INSUFFICIENT_FRAME_RESTART_EVIDENCE');}
 if(mode==='resume'){
  need(checkpoint?.schema==='weaver-bd07-semantic-checkpoint/v1'&&checkpoint.storeManifestDigest===m.manifestDigest&&checkpoint.planSha256===S.PLAN_SHA&&
   Number.isSafeInteger(checkpoint.cursor)&&checkpoint.cursor>0&&checkpoint.cursor<n,'SEMANTIC_CHECKPOINT_INVALID');
  const {checkpointDigest,...body}=checkpoint;need(F.digest(body)===checkpointDigest,'SEMANTIC_CHECKPOINT_HASH_MISMATCH');cut=checkpoint.cursor;
  need(prefixChain(m.frames,cut)===checkpoint.prefixFrameChainDigest,'SEMANTIC_PREFIX_CHAIN_MISMATCH');
 }
 const iterator=reader.frames()[Symbol.asyncIterator]();
 let r;
 try{
  r=await S.semanticRun({indexFile,prior:legacy,indexOptions,interruptAt:cut,onBoundary:async state=>{
   const body={schema:'weaver-bd07-semantic-checkpoint/v1',storeManifestDigest:m.manifestDigest,planSha256:S.PLAN_SHA,cursor:state.cursor,
    prefixFrameChainDigest:prefixChain(m.frames,state.cursor),ledger:state.ledger,partialSemanticDigest:state.partialDigest};
   if(mode==='interrupted'){saved={...body,checkpointDigest:F.digest(body)};fail('OFFLINE_INTERRUPT_10');}
   need(mode==='resume'&&eq(body,(({checkpointDigest,...x})=>x)(checkpoint)),'SEMANTIC_RESTART_PREFIX_MISMATCH');checked=true;
  },source:async expected=>{
   const next=await iterator.next();need(!next.done,'SEMANTIC_FRAME_SOURCE_INCOMPLETE');cursor++;
   // Scheduler independently validates sequence/method/params, accounting,
   // timing and response semantic identity. Reader validates both hashes.
   return next.value;
  }});
  onMetrics({peakIndexScratchBytes:r.peakIndexScratchBytes});
  if(mode==='interrupted'){need(r.failure==='OFFLINE_INTERRUPT_10'&&saved&&cursor===cut,'SEMANTIC_INTERRUPTION_INVALID');return saved;}
  if(mode==='resume')need(checked,'SEMANTIC_RESTART_PREFIX_UNREACHED');
  need(cursor===n&&(await iterator.next()).done,'SEMANTIC_UNUSED_OR_MISSING_FRAME');
  if(legacy){
   need(r.status==='blocked'&&r.failure==='RETAINED_BLOCKED_ATTEMPT','LEGACY_CAPTURE_NOT_BLOCKED');
   return {...summary(r),storeManifestDigest:m.manifestDigest,legacyFailureAudit:true,sourceFailure:m.metadata.sourceFailure,peakIndexScratchBytes:r.peakIndexScratchBytes};
  }
  need(r.status==='semantic-fixture-complete'&&r.coverageComplete&&eq(summary(r),m.metadata.semanticSummary)&&m.metadata.semanticPlanSha256===S.PLAN_SHA,'SEMANTIC_REPLAY_MISMATCH');
  return {...summary(r),storeManifestDigest:m.manifestDigest,frameChainDigest:m.frameChainDigest,offlineFixtureReplayVerified:true,fixtureOnly:true};
 }finally{await iterator.return?.();}
}
async function cli(){
 const [mode,root,dir]=process.argv.slice(2);need(root&&dir&&['clean-1','clean-2','interrupted','resume','finalize','audit'].includes(mode),'SEMANTIC_OFFLINE_USAGE');
 fs.mkdirSync(dir,{recursive:true});const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'bd07-e4b-index-')),index=path.join(scratch,'semantic.sqlite'),ck=path.join(dir,'semantic-checkpoint.json');
 try{
  if(mode==='interrupted'){atomic(ck,await replayFrames(root,index,{mode:'interrupted'}));process.exitCode=10;return;}
  if(mode==='finalize'){
   const expected=await replayFrames(root,index,{mode:'resume',checkpoint:JSON.parse(fs.readFileSync(ck,'utf8'))});
   for(const n of ['clean-1','clean-2','resume'])need(eq(expected,JSON.parse(fs.readFileSync(path.join(dir,n+'.json'),'utf8'))),'SEMANTIC_REPLAY_OUTPUT_MISMATCH');
   atomic(path.join(dir,'semantic-replay-manifest.json'),{...expected,offlineReplayFromSingleCapture:true,offlineFixtureReplayVerified:true,liveCaptureAccepted:false});return;
  }
  const r=await replayFrames(root,index,{mode:mode==='resume'?'resume':mode==='audit'?'audit':'clean',checkpoint:mode==='resume'?JSON.parse(fs.readFileSync(ck,'utf8')):null});
  atomic(path.join(dir,mode+'.json'),r);
 }finally{fs.rmSync(scratch,{recursive:true,force:true});}
}
if(require.main===module)cli().catch(e=>{console.error(e.code||'SEMANTIC_OFFLINE_FAILURE');process.exitCode=1;});
const createGuardedFrameSource=options=>fixtureSource({...options,guarded:true});
module.exports={acquireFixtureFramed,replayFrames,prefixChain,createGuardedFrameSource};
