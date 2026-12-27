'use strict';
// E4c guarded real transport + lossless framed capture candidate.
// NO workflow registered. Actual capture requires exact distinct owner
// approval; unit tests use explicit mock HTTP transport, never provider calls.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{performance}=require('node:perf_hooks');
const E=require('./capture-replay-v1'),F=require('./capture-frame-store-v1'),S=require('./capture-semantic-index-v1'),R=require('./capture-semantic-replay-v1'),Live=require('./capture-live-v1');
const BASE=path.resolve(__dirname,'../../docs/bd-07-proof');
const PLAN_SHA='a075acd8fa558a8ef92b83f5ba242847ba114172eb3b1772d8f0ba3fd86bd9cc';
const BRANCH='refs/heads/docs/bd-00-reference-architecture',SHA=/^[a-f0-9]{40}$/;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),eq=(a,b)=>F.digest(a)===F.digest(b);
const fail=code=>{throw Object.assign(new Error(code),{code});},need=(ok,code)=>{if(!ok)fail(code);};
const bytes=fs.readFileSync(path.join(BASE,'capture-framed-live-plan-v1.json'));need(hash(bytes)===PLAN_SHA,'FRAMED_CAPTURE_PLAN_MISMATCH');const P=JSON.parse(bytes);
need(P.transportPlanSha256===Live.PLAN_SHA&&P.frameStorePlanSha256===F.PLAN_SHA&&P.semanticIndexPlanSha256===S.PLAN_SHA&&
 P.blockedE3ArchiveSha256===F.P.blockedE3ArtifactZipSha256&&eq(P.scope,S.P.scope)&&P.logicalRequestCeiling===E.PLAN.requestCeiling&&
 P.estimatedInfuraCreditCeiling===E.PLAN.primary.estimatedCreditCeiling&&P.estimatedAlchemyBillingCuCeiling===E.PLAN.independent.estimatedBillingCuCeiling&&
 P.estimatedAlchemyThroughputCuCeiling===E.PLAN.independent.estimatedThroughputCuCeiling&&P.paidBudgetUsd===0&&
 P.captureWallMs===Live.P.maxCaptureWallMs&&P.perRequestTimeoutMs===Live.P.perRequestTimeoutMs&&P.maxResultRawBytes===F.CAP.maxResultRawBytes&&
 P.maxFrameRawBytes===F.CAP.maxFrameRawBytes&&P.maxFrameCompressedBytes===F.CAP.maxFrameCompressedBytes&&P.maxRawFrameTotalBytes===F.CAP.maxRawTotalBytes&&
 P.maxFrameDiskBytes===F.CAP.maxCompressedDiskBytes&&P.maxSemanticIndexScratchBytes===S.P.index.maxScratchBytes&&!P.retry&&!P.fallback&&!P.liveMultiReplay,'FRAMED_CAPTURE_PLAN_MISMATCH');
function authorize(env){
 need(env.GITHUB_ACTIONS==='true'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_REF===BRANCH&&env.GITHUB_RUN_ATTEMPT==='1'&&SHA.test(env.GITHUB_SHA||'')&&
  env.BD07_FRAME_CAPTURE_APPROVED_SHA===env.GITHUB_SHA&&env.BD07_FRAME_CAPTURE_FREE_TIER_CONFIRMED==='true'&&env.BD07_FRAME_CAPTURE_VERSION==='v1','MANUAL_FRAMED_CAPTURE_APPROVAL_REQUIRED');
}
function atomic(file,value){
 const tmp=file+'.tmp',fd=fs.openSync(tmp,'wx',0o600);try{fs.writeFileSync(fd,F.canonical(value));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 fs.renameSync(tmp,file);const d=fs.openSync(path.dirname(file),'r');try{fs.fsyncSync(d);}finally{fs.closeSync(d);}
}
function readBounded(file,cap){
 const s=fs.lstatSync(file);need(s.isFile()&&!s.isSymbolicLink()&&s.size<=cap,'CAPTURE_METADATA_LIMIT');
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const b=Buffer.alloc(s.size);let off=0;while(off<b.length){const n=fs.readSync(fd,b,off,b.length-off,off);need(n>0,'CAPTURE_METADATA_TRUNCATED');off+=n;}need(fs.readSync(fd,Buffer.alloc(1),0,1,off)===0,'CAPTURE_METADATA_LIMIT');return b;}finally{fs.closeSync(fd);}
}
function canonicalRead(file,cap=2*1024*1024){const b=readBounded(file,cap);let r;try{r=JSON.parse(b.toString('utf8'));}catch{fail('CAPTURE_METADATA_INVALID');}
 need(hash(b)===F.digest(r),'CAPTURE_METADATA_NONCANONICAL');return r;}
const requestDigest=(q)=>F.digest({seq:q.seq??q.id,role:q.role,method:q.method,params:q.params});
const semanticSummary=r=>{const {peakIndexScratchBytes,...summary}=r;return summary;};
function createTransportJournal(file){
 const fd=fs.openSync(file,'wx',0o600);fs.fsyncSync(fd);let size=0,issued=E.budget(),reserved=E.budget(),closed=false,reservedCount=0,retainedCount=0;
 function append(x){
  const b=Buffer.from(F.canonical(x)+'\n');need(b.length<=4096&&size+b.length<=P.maxTransportJournalBytes,'TRANSPORT_JOURNAL_LIMIT');
  fs.writeFileSync(fd,b);fs.fsyncSync(fd);size+=b.length;
 }
 return {
  reserve(q,a){need(q.seq===reservedCount+1&&size+4096*3<=P.maxTransportJournalBytes,'TRANSPORT_JOURNAL_LIMIT');
   append({phase:'reserved',seq:q.seq,role:q.role,method:q.method,requestDigest:requestDigest(q),issuedAtMs:a.issuedAtMs,
    estimatedLedgerAfterIssue:q.estimatedLedgerAfterIssue,prospectiveAdmission:q.prospectiveAdmission});reservedCount++;reserved=q.estimatedLedgerAfterIssue;},
  issued(q){need(q.id===issued.logicalRequests+1&&q.id===reservedCount,'TRANSPORT_ISSUE_SEQUENCE_MISMATCH');
   const next=E.debit(issued,q.role,[q.method]);append({phase:'issued',seq:q.id,role:q.role,method:q.method,requestDigest:requestDigest(q),issuedLedgerAfter:next});issued=next;},
  retained(q,a,row){need(q.seq===retainedCount+1&&q.seq===reservedCount&&row.seq===q.seq,'TRANSPORT_RETAIN_SEQUENCE_MISMATCH');
   append({phase:'retained',seq:q.seq,role:q.role,method:q.method,requestDigest:requestDigest(q),outcome:a.outcome,httpStatus:a.httpStatus,
    rawSha256:row.rawSha256,compressedSha256:row.compressedSha256});retainedCount++;},
  finish(){if(!closed){fs.fsyncSync(fd);fs.closeSync(fd);closed=true;}
   const b=readBounded(file,P.maxTransportJournalBytes);need(b.length===size,'TRANSPORT_JOURNAL_SIZE_MISMATCH');
   return {reservedCount,issuedCount:issued.logicalRequests,retainedCount,estimatedReservedLedger:reserved,estimatedIssuedLedger:issued,journalBytes:size,journalSha256:hash(b)};}
 };
}
async function capture({env,root,indexFile,fetcher,clock,pause,evidenceMode,limits,indexOptions}){
 authorize(env);const mock=evidenceMode==='mock-guarded-transport';
 need(mock||evidenceMode==='guarded-network','FRAMED_CAPTURE_MODE_INVALID');
 need(typeof fetcher==='function'&&typeof clock==='function'&&typeof pause==='function','CAPTURE_TRANSPORT_REQUIRED');
 // Actual live entrypoint accepts no cap or index override.
 need(mock||(!limits&&!indexOptions),'NO_LIVE_CAPTURE_OVERRIDES');
 need(!fs.existsSync(root),'CAPTURE_DIRECTORY_EXISTS');
 fs.mkdirSync(root,{mode:0o700});const start=clock();need(Number.isSafeInteger(start),'CAPTURE_CLOCK_INVALID');
 let previous=start;function boundedClock(){const t=clock();need(Number.isSafeInteger(t)&&t>=previous,'CAPTURE_CLOCK_INVALID');previous=t;need(t-start<=P.captureWallMs,'WALL_TIME_EXHAUSTED');return t;}
 const telemetry=[],journal=createTransportJournal(path.join(root,'transport-journal.jsonl')),writer=F.createGuardedWriter(path.join(root,'frame-store'),{limits});
 let semantic;
 try{
  const transport=Live.makeTransport({env,fetcher,clock:boundedClock,start,telemetry,onIssued:q=>journal.issued(q)});
  const source=R.createGuardedFrameSource({writer,transport,clock:boundedClock,pause:async ms=>{
   need(boundedClock()-start+ms<=P.captureWallMs,'WALL_TIME_EXHAUSTED');await pause(ms);
  },onReserved:(q,a)=>journal.reserve(q,a),onRetained:(q,a,row)=>journal.retained(q,a,row)});
  semantic=await S.semanticRun({source,indexFile,prior:!mock,guarded:true,indexOptions});
 }catch(error){
  semantic={schema:'weaver-bd07-semantic-adapter/v1',semanticReducerOnly:true,liveCaptureAccepted:false,originalFullProofAccepted:false,originalStageAccepted:false,
   independentLiveMultiReplayVerified:false,status:'blocked',failure:typeof error?.code==='string'?error.code:'FRAMED_CAPTURE_FAILURE',scope:P.scope,
   positions:0,estimatedAttemptLedger:E.budget(),coverageComplete:false};
 }
 const j=journal.finish();
 // If an unexpected reducer exception occurred after issuance, retain the
 // fsynced reservation ledger rather than falsely reporting zero attempts.
 if(semantic.estimatedAttemptLedger.logicalRequests<j.reservedCount){semantic.estimatedAttemptLedger=j.estimatedReservedLedger;semantic.positions=j.reservedCount;}
 let complete=semantic.status==='semantic-transport-complete'&&semantic.coverageComplete===true&&
  semantic.estimatedAttemptLedger.logicalRequests===j.issuedCount&&j.issuedCount===j.retainedCount&&j.reservedCount===j.issuedCount&&telemetry.length===j.issuedCount&&
  eq(semantic.estimatedAttemptLedger,j.estimatedIssuedLedger);
 const framed=writer.seal({sourceClass:evidenceMode,status:complete?'capture-complete-await-review':'blocked',
  metadata:{capturePlanSha256:PLAN_SHA,sourceSha:env.GITHUB_SHA,semanticSummary:semanticSummary(semantic),journal:j}});
 const receipt={schema:'weaver-bd07-framed-capture/v1',sourceSha:env.GITHUB_SHA,planSha256:PLAN_SHA,evidenceMode,fixtureOnly:mock,
  ownerFreeTierConfirmed:true,billingIndependentlyVerified:false,paidBudgetUsd:0,scope:P.scope,
  originalFullProofAccepted:false,originalStageAccepted:false,liveCaptureAccepted:false,independentLiveMultiReplayVerified:false,
  captureComplete:complete,status:complete?(mock?'mock-framed-capture-complete':'framed-capture-complete-await-offline-review'):'blocked',
  logicalAttemptsReserved:semantic.estimatedAttemptLedger.logicalRequests,issuedHttpEnvelopes:j.issuedCount,liveCalls:mock?0:j.issuedCount,
  retainedFrames:framed.counts.frames,estimatedIssuedLedger:j.estimatedIssuedLedger,frameStoreManifestDigest:framed.manifestDigest,frameChainDigest:framed.frameChainDigest,
  journal:j,semantic:semanticSummary(semantic),peakIndexScratchBytes:semantic.peakIndexScratchBytes??0};
 if(!complete)receipt.failure=semantic.failure||'FRAMED_TRANSPORT_LEDGER_MISMATCH';
 const manifest={...receipt,manifestDigest:F.digest(receipt)};atomic(path.join(root,'capture-manifest.json'),manifest);return manifest;
}
function mockCapture(options){
 need(typeof options?.fetcher==='function'&&typeof options.clock==='function'&&typeof options.pause==='function','MOCK_TRANSPORT_REQUIRED');
 return capture({...options,evidenceMode:'mock-guarded-transport'});
}
async function actualCapture(){
 const env=process.env;authorize(env);
 const root=path.join(BASE,'e4-framed-capture-results'),scratch=fs.mkdtempSync(path.join(os.tmpdir(),'bd07-e4c-index-'));
 try{return await capture({env,root,indexFile:path.join(scratch,'semantic.sqlite'),fetcher:globalThis.fetch,
  clock:()=>Math.floor(performance.now()),pause:ms=>new Promise(r=>setTimeout(r,Math.ceil(ms)+1)),evidenceMode:'guarded-network'});}
 finally{fs.rmSync(scratch,{recursive:true,force:true});}
}
function openCapture(root){
 const p=canonicalRead(path.join(root,'capture-manifest.json'));
 need(p?.schema==='weaver-bd07-framed-capture/v1'&&p.planSha256===PLAN_SHA&&SHA.test(p.sourceSha||'')&&eq(p.scope,P.scope)&&
  p.captureComplete===true&&p.ownerFreeTierConfirmed===true&&p.billingIndependentlyVerified===false&&p.paidBudgetUsd===0&&
  p.originalFullProofAccepted===false&&p.originalStageAccepted===false&&p.liveCaptureAccepted===false&&p.independentLiveMultiReplayVerified===false,'FRAMED_CAPTURE_NOT_COMPLETE');
 const {manifestDigest,...body}=p;need(F.digest(body)===manifestDigest,'FRAMED_CAPTURE_MANIFEST_MISMATCH');
 const mock=p.evidenceMode==='mock-guarded-transport';
 need((mock&&p.fixtureOnly===true&&p.liveCalls===0&&p.status==='mock-framed-capture-complete')||
  (p.evidenceMode==='guarded-network'&&p.fixtureOnly===false&&p.liveCalls===p.issuedHttpEnvelopes&&p.status==='framed-capture-complete-await-offline-review'),'FRAMED_CAPTURE_MODE_INVALID');
 const reader=F.openGuardedReader(path.join(root,'frame-store')),m=reader.manifest;
 need(m.sourceClass===p.evidenceMode&&m.status==='capture-complete-await-review'&&m.manifestDigest===p.frameStoreManifestDigest&&
  m.frameChainDigest===p.frameChainDigest&&m.metadata.capturePlanSha256===PLAN_SHA&&m.metadata.sourceSha===p.sourceSha&&eq(m.metadata.semanticSummary,p.semantic)&&eq(m.metadata.journal,p.journal),'FRAMED_STORE_BINDING_MISMATCH');
 if(!mock)need(eq(m.caps,F.CAP),'LIVE_FRAME_CAP_OVERRIDE');
 const j=readBounded(path.join(root,'transport-journal.jsonl'),P.maxTransportJournalBytes);
 need(j.length===p.journal.journalBytes&&hash(j)===p.journal.journalSha256,'TRANSPORT_JOURNAL_HASH_MISMATCH');
 const lines=j.toString('utf8').split('\n');need(lines.pop()===''&&lines.length===m.frames.length*3,'TRANSPORT_JOURNAL_COUNT_MISMATCH');
 const records=lines.map(line=>{const v=JSON.parse(line);need(F.canonical(v)===line,'TRANSPORT_JOURNAL_NONCANONICAL');return v;});
 let ledger=E.budget();
 for(const [i,d] of m.frames.entries()){
  const [a,b,c]=records.slice(i*3,i*3+3);need([a.phase,b.phase,c.phase].join() === 'reserved,issued,retained'&&
   [a,b,c].every(x=>x.seq===d.seq&&x.role===d.role&&x.method===d.method&&x.requestDigest===a.requestDigest)&&
   c.rawSha256===d.rawSha256&&c.compressedSha256===d.compressedSha256&&c.outcome===d.outcome,'TRANSPORT_JOURNAL_FRAME_MISMATCH');
  ledger=E.debit(ledger,d.role,[d.method]);need(eq(b.issuedLedgerAfter,ledger)&&eq(a.estimatedLedgerAfterIssue,ledger),'TRANSPORT_JOURNAL_LEDGER_MISMATCH');
 }
 const n=m.frames.length;
 need(n>0&&n<=P.logicalRequestCeiling&&p.logicalAttemptsReserved===n&&p.issuedHttpEnvelopes===n&&p.retainedFrames===n&&
  p.journal.reservedCount===n&&p.journal.issuedCount===n&&p.journal.retainedCount===n&&eq(ledger,p.estimatedIssuedLedger)&&
  eq(ledger,p.journal.estimatedIssuedLedger)&&eq(ledger,p.journal.estimatedReservedLedger)&&eq(ledger,m.estimatedCommittedFrameLedger)&&eq(ledger,p.semantic.estimatedAttemptLedger),'FRAMED_CAPTURE_LEDGER_MISMATCH');
 return {p,reader,records,mock};
}
async function replayCapture(root,indexFile,{mode='clean',checkpoint=null}={}){
 const {p,reader,records,mock}=openCapture(root),m=reader.manifest,n=m.frames.length;
 need(['clean','interrupted','resume'].includes(mode),'FRAMED_REPLAY_MODE_INVALID');
 let cut=null,saved=null,checked=false,cursor=0;
 if(mode==='interrupted'){cut=Math.max(1,Math.floor(n/2));need(cut<n,'INSUFFICIENT_FRAME_RESTART_EVIDENCE');}
 if(mode==='resume'){
  need(checkpoint?.schema==='weaver-bd07-framed-checkpoint/v1'&&checkpoint.captureManifestDigest===p.manifestDigest&&checkpoint.frameStoreManifestDigest===m.manifestDigest&&
   checkpoint.planSha256===PLAN_SHA&&Number.isSafeInteger(checkpoint.cursor)&&checkpoint.cursor>0&&checkpoint.cursor<n,'FRAMED_CHECKPOINT_INVALID');
  const {checkpointDigest,...body}=checkpoint;need(F.digest(body)===checkpointDigest&&R.prefixChain(m.frames,checkpoint.cursor)===checkpoint.prefixFrameChainDigest,'FRAMED_CHECKPOINT_HASH_MISMATCH');cut=checkpoint.cursor;
 }
 const iterator=reader.frames()[Symbol.asyncIterator]();
 try{
  const r=await S.semanticRun({source:async q=>{
   const next=await iterator.next();need(!next.done,'FRAMED_SOURCE_INCOMPLETE');const a=next.value,[reserved,issued,retained]=records.slice(cursor*3,cursor*3+3);cursor++;
   need(a.seq===q.seq&&a.role===q.role&&a.method===q.method&&eq(a.params,q.params)&&reserved.requestDigest===requestDigest(q)&&
    reserved.issuedAtMs===a.issuedAtMs&&eq(reserved.estimatedLedgerAfterIssue,q.estimatedLedgerAfterIssue)&&eq(reserved.prospectiveAdmission,q.prospectiveAdmission)&&
    issued.requestDigest===requestDigest(q)&&retained.httpStatus===a.httpStatus,'FRAMED_REQUEST_JOURNAL_MISMATCH');
   Live.requestAllowed({id:q.seq,jsonrpc:'2.0',role:q.role,method:q.method,params:q.params});
   if(Object.hasOwn(a,'result'))need(eq(Live.sanitizeEnvelope({id:q.seq,role:q.role,method:q.method},{jsonrpc:'2.0',id:q.seq,result:a.result}).result,a.result),'FRAMED_RESULT_NOT_SANITIZED');
   return a;
  },indexFile,prior:!mock,guarded:true,interruptAt:cut,onBoundary:async state=>{
   const body={schema:'weaver-bd07-framed-checkpoint/v1',captureManifestDigest:p.manifestDigest,frameStoreManifestDigest:m.manifestDigest,planSha256:PLAN_SHA,cursor:state.cursor,
    prefixFrameChainDigest:R.prefixChain(m.frames,state.cursor),ledger:state.ledger,partialSemanticDigest:state.partialDigest};
   if(mode==='interrupted'){saved={...body,checkpointDigest:F.digest(body)};fail('OFFLINE_INTERRUPT_10');}
   need(mode==='resume'&&eq(body,(({checkpointDigest,...x})=>x)(checkpoint)),'FRAMED_RESTART_PREFIX_MISMATCH');checked=true;
  }});
  if(mode==='interrupted'){need(r.failure==='OFFLINE_INTERRUPT_10'&&saved&&cursor===cut,'FRAMED_INTERRUPTION_INVALID');return saved;}
  if(mode==='resume')need(checked,'FRAMED_PREFIX_UNREACHED');
  need(cursor===n&&(await iterator.next()).done&&r.status==='semantic-transport-complete'&&r.coverageComplete&&eq(semanticSummary(r),p.semantic),'FRAMED_SEMANTIC_REPLAY_MISMATCH');
  return {schema:'weaver-bd07-framed-offline-replay/v1',captureManifestDigest:p.manifestDigest,frameStoreManifestDigest:m.manifestDigest,frameChainDigest:m.frameChainDigest,
   evidenceMode:p.evidenceMode,fixtureOnly:p.fixtureOnly,offlineReplayFromSingleCapture:true,independentLiveMultiReplayVerified:false,
   originalFullProofAccepted:false,originalStageAccepted:false,liveCaptureAccepted:false,
   canonicalEventDigest:r.canonicalEventDigest,canonicalPoolDigest:r.canonicalPoolDigest,canonicalCoverageDigest:r.canonicalCoverageDigest,
   observedHeaderDigest:r.observedHeaderDigest,counts:r.counts,actualCaptureAttemptLedger:p.estimatedIssuedLedger,issuedHttpEnvelopes:p.issuedHttpEnvelopes,liveCalls:p.liveCalls};
 }finally{await iterator.return?.();}
}
async function cli(){
 const [mode,root,dir]=process.argv.slice(2);
 if(mode==='capture'){
  need(root===undefined&&dir===undefined,'NO_LIVE_CAPTURE_OVERRIDES');const r=await actualCapture();
  console.log(r.status,r.logicalAttemptsReserved,r.issuedHttpEnvelopes,r.failure||'');if(!r.captureComplete)process.exitCode=1;return;
 }
 need(root&&dir&&['clean-1','clean-2','interrupted','resume','finalize'].includes(mode),'OFFLINE_FRAMED_REPLAY_USAGE');
 fs.mkdirSync(dir,{recursive:true});const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'bd07-e4c-replay-')),index=path.join(scratch,'index.sqlite'),ck=path.join(dir,'capture-checkpoint.json');
 try{
  if(mode==='interrupted'){atomic(ck,await replayCapture(root,index,{mode:'interrupted'}));process.exitCode=10;return;}
  if(mode==='finalize'){
   const expected=await replayCapture(root,index,{mode:'resume',checkpoint:canonicalRead(ck)});
   for(const name of ['clean-1','clean-2','resume'])need(eq(expected,canonicalRead(path.join(dir,name+'.json'))),'FRAMED_REPLAY_OUTPUT_MISMATCH');
   atomic(path.join(dir,'capture-replay-manifest.json'),{...expected,offlineReplayVerified:true,reviewRequired:true});return;
  }
  atomic(path.join(dir,mode+'.json'),await replayCapture(root,index,{mode:mode==='resume'?'resume':'clean',checkpoint:mode==='resume'?canonicalRead(ck):null}));
 }finally{fs.rmSync(scratch,{recursive:true,force:true});}
}
if(require.main===module)cli().catch(error=>{console.error(error.code||'FRAMED_CAPTURE_FAILURE');process.exitCode=1;});
module.exports={P,PLAN_SHA,BRANCH,authorize,mockCapture,openCapture,replayCapture};
