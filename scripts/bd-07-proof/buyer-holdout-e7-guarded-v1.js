'use strict';
// E7 guarded transport source review. No CLI activation, no workflow here.
// Only injected fixture transport is exercised in tests; actual() requires
// the future separately registered manual workflow, real prerequisites and
// exact owner SHA/free-only attestation. No endpoint or credential in outputs.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{performance}=require('node:perf_hooks');
const {TextDecoder}=require('node:util');
const D=require('./buyer-holdout-e7-v1'),F=require('./capture-frame-store-v1'),{endpoint}=require('../bd-07-method-probe/probe-v1');
const P=D.P,C=P.recommended100RequestBudget;
const BRANCH='refs/heads/research/e7-ten-holdout-driver-review',WORKFLOW='bd-07-e7-holdout-v1.yml';
const LOCAL_AUTH=Symbol('verified-local-owner-authorization');
const E4_ZIP_SHA='a2888f4f8ed01fcc3fe9a41024b288c0657a79ee52ad390c4ce0585f35ef7580',E4_ZIP_BYTES=38479287;
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),eq=(a,b)=>F.digest(a)===F.digest(b),obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x),int=x=>Number.isSafeInteger(x)&&x>=0;
const need=(x,code)=>{if(!x)throw Object.assign(Error(code),{code})};
function authorize(e){
 need(e.GITHUB_ACTIONS==='true'&&e.GITHUB_EVENT_NAME==='workflow_dispatch'&&e.GITHUB_REPOSITORY==='ibis01/weaver'&&e.GITHUB_REF===BRANCH&&e.GITHUB_WORKFLOW_REF==='ibis01/weaver/.github/workflows/'+WORKFLOW+'@'+BRANCH&&e.GITHUB_WORKFLOW_SHA===e.GITHUB_SHA&&e.GITHUB_RUN_ATTEMPT==='1'&&/^[0-9a-f]{40}$/.test(e.GITHUB_SHA||'')&&e.BD07_E7_APPROVED_SHA===e.GITHUB_SHA&&e.BD07_E7_FREE_TIER_CONFIRMED==='true'&&e.BD07_E7_VERSION==='v1'&&e.BD07_E7_PLAN_SHA===D.PLAN_SHA&&e.BD07_E7_SINGLE_DISPATCH_GUARD_CONFIRMED==='true'&&e.BD07_E7_PRIVATE_RETENTION_CONFIRMED==='true','E7_MANUAL_APPROVAL_REQUIRED');
}
function verifyProof(p){
 need(eq(p,{schema:'weaver-bd07-e7-offline-prerequisites/v1',planSha256:D.PLAN_SHA,archivedFramesVerified:1756,eligibleUniverse:259,holdoutRows:10,rootReceiptAnchorsVerified:10,traceRows:104533,traceRootsVerified:10,traceSourceSha256:P.sourceBulkTraceSha256,actualLiveCalls:0,liveEvidenceAccepted:false,economicBuyerAccepted:false,populationAcceptance:false}),'E7_ARCHIVE_PREREQUISITE_REFUSED');
 return p;
}
// Strict UTF-8 and JSON duplicate-key detection. No raw provider text in any
// error; escaped-equivalent keys are decoded before comparing. Limit nesting.
function strictJson(bytes){
 let s;try{s=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{need(false,'E7_INVALID_UTF8')}
 let i=0;
 const ws=()=>{while(i<s.length&&/[\t\n\r ]/.test(s[i]))i++};
 const string=()=>{need(s[i]==='"','E7_NON_JSON');const start=i++;
  while(i<s.length){const c=s[i++];if(c==='"'){let k;try{k=JSON.parse(s.slice(start,i))}catch{need(false,'E7_NON_JSON')}return k;}
   if(c==='\\'){need(i<s.length,'E7_NON_JSON');i++;}else need(c.charCodeAt(0)>=32,'E7_NON_JSON');
  }need(false,'E7_NON_JSON');
 };
 function value(depth){
  need(depth<=64,'E7_JSON_DEPTH');ws();const c=s[i];
  if(c==='"'){string();return}
  if(c==='{'){i++;ws();const seen=new Set();if(s[i]==='}'){i++;return}
   for(;;){ws();const k=string();need(!seen.has(k),'E7_DUPLICATE_JSON_KEY');seen.add(k);ws();need(s[i++]===':','E7_NON_JSON');value(depth+1);ws();const d=s[i++];if(d==='}')break;need(d===',','E7_NON_JSON');}return}
  if(c==='['){i++;ws();if(s[i]===']'){i++;return}for(;;){value(depth+1);ws();const d=s[i++];if(d===']')break;need(d===',','E7_NON_JSON');}return}
  const m=/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(s.slice(i));need(m,'E7_NON_JSON');i+=m[0].length;
 }
 value(0);ws();need(i===s.length,'E7_NON_JSON');try{return JSON.parse(s)}catch{need(false,'E7_NON_JSON')}
}
const zero=()=>({logicalRequests:0,httpEnvelopes:0,primaryCalls:0,independentCalls:0,estimatedInfuraCredits:0,estimatedAlchemyBillingCu:0,estimatedAlchemyThroughputCu:0,responseBytes:0});
function debit(b,q){
 need(b.logicalRequests<100&&q.request.id===b.logicalRequests+1&&q.role===(b.logicalRequests%2?'independent':'primary'),'E7_BUDGET_OR_ORDER');
 b.logicalRequests++;b.httpEnvelopes++;
 if(q.role==='primary'){b.primaryCalls++;b.estimatedInfuraCredits+=80}else{b.independentCalls++;const c=['slot0','targetDecimals','wethDecimals'].includes(q.kind)?26:20;b.estimatedAlchemyBillingCu+=c;b.estimatedAlchemyThroughputCu+=c}
 need(b.logicalRequests<=C.logicalRequests&&b.httpEnvelopes<=C.httpEnvelopes&&b.primaryCalls<=C.maxPerProvider&&b.independentCalls<=C.maxPerProvider&&b.estimatedInfuraCredits<=C.infuraCredits&&b.estimatedAlchemyBillingCu<=C.alchemyBillingCu&&b.estimatedAlchemyThroughputCu<=C.alchemyThroughputCu,'E7_BUDGET_EXHAUSTED');
}
// Capture only bounded raw response bytes; never serialize a URL, response
// header value, arbitrary provider error, exception message or stack.
async function boundedBody(response,remaining,checkTime){
 const reader=response.body?.getReader();need(reader,'E7_RESPONSE_INVALID');const chunks=[];let n=0,k=0;
 try{for(;;){const r=await reader.read();checkTime();if(r.done)break;need(++k<=65536&&r.value instanceof Uint8Array,'E7_RESPONSE_INVALID');n+=r.value.byteLength;need(n<=Math.min(C.responseBytesPerRequest,remaining),'E7_RESPONSE_BUDGET');chunks.push(Buffer.from(r.value));}}
 catch(e){await reader.cancel().catch(()=>{});e.observedBodyBytes=n;e.bodyComplete=false;throw e}finally{reader.releaseLock()}
 return Buffer.concat(chunks,n);
}
const SAFE=new Set(['E7_MANUAL_APPROVAL_REQUIRED','E7_ARCHIVE_PREREQUISITE_REFUSED','E7_ENDPOINT_INVALID','E7_CLOCK_INVALID','E7_PACING_FAILED','E7_WALL_REFUSAL','E7_BUDGET_OR_ORDER','E7_BUDGET_EXHAUSTED','E7_TIMEOUT','E7_NETWORK_OR_REDIRECT','E7_HTTP_STATUS','E7_RATE_LIMITED','E7_PAYMENT_REQUIRED','E7_AUTH_REFUSED','E7_HTTP_FAILURE','E7_RESPONSE_INVALID','E7_RESPONSE_BUDGET','E7_INVALID_UTF8','E7_NON_JSON','E7_DUPLICATE_JSON_KEY','E7_JSON_DEPTH','E7_RPC_ENVELOPE','E7_RPC_REFUSAL','E7_INDEPENDENT_MISMATCH','E7_TRACE_ENVELOPE_MISMATCH','E7_STATE_HEX_INVALID','E7_SLOT0_ABI_LENGTH','E7_SLOT0_ABI_INVALID','E7_DECIMALS_ABI_INVALID','E7_CODE_LIMIT','E7_JOURNAL_FAILED','E7_CAPTURE_FAILED','E7_INCOMPLETE','E7_TRANSACTION_UNAVAILABLE','E7_TRANSACTION_RESULT_INVALID','E7_REQUIRED_FIELD_MISSING','E7_FIELD_INVALID','E7_UNSUPPORTED_TRANSACTION_TYPE','E7_INPUT_OVERSIZE','E7_CHAIN_MISMATCH','E7_ANCHOR_IDENTITY_MISMATCH']);
const safe=e=>SAFE.has(e?.code)?e.code:'E7_NETWORK_OR_REDIRECT';
async function run({env,proof,fetcher,clock,pause,onJournal,onCapture,fixtureOnly,rows,localAuth,localApproval}){
 if(localAuth!==LOCAL_AUTH)authorize(env);
 else need(localApproval?.mode==='local-owner-single-attempt'&&/^[a-f0-9]{40}$/.test(localApproval.sourceSha)&&/^[a-f0-9]{64}$/.test(localApproval.lockSha256)&&localApproval.planSha256===D.PLAN_SHA,'E7_MANUAL_APPROVAL_REQUIRED');
 verifyProof(proof);
 need(typeof fetcher==='function'&&typeof clock==='function'&&typeof pause==='function'&&typeof onJournal==='function'&&typeof onCapture==='function'&&typeof fixtureOnly==='boolean','E7_ARCHIVE_PREREQUISITE_REFUSED');
 need(rows===P.rows||fixtureOnly&&rows.length===10&&eq(rows.map(r=>r.transactionHash),P.rows.map(r=>r.transactionHash)),'E7_ARCHIVE_PREREQUISITE_REFUSED');
 const ledger=zero(),attempts=[],pairs=[],diagnostics=[],frames=[];let responseBytesObserved=0;
 let start=null,last=null,previous=null,blocked=null,prior=null,issued=0,chain='0'.repeat(64);
 const now=()=>{const t=clock();need(int(t)&&(previous===null||t>=previous),'E7_CLOCK_INVALID');if(start===null)start=t;previous=t;need(t-start<=C.wallMs,'E7_WALL_REFUSAL');return t-start};
 const journal=async r=>{try{await onJournal(r)}catch{need(false,'E7_JOURNAL_FAILED')}};
 const capture=async (f,b)=>{try{await onCapture(f,b)}catch{need(false,'E7_CAPTURE_FAILED')}};
 try{
  let urls;try{urls={primary:endpoint(env.BD07_PRIMARY_RPC_URL,'primary'),independent:endpoint(env.BD07_ALCHEMY_RPC_URL,'crosscheck')}}catch{need(false,'E7_ENDPOINT_INVALID')}
  for(const q of D.requests(rows)){
   let t=now(),deadline=last===null?t:last+(q.role==='primary'?C.primaryMinAfterResponseMs:C.independentMinAfterResponseMs);
   for(let n=0;t<deadline;n++){need(n<16&&deadline<=C.wallMs,'E7_PACING_FAILED');const before=t;await pause(deadline-t);t=now();need(t>before,'E7_PACING_FAILED')}
   need(C.wallMs-t>0,'E7_WALL_REFUSAL');debit(ledger,q);const row={id:q.request.id,rank:q.rank,kind:q.kind,role:q.role,issuedAtMs:t,outcome:'blocked'};attempts.push(row);
   await journal({phase:'issued',...row,estimatedLedgerAfterIssue:{...ledger}});
   let resultJournalStarted=false;
   try{
    const checkTime=()=>need(now()-t<=C.perRequestMs,'E7_TIMEOUT');let response;
    try{issued++;response=await fetcher(urls[q.role],{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(q.request),redirect:'error',signal:AbortSignal.timeout(Math.max(1,Math.min(C.wallMs-t,C.perRequestMs)))})}catch(e){need(false,['AbortError','TimeoutError'].includes(e?.name)?'E7_TIMEOUT':'E7_NETWORK_OR_REDIRECT')}
    checkTime();need(Number.isInteger(response?.status)&&response.status>=100&&response.status<=599,'E7_HTTP_STATUS');row.httpStatus=response.status;row.retryAfterPresent=response.headers?.has('retry-after')===true;
    const b=await boundedBody(response,C.aggregateResponseBytes-ledger.responseBytes,checkTime);last=now();row.completedAtMs=last;checkTime();ledger.responseBytes+=b.length;responseBytesObserved+=b.length;row.bodyBytes=b.length;row.bodySha256=sha(b);row.bodyComplete=true;row.rawCaptureCommitted=false;
    const frame={id:row.id,rank:q.rank,kind:q.kind,role:q.role,requestSha256:sha(Buffer.from(F.canonical(q.request))),bodySha256:sha(b),bodyBytes:b.length,httpStatus:response.status,previousDigest:chain};const next=F.digest(frame),sealed={...frame,frameDigest:next};
    // Raw data is sent ONLY to a private durable capture sink. It is never
    // an Actions log or public artifact. Manifests alone are sanitized.
    await capture(sealed,b);row.rawCaptureCommitted=true;chain=next;frames.push(sealed);
    if(response.status!==200)need(false,response.status===429?'E7_RATE_LIMITED':response.status===402?'E7_PAYMENT_REQUIRED':[401,403].includes(response.status)?'E7_AUTH_REFUSED':'E7_HTTP_FAILURE');
    const body=strictJson(b);need(obj(body)&&body.jsonrpc==='2.0'&&body.id===q.request.id&&Object.hasOwn(body,'result')!==Object.hasOwn(body,'error'),'E7_RPC_ENVELOPE');
    if(Object.hasOwn(body,'error'))need(false,'E7_RPC_REFUSAL');
    const n=D.normalize(q,body.result,rows[q.rank-1]);row.outcome='shape-verified';
    if(q.role==='primary'){need(prior===null,'E7_INCOMPLETE');prior=n}
    else{need(prior&&eq(prior.canonical,n.canonical),'E7_INDEPENDENT_MISMATCH');pairs.push({rank:q.rank,kind:q.kind,safe:n.safe,independentlyMatching:!fixtureOnly,matchingFixturePair:fixtureOnly});prior=null;
     if(q.kind==='originCode')diagnostics.push(D.diagnostic(rows[q.rank-1],pairs.filter(x=>x.rank===q.rank)))}
    resultJournalStarted=true;await journal({phase:'result',...row,frameDigest:chain,ledger:{...ledger}});
   }catch(e){row.failure=safe(e);if(int(e?.observedBodyBytes)&&e.bodyComplete===false){responseBytesObserved+=e.observedBodyBytes;row.observedBodyBytes=e.observedBodyBytes;row.bodyComplete=false;}if(row.completedAtMs===undefined){try{row.completedAtMs=now()}catch{}}
    if(!resultJournalStarted&&row.failure!=='E7_JOURNAL_FAILED'){resultJournalStarted=true;await journal({phase:'result',...row,frameDigest:frames.at(-1)?.id===row.id?chain:null,ledger:{...ledger}})}
    need(false,row.failure)}
  }
  need(ledger.logicalRequests===100&&issued===100&&ledger.primaryCalls===50&&ledger.independentCalls===50&&ledger.estimatedInfuraCredits===4000&&ledger.estimatedAlchemyBillingCu===1180&&pairs.length===50&&diagnostics.length===10&&frames.length===100&&prior===null,'E7_INCOMPLETE');
 }catch(e){blocked=safe(e)}
 return {schema:'weaver-bd07-e7-guarded-holdout/v1',planSha256:D.PLAN_SHA,sourceSha:localAuth===LOCAL_AUTH?localApproval.sourceSha:env.GITHUB_SHA,authorizationMode:localAuth===LOCAL_AUTH?'local-owner-single-attempt':'github-manual',...(localAuth===LOCAL_AUTH?{localApproval}:{}),fixtureOnly,status:blocked?'blocked':fixtureOnly?'mock-complete':'network-complete-await-review',failure:blocked,actualLiveCalls:fixtureOnly?0:issued,issuedHttpEnvelopes:issued,logicalAttemptsReserved:ledger.logicalRequests,responseBytesObserved,ledger,attempts,pairs,diagnostics,frames,frameChainDigest:chain,ownerFreeTierConfirmed:true,paidBudgetUsd:0,billingIndependentlyVerified:false,prerequisites:proof,reviewRequired:true,liveEvidenceAccepted:false,acceptedNewBuyerCount:0,economicBuyerAccepted:false,originalFullProofAccepted:false,originalStageAccepted:false,populationAcceptance:false,outcomeResolved:false,predictiveValidationAccepted:false};
}
function mockGuarded(options){return run({...options,rows:options.rows||P.rows,fixtureOnly:true})}
function privateFile(file,bytes){const fd=fs.openSync(file,'wx',0o600);try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}}
// Re-read exactly the private raw frames against the emitted request/body
// manifest. This is offline and bounded; no body text is returned.
function verifyPrivateCapture(dir,result){
 const st=fs.lstatSync(dir);need(st.isDirectory()&&!st.isSymbolicLink(),'E7_PRIVATE_CAPTURE_REFUSED');
 need(obj(result)&&Array.isArray(result.frames)&&result.frames.length<=100&&result.planSha256===D.PLAN_SHA,'E7_PRIVATE_CAPTURE_REFUSED');
 const expected=D.requests(),names=fs.readdirSync(dir).sort(),wanted=result.frames.map(f=>String(f.id).padStart(3,'0')+'.bin').sort();
 need(eq(names,wanted),'E7_PRIVATE_CAPTURE_REFUSED');let chain='0'.repeat(64),total=0;
 for(const [i,f] of result.frames.entries()){
  const q=expected[i],{frameDigest,...meta}=f;need(q&&f.id===i+1&&f.rank===q.rank&&f.role===q.role&&f.kind===q.kind&&f.previousDigest===chain&&f.requestSha256===sha(Buffer.from(F.canonical(q.request)))&&int(f.bodyBytes)&&f.bodyBytes<=C.responseBytesPerRequest&&/^[a-f0-9]{64}$/.test(f.bodySha256),'E7_PRIVATE_CAPTURE_REFUSED');
  const file=path.join(dir,String(f.id).padStart(3,'0')+'.bin'),s=fs.lstatSync(file);need(s.isFile()&&!s.isSymbolicLink()&&s.size===f.bodyBytes,'E7_PRIVATE_CAPTURE_REFUSED');
  const b=fs.readFileSync(file,{flag:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW});need(sha(b)===f.bodySha256,'E7_PRIVATE_CAPTURE_REFUSED');total+=b.length;need(total<=C.aggregateResponseBytes,'E7_PRIVATE_CAPTURE_REFUSED');
  chain=F.digest(meta);need(chain===frameDigest,'E7_PRIVATE_CAPTURE_REFUSED');
 }
 need(chain===result.frameChainDigest,'E7_PRIVATE_CAPTURE_REFUSED');
 if(result.status!=='blocked')need(result.frames.length===100&&total===result.ledger.responseBytes,'E7_PRIVATE_CAPTURE_REFUSED');
 return {framesVerified:result.frames.length,rawBytesVerified:total,finalFrameChainDigest:chain,privateCaptureVerified:true};
}
async function verifyZip(file){
 const st=fs.lstatSync(file);need(st.isFile()&&!st.isSymbolicLink()&&st.size===E4_ZIP_BYTES,'E7_ARCHIVE_PREREQUISITE_REFUSED');const h=crypto.createHash('sha256');for await(const b of fs.createReadStream(file,{flags:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW}))h.update(b);need(h.digest('hex')===E4_ZIP_SHA,'E7_ARCHIVE_PREREQUISITE_REFUSED');
}
// No CLI activation. Future reviewed workflow only may invoke this entrypoint.
// Source transport and private archive retention remain separate review gates.
async function actual(){
 const env=process.env;authorize(env);need(typeof env.RUNNER_TEMP==='string'&&path.isAbsolute(env.RUNNER_TEMP),'E7_ARCHIVE_PREREQUISITE_REFUSED');
 const source=path.join(env.RUNNER_TEMP,'e7-verified-source'),out=path.join(env.RUNNER_TEMP,'e7-private-results');
 // Refuse missing prerequisites before reading provider endpoints.
 await verifyZip(path.join(source,'e4.zip'));const proof=await D.verifyPrerequisites(path.join(source,'e4-extracted'),path.join(source,'e6-original.jsonl'));verifyProof(proof);
 return capturePrivate({env,proof,out});
}
async function capturePrivate({env,proof,out,localAuth,localApproval}){
 need(!fs.existsSync(out),'E7_OUTPUT_EXISTS');fs.mkdirSync(out,{mode:0o700});const raw=path.join(out,'raw-private');fs.mkdirSync(raw,{mode:0o700});
 const fd=fs.openSync(path.join(out,'attempt-journal.jsonl'),'wx',0o600);
 try{
  const result=await run({env,proof,rows:P.rows,fetcher:globalThis.fetch,clock:()=>Math.floor(performance.now()),pause:ms=>new Promise(resolve=>setTimeout(resolve,Math.ceil(ms)+1)),fixtureOnly:false,localAuth,localApproval,
   onJournal:r=>{const b=Buffer.from(F.canonical(r)+'\n');need(b.length<=32768,'E7_JOURNAL_FAILED');fs.writeFileSync(fd,b);fs.fsyncSync(fd)},
   onCapture:(f,b)=>{need(b.length===f.bodyBytes&&sha(b)===f.bodySha256,'E7_CAPTURE_FAILED');privateFile(path.join(raw,String(f.id).padStart(3,'0')+'.bin'),b)}});
  let seal;try{seal=verifyPrivateCapture(raw,result)}catch{seal={privateCaptureVerified:false};if(result.status!=='blocked'){result.status='blocked';result.failure='E7_PRIVATE_CAPTURE_REFUSED'}}
  const sealed={...result,privateCaptureSeal:seal};privateFile(path.join(out,'capability-result.json'),Buffer.from(F.canonical(sealed)));
  return sealed;
 }finally{fs.closeSync(fd)}
}
// Explicit local alternative. It is not a simulation of GitHub Actions.
// Before owner consent, no provider environment is read and no lock exists.
async function localPreflight(source,approvedSha){
 const L=require('./e7-local-policy-v1');L.verifyCheckout(approvedSha);const paths=L.sourcePaths(source);
 await verifyZip(paths.zip);const proof=await D.verifyPrerequisites(paths.extracted,paths.trace);verifyProof(proof);return proof;
}
async function localActual({source,approvedSha,consentSha}){
 const L=require('./e7-local-policy-v1');
 need(!process.env.NODE_OPTIONS,'E7_LOCAL_PRELOAD_REFUSED');
 const dir=L.stateDir();L.assertUnused(dir);L.readConsent(dir,approvedSha,consentSha);
 const proof=await localPreflight(source,approvedSha);
 // Check availability and allowlisted syntax after exact consent/preflight;
 // these are never copied to the lock, result, journal, arguments or logs.
 const env={BD07_PRIMARY_RPC_URL:process.env.BD07_PRIMARY_RPC_URL,BD07_ALCHEMY_RPC_URL:process.env.BD07_ALCHEMY_RPC_URL};
 try{endpoint(env.BD07_PRIMARY_RPC_URL,'primary');endpoint(env.BD07_ALCHEMY_RPC_URL,'crosscheck')}catch{need(false,'E7_ENDPOINT_INVALID')}
 L.verifyCheckout(approvedSha);const localApproval=L.acquireLock(dir,approvedSha,consentSha);
 return capturePrivate({env,proof,out:path.join(dir,'results'),localAuth:LOCAL_AUTH,localApproval});
}
if(require.main===module){console.error('E7_NO_CLI_ACTIVATION');process.exitCode=1}
module.exports={BRANCH,WORKFLOW,authorize,verifyProof,strictJson,mockGuarded,verifyPrivateCapture,actual,localPreflight,localActual};
