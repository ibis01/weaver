'use strict';
// Private local E8 runner. No workflow entry point. Default invocation refuses.
// Actual network path requires exact reviewed clean checkout, private anchors,
// prior E7 raw recheck, explicit one-time consent, and durable exclusive lock.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{performance}=require('node:perf_hooks'),readline=require('node:readline/promises');
const M=require('./buyer-batch-e8-v1'),A=require('./buyer-batch-e8-prerequisites-v1'),F=require('./capture-frame-store-v1'),G=require('./buyer-holdout-e7-guarded-v1'),L=require('./e7-local-policy-v1'),{endpoint}=require('../bd-07-method-probe/probe-v1');
const {need,sha,eq,int,obj,LIMIT:C}=M,AUTH=Symbol('E8-verified-private-local-owner'),CONSENT='consent-v1.json',LOCK='dispatch-v1.lock.json';
const SAFE=/^E8_[A-Z_0-9]{1,64}$/;
const safe=e=>typeof e?.code==='string'&&SAFE.test(e.code)?e.code:'E8_REFUSED_OR_BLOCKED';
function stateDir(create=false){
 const home=fs.realpathSync(os.userInfo().homedir),base=L.secureDir(path.join(home,'.local','state','eritrace'));
 return L.secureDir(path.join(base,'bd07-e8-v1'),create);
}
function priorDir(){return L.secureDir(path.join(fs.realpathSync(os.userInfo().homedir),'.local','state','eritrace','bd07-e7-v1'))}
function requireUnused(dir){L.secureDir(dir);need(!fs.existsSync(path.join(dir,LOCK))&&!fs.existsSync(path.join(dir,'results')),'E8_ATTEMPT_ALREADY_RESERVED')}
function checkout(sha){try{L.verifyCheckout(sha)}catch{need(false,'E8_CHECKOUT_REFUSED')}}
function consentRecord(sourceSha){
 need(/^[a-f0-9]{40}$/.test(sourceSha),'E8_CHECKOUT_REFUSED');
 return {schema:'weaver-bd07-e8-local-owner-consent/v1',sourceSha,planSha256:M.PLAN,selectionDigest:M.SEL,requestKeyDigest:M.REQUEST_DIGEST,sourceE4ZipSha256:M.E4,sourceTraceSha256:M.E6,priorE7ResultSha256:M.E7RESULT,scope:'fixed-48-event-evidence-only',ownerApprovesExactlyOneAttempt:true,bothProvidersFreeOnlyConfirmed:true,paidOveragesDisabledConfirmed:true,sufficientUnusedFreeQuotaConfirmed:true,privateRawRetentionConfirmed:true,logicalRequestCeiling:C.logical,perProviderCeiling:C.perProvider,infuraEstimatedHardCeiling:C.primaryHard,alchemyBillingHardCeiling:C.alchemyHard,alchemyThroughputHardCeiling:C.alchemyHard,wallMs:C.wallMs,requestMs:C.requestMs,noRetryOrFallback:true,noReplacement:true,noTrading:true,noNewBuyerAcceptance:true,noPredictiveClaim:true,paidBudgetUsd:0};
}
function writeConsent(dir,sourceSha){
 requireUnused(dir);const b=Buffer.from(F.canonical(consentRecord(sourceSha))+'\n');
 try{L.fileExclusive(dir,CONSENT,b)}catch{need(false,'E8_CONSENT_EXISTS_OR_REFUSED')}
 return {sourceSha,consentSha256:sha(b),planSha256:M.PLAN,actualLiveCalls:0};
}
function readConsent(dir,sourceSha,hash){
 L.secureDir(dir);need(/^[0-9a-f]{64}$/.test(hash),'E8_CONSENT_REQUIRED');
 const b=A.privateRead(path.join(dir,CONSENT),null,65536);
 need(sha(b)===hash&&b.equals(Buffer.from(F.canonical(consentRecord(sourceSha))+'\n')),'E8_CONSENT_REFUSED');
 return {sourceSha,planSha256:M.PLAN,consentSha256:hash};
}
function lockAttempt(dir,sourceSha,hash){
 const a=readConsent(dir,sourceSha,hash);requireUnused(dir);
 const b=Buffer.from(F.canonical({schema:'weaver-bd07-e8-local-dispatch-lock/v1',...a,reservedAt:new Date().toISOString(),selectionDigest:M.SEL,requestKeyDigest:M.REQUEST_DIGEST,paidBudgetUsd:0,scope:'one-attempt-no-retries'})+'\n');
 try{L.fileExclusive(dir,LOCK,b)}catch{need(false,'E8_ATTEMPT_ALREADY_RESERVED')}
 return {...a,lockSha256:sha(b),mode:'private-local-single-attempt'};
}
const zero=()=>({logicalRequests:0,httpEnvelopes:0,primaryCalls:0,independentCalls:0,estimatedInfuraCredits:0,estimatedAlchemyBillingCu:0,estimatedAlchemyThroughputCu:0,responseBytes:0});
function debit(b,q){
 need(b.logicalRequests<C.logical&&q.request.id===b.logicalRequests+1&&q.role===(b.logicalRequests%2?'independent':'primary'),'E8_BUDGET_OR_ORDER');
 b.logicalRequests++;b.httpEnvelopes++;const m=q.request.method;
 if(q.role==='primary'){b.primaryCalls++;b.estimatedInfuraCredits+=m==='eth_chainId'?5:80}
 else{b.independentCalls++;const c=m==='eth_call'?26:m==='eth_chainId'?0:20;b.estimatedAlchemyBillingCu+=c;b.estimatedAlchemyThroughputCu+=m==='eth_chainId'?5:c}
 need(b.primaryCalls<=C.perProvider&&b.independentCalls<=C.perProvider&&b.logicalRequests<=C.logical&&b.httpEnvelopes<=C.logical&&b.estimatedInfuraCredits<=C.primaryHard&&b.estimatedAlchemyBillingCu<=C.alchemyHard&&b.estimatedAlchemyThroughputCu<=C.alchemyHard,'E8_BUDGET_EXHAUSTED');
}
async function bodyBytes(response,remaining,check){
 const reader=response.body?.getReader();need(reader,'E8_BODY_STREAM');
 const chunks=[];let n=0,k=0;
 try{for(;;){const b=await reader.read();check();if(b.done)break;need(++k<=65536&&b.value instanceof Uint8Array,'E8_BODY_STREAM');n+=b.value.byteLength;need(n<=Math.min(C.responseBytes,remaining),'E8_BODY_LIMIT');chunks.push(Buffer.from(b.value));}}
 catch(e){await reader.cancel().catch(()=>{});e.observedBytes=n;throw e}finally{reader.releaseLock()}
 return Buffer.concat(chunks,n);
}
function parsed(b,id){
 let x;try{x=G.strictJson(b)}catch{need(false,'E8_STRICT_JSON')}
 need(obj(x)&&x.jsonrpc==='2.0'&&x.id===id&&Object.hasOwn(x,'result')&&!Object.hasOwn(x,'error'),'E8_RPC_RESPONSE');return x;
}
function validateReuse(p,reused){
 need(Array.isArray(reused)&&reused.length===9,'E8_REUSE_COVERAGE');
 for(const [i,x] of reused.entries()){const j=p.reusedKeys[i];need(x.keyDigest===j.keyDigest&&eq(x.source,j.reuse)&&obj(x.safe),'E8_REUSE_COVERAGE')}
}
async function run({p,reused,proof,env,fetcher,clock,pause,onJournal,onCapture,fixtureOnly,auth,localApproval}){
 need(fixtureOnly===true||auth===AUTH&&localApproval?.mode==='private-local-single-attempt'&&localApproval.planSha256===M.PLAN&&/^[a-f0-9]{40}$/.test(localApproval.sourceSha)&&/^[0-9a-f]{64}$/.test(localApproval.lockSha256),'E8_LOCAL_AUTH_REQUIRED');
 need(typeof fetcher==='function'&&typeof clock==='function'&&typeof pause==='function'&&typeof onJournal==='function'&&typeof onCapture==='function','E8_RUNTIME_REQUIRED');
 M.validateShape(p);validateReuse(p,reused);
 need(proof?.archiveFramesVerified===1756&&proof.archivedRowsVerified===48&&proof.traceRowsVerified===104533&&proof.traceRootsVerified===48&&proof.priorE7RawFramesReverified===100&&proof.priorE7PairsReverified===50&&proof.actualLiveCalls===0,'E8_PREREQUISITE_REQUIRED');
 let blocked=null,issued=0,start=null,last=null,prev=null,chain='0'.repeat(64),prior=null,observed=0;
 const ledger=zero(),frames=[],pairs=[],attempts=[];
 const now=()=>{const t=clock();need(int(t)&&(prev===null||t>=prev),'E8_CLOCK');if(start===null)start=t;prev=t;need(t-start<=C.wallMs,'E8_WALL');return t-start};
 const journal=async x=>{try{await onJournal(x)}catch{need(false,'E8_JOURNAL')}}
 const capture=async(f,b)=>{try{await onCapture(f,b)}catch{need(false,'E8_CAPTURE')}}
 try{
  let urls;try{urls={primary:endpoint(env.BD07_PRIMARY_RPC_URL,'primary'),independent:endpoint(env.BD07_ALCHEMY_RPC_URL,'crosscheck')}}catch{need(false,'E8_ENDPOINT')}
  for(const q of M.requests(p)){
   let t=now();const due=last===null?t:last+(q.role==='primary'?1500:2000);
   for(let n=0;t<due;n++){need(n<16&&due<=C.wallMs,'E8_PACING');const before=t;await pause(due-t);t=now();need(t>before,'E8_PACING')}
   need(t<C.wallMs,'E8_WALL');debit(ledger,q);
   const row={id:q.request.id,role:q.role,keyDigest:q.j.keyDigest,method:q.request.method,issuedAtMs:t,outcome:'blocked'};attempts.push(row);
   await journal({phase:'issued',...row,estimatedLedgerAfterIssue:{...ledger}});
   let journalStarted=false;
   try{
    const check=()=>need(now()-t<=C.requestMs,'E8_TIMEOUT');let resp;try{issued++;resp=await fetcher(urls[q.role],{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(q.request),redirect:'error',signal:AbortSignal.timeout(Math.max(1,Math.min(C.wallMs-t,C.requestMs)))})}catch(e){need(false,['AbortError','TimeoutError'].includes(e?.name)?'E8_TIMEOUT':'E8_NETWORK_OR_REDIRECT')}
    check();need(int(resp?.status)&&resp.status>=100&&resp.status<=599,'E8_HTTP_STATUS');row.httpStatus=resp.status;row.retryAfterPresent=resp.headers?.has('retry-after')===true;
    const b=await bodyBytes(resp,C.aggregateBytes-ledger.responseBytes,check);last=now();row.completedAtMs=last;check();ledger.responseBytes+=b.length;observed+=b.length;
    row.bodyBytes=b.length;row.bodySha256=sha(b);row.rawCaptureCommitted=false;
    const f={id:row.id,role:q.role,keyDigest:q.j.keyDigest,requestSha256:sha(Buffer.from(F.canonical(q.request))),bodySha256:sha(b),bodyBytes:b.length,httpStatus:resp.status,previousDigest:chain};
    const next=F.digest(f),sealed={...f,frameDigest:next};await capture(sealed,b);row.rawCaptureCommitted=true;chain=next;frames.push(sealed);
    need(resp.status===200,resp.status===429?'E8_RATE_LIMITED':resp.status===402?'E8_PAYMENT_REQUIRED':[401,403].includes(resp.status)?'E8_AUTH_REFUSED':'E8_HTTP_FAILURE');
    const n=M.normalize(p,q,parsed(b,q.request.id).result);row.outcome='shape-verified';
    if(q.role==='primary'){need(prior===null,'E8_INCOMPLETE');prior=n}
    else{need(prior&&eq(prior.canonical,n.canonical),'E8_INDEPENDENT_MISMATCH');pairs.push({keyDigest:q.j.keyDigest,safe:n.safe,independentlyMatching:!fixtureOnly,matchingFixturePair:fixtureOnly});prior=null}
    journalStarted=true;await journal({phase:'result',...row,frameDigest:chain,ledger:{...ledger}});
   }catch(e){row.failure=safe(e);if(int(e?.observedBytes)){row.observedBodyBytes=e.observedBytes;observed+=e.observedBytes}if(row.completedAtMs===undefined){try{row.completedAtMs=now()}catch{}}
    if(!journalStarted&&row.failure!=='E8_JOURNAL')await journal({phase:'result',...row,frameDigest:frames.at(-1)?.id===row.id?chain:null,ledger:{...ledger}});
    need(false,row.failure);}
  }
  need(ledger.logicalRequests===426&&issued===426&&ledger.primaryCalls===213&&ledger.independentCalls===213&&ledger.estimatedInfuraCredits===C.primaryExpected&&ledger.estimatedAlchemyBillingCu===C.alchemyExpected&&ledger.estimatedAlchemyThroughputCu===C.alchemyThroughputExpected&&pairs.length===213&&frames.length===426&&prior===null,'E8_INCOMPLETE');
  const done=new Set([...pairs,...reused].map(x=>x.keyDigest));need(done.size===222&&p.rows.every(r=>M.rowKeys(r).every(([,k])=>done.has(F.digest(k)))),'E8_ROW_COVERAGE');
 }catch(e){blocked=safe(e)}
 return {schema:'weaver-bd07-e8-private-batch/v1',planSha256:M.PLAN,selectionDigest:M.SEL,requestKeyDigest:M.REQUEST_DIGEST,sourceSha:localApproval?.sourceSha??null,localApproval:localApproval??null,fixtureOnly,status:blocked?'blocked':fixtureOnly?'mock-complete':'network-complete-await-review',failure:blocked,actualLiveCalls:fixtureOnly?0:issued,issuedHttpEnvelopes:issued,logicalAttemptsReserved:ledger.logicalRequests,responseBytesObserved:observed,ledger,frames,frameChainDigest:chain,attempts,pairs,reused,rowsCovered:blocked?null:48,prerequisites:proof,paidBudgetUsd:0,billingIndependentlyVerified:false,acceptedNewBuyerCount:0,economicBuyerAccepted:false,allRowsRemainUnresolved:true,originalFullProofAccepted:false,originalStageAccepted:false,populationAcceptance:false,predictiveValidationAccepted:false,reviewRequired:true};
}
function mockGuarded(o){return run({...o,fixtureOnly:true,auth:null,localApproval:null})}
function verifyPrivateCapture(dir,p,result,{normalize=false}={}){
 L.secureDir(dir);const expected=M.requests(p),names=fs.readdirSync(dir).sort(),wanted=result.frames.map(f=>String(f.id).padStart(3,'0')+'.bin').sort();
 need(result.planSha256===M.PLAN&&result.selectionDigest===M.SEL&&result.requestKeyDigest===M.REQUEST_DIGEST&&result.frames.length<=426&&eq(names,wanted),'E8_SEAL_SCOPE');
 let chain='0'.repeat(64),total=0,prior=null,paired=0;
 for(const [i,f] of result.frames.entries()){
  const q=expected[i],{frameDigest,...meta}=f;need(q&&f.id===i+1&&f.role===q.role&&f.keyDigest===q.j.keyDigest&&f.previousDigest===chain&&f.requestSha256===sha(Buffer.from(F.canonical(q.request)))&&int(f.bodyBytes)&&f.bodyBytes<=C.responseBytes,'E8_SEAL_FRAME');
  const b=A.privateRead(path.join(dir,String(f.id).padStart(3,'0')+'.bin'),f.bodyBytes);need(sha(b)===f.bodySha256,'E8_SEAL_HASH');
  total+=b.length;need(total<=C.aggregateBytes,'E8_SEAL_LIMIT');chain=F.digest(meta);need(chain===frameDigest,'E8_SEAL_CHAIN');
  if(normalize){need(f.httpStatus===200,'E8_SEAL_HTTP');const n=M.normalize(p,q,parsed(b,q.request.id).result);
   if(q.role==='primary')prior=n;else {need(prior&&eq(prior.canonical,n.canonical)&&result.pairs[paired]?.keyDigest===q.j.keyDigest&&eq(result.pairs[paired].safe,n.safe),'E8_SEAL_NORMALIZATION');paired++;prior=null}}
 }
 need(chain===result.frameChainDigest,'E8_SEAL_CHAIN');
 if(result.status!=='blocked')need(result.frames.length===426&&total===result.ledger.responseBytes,'E8_SEAL_COMPLETE');
 if(normalize)need((result.status==='network-complete-await-review'&&result.fixtureOnly===false||result.status==='mock-complete'&&result.fixtureOnly===true)&&paired===213&&prior===null&&result.pairs.length===213,'E8_SEAL_NORMALIZATION');
 return {framesVerified:result.frames.length,rawBytesVerified:total,finalFrameChainDigest:chain,providerPairsRecomputed:paired,privateCaptureVerified:true};
}
function validateCompleteJournal(p,result,bytes){
 need(Buffer.isBuffer(bytes)&&bytes.length<=4*1024*1024&&bytes.at(-1)===10,'E8_JOURNAL_BYTES');
 const lines=bytes.toString('utf8').trimEnd().split('\n'),qs=M.requests(p),ledger=zero();
 need(lines.length===852&&result.attempts.length===426&&result.frames.length===426,'E8_JOURNAL_COUNT');
 for(const [i,q] of qs.entries()){
  const issued=G.strictJson(Buffer.from(lines[2*i])),finished=G.strictJson(Buffer.from(lines[2*i+1])),a=result.attempts[i],f=result.frames[i];
  debit(ledger,q);
  need(issued.phase==='issued'&&issued.id===i+1&&issued.role===q.role&&issued.keyDigest===q.j.keyDigest&&issued.method===q.request.method&&issued.issuedAtMs===a.issuedAtMs&&eq(issued.estimatedLedgerAfterIssue,ledger),'E8_JOURNAL_ISSUE');
  ledger.responseBytes+=f.bodyBytes;
  need(finished.phase==='result'&&finished.id===i+1&&finished.role===q.role&&finished.keyDigest===q.j.keyDigest&&finished.method===q.request.method&&finished.outcome==='shape-verified'&&finished.httpStatus===200&&finished.rawCaptureCommitted===true&&finished.bodySha256===f.bodySha256&&finished.bodyBytes===f.bodyBytes&&finished.frameDigest===f.frameDigest&&finished.completedAtMs===a.completedAtMs&&eq(finished.ledger,ledger),'E8_JOURNAL_RESULT');
 }
 need(eq(ledger,result.ledger),'E8_JOURNAL_LEDGER');
 return {journalEntriesRecomputed:852,journalSha256:sha(bytes)};
}
async function preflight(source,approvedSha){
 checkout(approvedSha);A.verifyAcceptanceLineage();const paths=L.sourcePaths(source),file=path.join(source,'e8-plan.json');
 A.privateRead(file,null,512*1024);const p=M.loadPlan(file),proof=await A.archiveAndTrace(p,paths),prior=A.verifyPriorE7(p,priorDir());
 return {p,reused:prior.reused,proof:{...proof,priorE7RawFramesReverified:prior.priorE7RawFramesReverified,priorE7PairsReverified:prior.priorE7PairsReverified,priorE7FrameChainDigest:prior.priorE7FrameChainDigest,planSha256:M.PLAN,selectionDigest:M.SEL,requestKeyDigest:M.REQUEST_DIGEST,requestCeiling:426,reusedPairs:9}};
}
async function localActual({source,approvedSha,consentSha}){
 need(!process.env.NODE_OPTIONS&&!process.env.NODE_PATH&&!process.env.GITHUB_ACTIONS,'E8_LOCAL_RUNTIME');const dir=stateDir();requireUnused(dir);readConsent(dir,approvedSha,consentSha);
 const {p,reused,proof}=await preflight(source,approvedSha);
 need(typeof fs.statfsSync==='function','E8_PRIVATE_DISK');const disk=fs.statfsSync(dir,{bigint:true});need(disk.bavail*disk.bsize>=(1n<<30n),'E8_PRIVATE_DISK');
 const env={BD07_PRIMARY_RPC_URL:process.env.BD07_PRIMARY_RPC_URL,BD07_ALCHEMY_RPC_URL:process.env.BD07_ALCHEMY_RPC_URL};
 try{endpoint(env.BD07_PRIMARY_RPC_URL,'primary');endpoint(env.BD07_ALCHEMY_RPC_URL,'crosscheck')}catch{need(false,'E8_ENDPOINT')}
 checkout(approvedSha);const localApproval=lockAttempt(dir,approvedSha,consentSha);
 const out=path.join(dir,'results'),raw=path.join(out,'raw-private');fs.mkdirSync(out,{mode:0o700});fs.mkdirSync(raw,{mode:0o700});
 const fd=fs.openSync(path.join(out,'attempt-journal.jsonl'),'wx',0o600);
 try{
  const result=await run({p,reused,proof,env,fetcher:globalThis.fetch,clock:()=>Math.floor(performance.now()),pause:ms=>new Promise(resolve=>setTimeout(resolve,Math.ceil(ms)+1)),fixtureOnly:false,auth:AUTH,localApproval,
   onJournal:x=>{const b=Buffer.from(F.canonical(x)+'\n');need(b.length<=32768,'E8_JOURNAL');fs.writeFileSync(fd,b);fs.fsyncSync(fd)},
   onCapture:(f,b)=>{need(b.length===f.bodyBytes&&sha(b)===f.bodySha256,'E8_CAPTURE');L.fileExclusive(raw,String(f.id).padStart(3,'0')+'.bin',b)}});
  let seal;try{const journal=A.privateRead(path.join(out,'attempt-journal.jsonl'),null,4*1024*1024);seal={...verifyPrivateCapture(raw,p,result,{normalize:result.status!=='blocked'}),journalSha256:sha(journal),...(result.status!=='blocked'?validateCompleteJournal(p,result,journal):{})};}catch{seal={privateCaptureVerified:false};result.status='blocked';result.failure='E8_PRIVATE_CAPTURE_REFUSED'}
  const sealed={...result,privateCaptureSeal:seal};L.fileExclusive(out,'capability-result.json',Buffer.from(F.canonical(sealed)));return sealed;
 }finally{fs.closeSync(fd)}
}
function summary(r){return {status:r.status,failure:r.failure,sourceSha:r.sourceSha,planSha256:r.planSha256,selectionDigest:r.selectionDigest,requestKeyDigest:r.requestKeyDigest,actualLiveCalls:r.actualLiveCalls,logicalAttemptsReserved:r.logicalAttemptsReserved,ledger:r.ledger,matchingPairs:r.pairs.length,reusedPairs:r.reused.length,rowsCovered:r.rowsCovered,privateCaptureSeal:r.privateCaptureSeal,acceptedNewBuyerCount:0,reviewRequired:true}}
const phrase='APPROVE ONE E8 FREE-TIER RUN';
async function main(){
 const [mode,source,sha,consentSha]=process.argv.slice(2);
 if(mode==='--verify'&&process.argv.length===5){const {proof}=await preflight(source,sha);console.log(JSON.stringify({sourceSha:sha,...proof,localOnly:true}));return}
 if(mode==='--consent'&&process.argv.length===5){
  need(process.stdin.isTTY&&process.stdout.isTTY,'E8_INTERACTIVE_REQUIRED');await preflight(source,sha);const dir=stateDir(true);requireUnused(dir);
  console.log('No network calls made. Confirm reviewed SHA, one attempt, 48 fixed events, maximum 426 requests (213/provider), 17,100 Infura credit and 5,100 Alchemy CU hard estimates, $0 paid, sufficient free quota and paid overages disabled. Raw retained privately; no trading, new buyer acceptance or predictions.');
  const rl=readline.createInterface({input:process.stdin,output:process.stdout});let a;try{a=await rl.question('Type exactly "'+phrase+'" to create one-time consent: ')}finally{rl.close()}
  need(a===phrase,'E8_APPROVAL_DECLINED');console.log(JSON.stringify(writeConsent(dir,sha)));return;
 }
 if(mode==='--capture'&&process.argv.length===6){need(process.stdin.isTTY&&process.stdout.isTTY,'E8_INTERACTIVE_REQUIRED');const r=await localActual({source,approvedSha:sha,consentSha});console.log(JSON.stringify(summary(r)));if(r.status==='blocked')process.exitCode=1;return}
 if(mode==='--audit'&&process.argv.length===5){
  const {p,reused}=await preflight(source,sha),dir=stateDir(),out=L.secureDir(path.join(dir,'results')),r=G.strictJson(A.privateRead(path.join(out,'capability-result.json'),null,4*1024*1024));
  need(r.sourceSha===sha&&r.fixtureOnly===false&&r.actualLiveCalls===426&&eq(r.reused,reused),'E8_AUDIT_SOURCE');readConsent(dir,sha,r.localApproval.consentSha256);need(M.sha(A.privateRead(path.join(dir,LOCK),null,65536))===r.localApproval.lockSha256,'E8_AUDIT_LOCK');
  const seal=verifyPrivateCapture(path.join(out,'raw-private'),p,r,{normalize:true}),journal=validateCompleteJournal(p,r,A.privateRead(path.join(out,'attempt-journal.jsonl'),null,4*1024*1024));need(r.privateCaptureSeal.journalSha256===journal.journalSha256,'E8_AUDIT_JOURNAL');console.log(JSON.stringify({sourceSha:sha,planSha256:M.PLAN,consentAndLockVerified:true,...seal,...journal,actualNewLiveCalls:0}));return;
 }
 console.error('E8 HELP ONLY: --verify <private-source-dir> <reviewed-sha> | --consent <private-source-dir> <reviewed-sha> | --capture <private-source-dir> <reviewed-sha> <consent-sha256> | --audit <private-source-dir> <reviewed-sha>');process.exitCode=1;
}
if(require.main===module)main().catch(e=>{console.error(safe(e));process.exitCode=1});
module.exports={mockGuarded,verifyPrivateCapture,validateCompleteJournal,consentRecord,readConsent,writeConsent,lockAttempt,requireUnused,summary};
