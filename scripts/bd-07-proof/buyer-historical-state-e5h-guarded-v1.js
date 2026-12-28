'use strict';
// Future E5h one-run candidate, not activated by push/PR or current offline
// source. No actual calls during tests; explicit injected mock only.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{performance}=require('node:perf_hooks');
const C=require('./buyer-historical-state-e5h-v1'),F=require('./capture-frame-store-v1'),{endpoint}=require('../bd-07-method-probe/probe-v1');
const ROOT=path.resolve(__dirname,'../../docs/bd-07-proof');
const BRANCH='refs/heads/docs/bd-00-reference-architecture';
const ZIP_SIZE=38479287,ZIP_SHA='a2888f4f8ed01fcc3fe9a41024b288c0657a79ee52ad390c4ce0585f35ef7580',OUTER_SHA='ed3790cdbcee45b1f273c466e4a0aef41bdc5ab70e5a89cf2201abbbb1de483d',SOURCE='9da0ff915ccfc8b57fb00abe57f783294f93e592';
const anchorRef=JSON.parse(fs.readFileSync(path.join(ROOT,'e5h-historical-state/exact-archive-anchor.json'),'utf8'));
const extractionRef=JSON.parse(fs.readFileSync(path.join(ROOT,'e5h-historical-state/exact-e4-zip-extraction.json'),'utf8'));
const envelopeRef=JSON.parse(fs.readFileSync(path.join(ROOT,'e5h-historical-state/exact-envelope-zip-verification.json'),'utf8'));
const ENVELOPE_SIZE=4669,ENVELOPE_SHA='f779a12cb6fa6a0ba24821492dcdf4f0f6d69d33a9f12bc628ead651fba41fc7';

const need=(ok,code)=>{if(!ok)throw Object.assign(Error(code),{code});};
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),eq=(a,b)=>F.digest(a)===F.digest(b),obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x),int=x=>Number.isSafeInteger(x)&&x>=0;
function authorize(e){need(e.GITHUB_ACTIONS==='true'&&e.GITHUB_EVENT_NAME==='workflow_dispatch'&&e.GITHUB_REPOSITORY==='ibis01/weaver'&&e.GITHUB_REF===BRANCH&&e.GITHUB_WORKFLOW_REF==='ibis01/weaver/.github/workflows/bd-07-e5h-historical-state-v1.yml@'+BRANCH&&e.GITHUB_WORKFLOW_SHA===e.GITHUB_SHA&&e.GITHUB_RUN_ATTEMPT==='1'&&/^[a-f0-9]{40}$/.test(e.GITHUB_SHA||'')&&e.BD07_E5H_APPROVED_SHA===e.GITHUB_SHA&&e.BD07_E5H_FREE_TIER_CONFIRMED==='true'&&e.BD07_E5H_VERSION==='v1','E5H_MANUAL_APPROVAL_REQUIRED');}
function verifyPrerequisites(proof){
 const {e4Retrieval:r,e4Extraction:x,e5gRetrieval:g,e5gVerification:v,anchors:a}=proof||{};
 const common={artifactId:18006627103,runId:52180011204,sourceSha:SOURCE,zipBytes:ZIP_SIZE,zipSha256:ZIP_SHA};
 const envelope={artifactId:18029470596,runId:52243382869,sourceSha:'1c608e794fd71c8bc3e2ee050bce73b508fe99bd',zipBytes:ENVELOPE_SIZE,zipSha256:ENVELOPE_SHA};
 need(obj(r)&&obj(x)&&obj(g)&&obj(v)&&obj(a)&&eq(r,{schema:'weaver-bd07-e5h-github-archive-retrieval/v1',sourceKind:'e4',...common,originalRunAndArtifactVerified:true})&&
  eq(x,extractionRef)&&x.outerManifestSha256===OUTER_SHA&&x.outerHashesVerified===1767&&x.zipValidated===true&&
  eq(g,{schema:'weaver-bd07-e5h-github-archive-retrieval/v1',sourceKind:'e5g',...envelope,originalRunAndArtifactVerified:true})&&
  eq(v,envelopeRef)&&v.acceptedEnvelopeReceiptSha256===C.P.acceptedE5gReceiptSha256&&v.allSevenMemberHashesVerified&&v.sixInnerManifestHashesVerified&&v.zipSha256===C.P.acceptedE5gArtifactSha256&&
  eq(a,anchorRef)&&a.planSha256===C.PLAN_SHA&&a.allImmutableFramesVerified===1756&&a.parentBlockHash===C.P.candidate.parentBlockHash&&a.lastParentSwapLogDigest===C.P.candidate.evidence.parentLastPoolSwap.normalizedLogDigest&&a.earlierPoolEmitterLogsInSelectedBlock===0,'E5H_ARCHIVE_PREREQUISITE_REFUSED');
 return {e4ArtifactId:common.artifactId,e4RunId:common.runId,e4ZipSha256:ZIP_SHA,e4OuterManifestSha256:OUTER_SHA,e5gArtifactId:envelope.artifactId,e5gRunId:envelope.runId,e5gZipSha256:ENVELOPE_SHA,acceptedEnvelopeReceiptSha256:C.P.acceptedE5gReceiptSha256,acceptedEnvelopeDigest:v.exactEnvelopeDigest,allImmutableFramesVerified:a.allImmutableFramesVerified,parentBlockHash:a.parentBlockHash,lastParentSwapLogDigest:a.lastParentSwapLogDigest,originalRunsAndArtifactsVerified:true};
}
function safeHeaders(response){return response.headers?.has('retry-after')===true;}
async function boundedBody(response){
 const reader=response.body?.getReader();need(reader,'E5H_RESPONSE_INVALID');let chunks=[],n=0;
 try{for(;;){const x=await reader.read();if(x.done)break;n+=x.value.byteLength;need(n<=C.P.caps.responseBytes,'E5H_RESPONSE_OVERSIZE');chunks.push(Buffer.from(x.value));}}
 catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
 try{return JSON.parse(Buffer.concat(chunks,n).toString('utf8'));}catch{throw Object.assign(Error('E5H_NON_JSON_RESPONSE'),{code:'E5H_NON_JSON_RESPONSE'});}
}
const SAFE_ERRORS=new Set(['E5H_BUDGET_OR_ORDER_REFUSED','E5H_BUDGET_EXHAUSTED','E5H_ARCHIVE_PREREQUISITE_REFUSED','E5H_ENDPOINT_INVALID','E5H_CLOCK_INVALID','E5H_PACING_FAILED','E5H_WALL_REFUSAL','E5H_REQUEST_TIMEOUT_OR_WALL','E5H_NETWORK_OR_REDIRECT_FAILURE','E5H_HTTP_FAILURE','E5H_RATE_LIMITED','E5H_PAYMENT_REQUIRED','E5H_AUTH_REFUSED','E5H_INVALID_HTTP_STATUS','E5H_RESPONSE_INVALID','E5H_RESPONSE_OVERSIZE','E5H_NON_JSON_RESPONSE','E5H_RPC_ENVELOPE_INVALID','E5H_RPC_ERROR_INVALID','E5H_UNSUPPORTED_METHOD_OR_HASH_PARAMETER','E5H_STATE_UNAVAILABLE','E5H_INVALID_STATE_RESULT','E5H_SLOT0_ABI_LENGTH','E5H_SLOT0_ABI_INVALID','E5H_SLOT0_ARCHIVED_EVENT_MISMATCH','E5H_DECIMALS_ABI_INVALID','E5H_ACCOUNT_CODE_LIMIT','E5H_PROVIDER_STATE_MISMATCH','E5H_INCOMPLETE_CAPABILITY','E5H_JOURNAL_WRITE_FAILED']);
async function runGuarded({env,proof,fetcher,clock,pause,onJournal=()=>{},fixtureOnly}){
 authorize(env);need(typeof fetcher==='function'&&typeof clock==='function'&&typeof pause==='function'&&typeof fixtureOnly==='boolean','E5H_TRANSPORT_REQUIRED');
 const source=verifyPrerequisites(proof);let ledger=C.zeroBudget(),attempts=[],pairs=[],first=null,last=null,blocked=null,start=null,previous=null,issued=0;
 const now=()=>{const t=clock();need(int(t)&&(previous===null||t>=previous),'E5H_CLOCK_INVALID');if(start===null)start=t;previous=t;need(t-start<=C.P.caps.wallMs,'E5H_WALL_REFUSAL');return t-start;};
 const journal=async record=>{try{await onJournal(record);}catch{throw Object.assign(Error('E5H_JOURNAL_WRITE_FAILED'),{code:'E5H_JOURNAL_WRITE_FAILED'});}};
 try{
  let urls;try{urls={primary:endpoint(env.BD07_PRIMARY_RPC_URL,'primary'),independent:endpoint(env.BD07_ALCHEMY_RPC_URL,'crosscheck')};}catch{throw Object.assign(Error('E5H_ENDPOINT_INVALID'),{code:'E5H_ENDPOINT_INVALID'});}
  for(const q of C.requests()){
   let t=now(),required=last===null?t:last+C.P.roles[q.role].minimumSpacingAfterResponseMs;
   for(let i=0;t<required;i++){need(i<16,'E5H_PACING_FAILED');need(required<=C.P.caps.wallMs,'E5H_WALL_REFUSAL');const before=t;await pause(required-t);t=now();need(t>before,'E5H_PACING_FAILED');}
   ledger=C.debit(ledger,q);const row={id:q.request.id,role:q.role,kind:q.kind,issuedAtMs:t,httpStatus:null,result:'blocked'};attempts.push(row);
   await journal({phase:'issued',id:row.id,role:row.role,kind:row.kind,issuedAtMs:t,estimatedLedgerAfterIssue:ledger});
   try{
    const remaining=C.P.caps.wallMs-now();need(remaining>0,'E5H_WALL_REFUSAL');let response;
    try{issued++;response=await fetcher(urls[q.role],{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(q.request),redirect:'error',signal:AbortSignal.timeout(Math.max(1,Math.min(remaining,C.P.caps.perRequestMs)))});}
    catch(e){throw Object.assign(Error('E5H_NETWORK_OR_REDIRECT_FAILURE'),{code:['TimeoutError','AbortError'].includes(e?.name)?'E5H_REQUEST_TIMEOUT_OR_WALL':'E5H_NETWORK_OR_REDIRECT_FAILURE'});}
    need(Number.isInteger(response?.status)&&response.status>=100&&response.status<=599,'E5H_INVALID_HTTP_STATUS');row.httpStatus=response.status;
    if(response.status!==200){row.retryAfterPresent=safeHeaders(response);throw Object.assign(Error('E5H_HTTP_FAILURE'),{code:response.status===429?'E5H_RATE_LIMITED':response.status===402?'E5H_PAYMENT_REQUIRED':[401,403].includes(response.status)?'E5H_AUTH_REFUSED':'E5H_HTTP_FAILURE'});}
    const b=await boundedBody(response);last=now();row.completedAtMs=last;need(last-t<=C.P.caps.perRequestMs,'E5H_REQUEST_TIMEOUT_OR_WALL');
    need(obj(b)&&b.jsonrpc==='2.0'&&b.id===q.request.id&&Object.hasOwn(b,'result')!==Object.hasOwn(b,'error'),'E5H_RPC_ENVELOPE_INVALID');
    if(Object.hasOwn(b,'error')){need(obj(b.error)&&Number.isSafeInteger(b.error.code),'E5H_RPC_ERROR_INVALID');throw Object.assign(Error('E5H_STATE_UNAVAILABLE'),{code:[-32601,-32602].includes(b.error.code)?'E5H_UNSUPPORTED_METHOD_OR_HASH_PARAMETER':'E5H_STATE_UNAVAILABLE'});}
    const n=C.normalize(q.kind,b.result);row.sanitizedState=n.safe;row.result='state-shape-verified';
    if(q.role==='primary')first=n;
    else{need(first,'E5H_INCOMPLETE_CAPABILITY');if(first.canonical!==n.canonical){row.result='provider-mismatch';throw Object.assign(Error('E5H_PROVIDER_STATE_MISMATCH'),{code:'E5H_PROVIDER_STATE_MISMATCH'});}
     pairs.push({kind:q.kind,state:n.safe,independentlyMatchingState:true});first=null;}
    await journal({phase:'result',...row});
   }catch(e){if(row.completedAtMs===undefined){try{row.completedAtMs=now();}catch{}}
    const code=SAFE_ERRORS.has(e?.code)?e.code:'E5H_NETWORK_OR_REDIRECT_FAILURE';row.failure=code;
    if(code!=='E5H_JOURNAL_WRITE_FAILED')await journal({phase:'result',...row});throw Object.assign(Error(code),{code});}
  }
  need(ledger.logicalRequests===6&&issued===6&&pairs.length===3&&first===null,'E5H_INCOMPLETE_CAPABILITY');
 }catch(e){blocked=SAFE_ERRORS.has(e?.code)?e.code:'E5H_NETWORK_OR_REDIRECT_FAILURE';}
 return {schema:'weaver-bd07-e5h-guarded-historical-state/v1',sourceSha:env.GITHUB_SHA,planSha256:C.PLAN_SHA,archivePrerequisite:source,
  evidenceMode:fixtureOnly?'mock-guarded-network':'guarded-network',fixtureOnly,status:blocked?'blocked':fixtureOnly?'mock-state-complete':'network-state-complete-await-review',
  threeStatePairsMatched:!blocked,actualLiveCalls:fixtureOnly?0:issued,issuedHttpEnvelopes:issued,logicalAttemptsReserved:ledger.logicalRequests,ledger,attempts,pairs,
  ownerFreeTierConfirmed:true,billingIndependentlyVerified:false,paidBudgetUsd:0,reviewRequired:true,liveStateAccepted:false,economicBuyerAccepted:false,
  economicBuyerClass:'UNRESOLVED',economicBuyerAddress:null,outcomeResolved:false,originalFullProofAccepted:false,originalStageAccepted:false,independentLiveMultiReplayVerified:false,
  ...(blocked?{failure:blocked}:{diagnostic:C.quoteDiagnostic(pairs[0].state.sqrtPriceX96,pairs[1].state.decimals)})};
}
function mockGuarded(options){return runGuarded({...options,fixtureOnly:true});}
function readSmall(file){const st=fs.lstatSync(file);need(st.isFile()&&!st.isSymbolicLink()&&st.size<=65536,'E5H_ARCHIVE_PREREQUISITE_REFUSED');return JSON.parse(fs.readFileSync(file,'utf8'));}
async function actual(){
 const env=process.env;authorize(env);need(typeof env.RUNNER_TEMP==='string'&&path.isAbsolute(env.RUNNER_TEMP),'E5H_ARCHIVE_PREREQUISITE_REFUSED');
 const base=path.join(env.RUNNER_TEMP,'e5h-verified-source');
 for(const [name,size,digest] of [['e4.zip',ZIP_SIZE,ZIP_SHA],['e5g.zip',ENVELOPE_SIZE,ENVELOPE_SHA]]){
  const zip=path.join(base,name),st=fs.lstatSync(zip);need(st.isFile()&&!st.isSymbolicLink()&&st.size===size,'E5H_ARCHIVE_PREREQUISITE_REFUSED');
  const h=crypto.createHash('sha256');for await(const chunk of fs.createReadStream(zip,{flags:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW}))h.update(chunk);need(h.digest('hex')===digest,'E5H_ARCHIVE_PREREQUISITE_REFUSED');
 }
 const proof={e4Retrieval:readSmall(path.join(base,'e4-retrieval.json')),e4Extraction:readSmall(path.join(base,'e4-extraction.json')),e5gRetrieval:readSmall(path.join(base,'e5g-retrieval.json')),e5gVerification:readSmall(path.join(base,'e5g-verification.json')),anchors:readSmall(path.join(base,'anchors.json'))};
 verifyPrerequisites(proof);
 const out=path.join(ROOT,'e5h-historical-state-results');need(!fs.existsSync(out),'E5H_OUTPUT_EXISTS');fs.mkdirSync(out,{mode:0o700});
 const fd=fs.openSync(path.join(out,'attempt-journal.jsonl'),'wx',0o600);
 try{
  const r=await runGuarded({env,proof,fetcher:globalThis.fetch,clock:()=>Math.floor(performance.now()),pause:ms=>new Promise(r=>setTimeout(r,Math.ceil(ms)+1)),fixtureOnly:false,
   onJournal:row=>{const bytes=Buffer.from(F.canonical(row)+'\n');need(bytes.length<=32768,'E5H_JOURNAL_WRITE_FAILED');fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}});
  const resultFile=path.join(out,'capability-result.json'),rf=fs.openSync(resultFile+'.tmp','wx',0o600);try{fs.writeFileSync(rf,F.canonical(r));fs.fsyncSync(rf);}finally{fs.closeSync(rf);}fs.renameSync(resultFile+'.tmp',resultFile);
  console.log(r.status,r.actualLiveCalls,r.failure||'');if(!r.threeStatePairsMatched)process.exitCode=1;
 }finally{fs.closeSync(fd);}
}
if(require.main===module){
 if(process.argv.length!==3||process.argv[2]!=='capture'){console.error('E5H_GUARDED_USAGE_REFUSED');process.exitCode=1;}
 else actual().catch(e=>{console.error(e.code==='E5H_MANUAL_APPROVAL_REQUIRED'?e.code:'E5H_ARCHIVE_OR_GUARDED_PREREQUISITE_FAILED');process.exitCode=1;});
}
module.exports={BRANCH,authorize,verifyPrerequisites,mockGuarded};
