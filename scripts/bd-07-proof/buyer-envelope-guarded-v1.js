'use strict';
// Future E5b one-run candidate, not activated by push/PR or current offline
// source. No actual calls during tests; explicit injected mock only.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{performance}=require('node:perf_hooks');
const C=require('./buyer-envelope-capability-v1'),F=require('./capture-frame-store-v1'),{endpoint}=require('../bd-07-method-probe/probe-v1');
const ROOT=path.resolve(__dirname,'../../docs/bd-07-proof');
const BRANCH='refs/heads/docs/bd-00-reference-architecture';
const ZIP_SIZE=38479287,ZIP_SHA='a2888f4f8ed01fcc3fe9a41024b288c0657a79ee52ad390c4ce0585f35ef7580',OUTER_SHA='ed3790cdbcee45b1f273c466e4a0aef41bdc5ab70e5a89cf2201abbbb1de483d',SOURCE='9da0ff915ccfc8b57fb00abe57f783294f93e592';
const anchorRef=JSON.parse(fs.readFileSync(path.join(ROOT,'e5b-envelope-capability/exact-archive-anchor-reverification.json'),'utf8'));
const need=(ok,code)=>{if(!ok)throw Object.assign(Error(code),{code});};
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),eq=(a,b)=>F.digest(a)===F.digest(b),obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x),int=x=>Number.isSafeInteger(x)&&x>=0;
function authorize(e){need(e.GITHUB_ACTIONS==='true'&&e.GITHUB_EVENT_NAME==='workflow_dispatch'&&e.GITHUB_REPOSITORY==='ibis01/weaver'&&e.GITHUB_REF===BRANCH&&e.GITHUB_RUN_ATTEMPT==='1'&&/^[a-f0-9]{40}$/.test(e.GITHUB_SHA||'')&&e.BD07_E5B_APPROVED_SHA===e.GITHUB_SHA&&e.BD07_E5B_FREE_TIER_CONFIRMED==='true'&&e.BD07_E5B_VERSION==='v1','E5B_MANUAL_APPROVAL_REQUIRED');}
function verifyPrerequisites(proof){
 const {retrieval:r,extraction:x,anchors:a}=proof||{};
 const common={artifactId:18006627103,runId:52180011204,sourceSha:SOURCE,zipBytes:ZIP_SIZE,zipSha256:ZIP_SHA};
 need(obj(r)&&obj(x)&&obj(a)&&eq(r,{schema:'weaver-bd07-e5b-github-archive-retrieval/v1',...common,originalRunAndArtifactVerified:true})&&
  eq(x,{schema:'weaver-bd07-e5b-archive-extraction/v1',...common,outerManifestSha256:OUTER_SHA,zipEntryCount:1768,outerHashesVerified:1767,expandedBytes:38200075,zipValidated:true})&&
  eq(a,anchorRef)&&a.planSha256===C.PLAN_SHA&&a.allImmutableFramesVerified===1756&&a.anchorDigest==='a4bd4d66600f8158d38ecf272ec29c294e740ae0d3a5d6f1351eb85c0f7a7a82','E5B_ARCHIVE_PREREQUISITE_REFUSED');
 return {artifactId:common.artifactId,sourceRunId:common.runId,sourceCaptureSha:SOURCE,zipSha256:ZIP_SHA,zipBytes:ZIP_SIZE,outerManifestSha256:OUTER_SHA,anchorDigest:a.anchorDigest,
  allImmutableFramesVerified:a.allImmutableFramesVerified,originalRunAndArtifactVerified:true};
}
function safeHeaders(response){return response.headers?.has('retry-after')===true;}
async function boundedBody(response){
 const reader=response.body?.getReader();need(reader,'E5B_RESPONSE_INVALID');let chunks=[],n=0;
 try{for(;;){const x=await reader.read();if(x.done)break;n+=x.value.byteLength;need(n<=C.P.caps.responseBytes,'E5B_RESPONSE_OVERSIZE');chunks.push(Buffer.from(x.value));}}
 catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
 try{return JSON.parse(Buffer.concat(chunks,n).toString('utf8'));}catch{throw Object.assign(Error('E5B_NON_JSON_RESPONSE'),{code:'E5B_NON_JSON_RESPONSE'});}
}
const SAFE_ERRORS=new Set(['E5B_BUDGET_INVALID','E5B_BUDGET_EXHAUSTED','E5B_ARCHIVE_PREREQUISITE_REFUSED','E5B_ENDPOINT_INVALID','E5B_CLOCK_INVALID','E5B_PACING_FAILED','E5B_WALL_REFUSAL','E5B_REQUEST_TIMEOUT_OR_WALL','E5B_NETWORK_OR_REDIRECT_FAILURE','E5B_HTTP_FAILURE','E5B_RATE_LIMITED','E5B_PAYMENT_REQUIRED','E5B_AUTH_REFUSED','E5B_INVALID_HTTP_STATUS','E5B_RESPONSE_INVALID','E5B_RESPONSE_OVERSIZE','E5B_NON_JSON_RESPONSE','E5B_RPC_ENVELOPE_INVALID','E5B_RPC_ERROR_INVALID','E5B_METHOD_UNSUPPORTED_OR_INVALID_PARAMS','E5B_RPC_PROVIDER_FAILURE','E5B_TRANSACTION_UNAVAILABLE','E5B_TRANSACTION_RESULT_INVALID','E5B_REQUIRED_FIELD_MISSING','E5B_FIELD_INVALID','E5B_UNSUPPORTED_TRANSACTION_TYPE','E5B_INPUT_OVERSIZE','E5B_CHAIN_MISMATCH','E5B_ANCHOR_IDENTITY_MISMATCH','E5B_INDEPENDENT_ENVELOPE_MISMATCH','E5B_INCOMPLETE_CAPABILITY','E5B_JOURNAL_WRITE_FAILED']);
const FIELD_SET=new Set([...C.FIELDS,'chainId','chainID']);
async function runGuarded({env,proof,fetcher,clock,pause,onJournal=()=>{},fixtureOnly}){
 authorize(env);need(typeof fetcher==='function'&&typeof clock==='function'&&typeof pause==='function'&&typeof fixtureOnly==='boolean','E5B_TRANSPORT_REQUIRED');
 const source=verifyPrerequisites(proof);let ledger=C.zeroBudget(),attempts=[],pairs=[],first=null,last=null,blocked=null,field=null,mismatches=[],start=null,previous=null,issued=0;
 const now=()=>{const t=clock();need(int(t)&&(previous===null||t>=previous),'E5B_CLOCK_INVALID');if(start===null)start=t;previous=t;need(t-start<=C.P.caps.wallMs,'E5B_WALL_REFUSAL');return t-start;};
 const journal=async record=>{try{await onJournal(record);}catch{throw Object.assign(Error('E5B_JOURNAL_WRITE_FAILED'),{code:'E5B_JOURNAL_WRITE_FAILED'});}};
 try{
  let urls;try{urls={primary:endpoint(env.BD07_PRIMARY_RPC_URL,'primary'),independent:endpoint(env.BD07_ALCHEMY_RPC_URL,'crosscheck')};}catch{throw Object.assign(Error('E5B_ENDPOINT_INVALID'),{code:'E5B_ENDPOINT_INVALID'});}
  for(const q of C.requests()){
   let t=now(),required=last===null?t:last+C.P.roles[q.role].minimumSpacingAfterResponseMs;
   for(let i=0;t<required;i++){need(i<16,'E5B_PACING_FAILED');need(required<=C.P.caps.wallMs,'E5B_WALL_REFUSAL');const before=t;await pause(required-t);t=now();need(t>before,'E5B_PACING_FAILED');}
   ledger=C.debit(ledger,q.role);const row={id:q.request.id,role:q.role,protocolVersion:q.protocolVersion,issuedAtMs:t,httpStatus:null,result:'blocked'};attempts.push(row);
   await journal({phase:'issued',id:row.id,role:row.role,protocolVersion:row.protocolVersion,issuedAtMs:t,estimatedLedgerAfterIssue:ledger});
   try{
    const remaining=C.P.caps.wallMs-now();need(remaining>0,'E5B_WALL_REFUSAL');let response;
    try{issued++;response=await fetcher(urls[q.role],{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(q.request),redirect:'error',signal:AbortSignal.timeout(Math.max(1,Math.min(remaining,C.P.caps.perRequestMs)))});}
    catch(e){throw Object.assign(Error('E5B_NETWORK_OR_REDIRECT_FAILURE'),{code:['TimeoutError','AbortError'].includes(e?.name)?'E5B_REQUEST_TIMEOUT_OR_WALL':'E5B_NETWORK_OR_REDIRECT_FAILURE'});}
    need(Number.isInteger(response?.status)&&response.status>=100&&response.status<=599,'E5B_INVALID_HTTP_STATUS');row.httpStatus=response.status;
    if(response.status!==200){row.retryAfterPresent=safeHeaders(response);throw Object.assign(Error('E5B_HTTP_FAILURE'),{code:response.status===429?'E5B_RATE_LIMITED':response.status===402?'E5B_PAYMENT_REQUIRED':[401,403].includes(response.status)?'E5B_AUTH_REFUSED':'E5B_HTTP_FAILURE'});}
    const b=await boundedBody(response);last=now();row.completedAtMs=last;need(last-t<=C.P.caps.perRequestMs,'E5B_REQUEST_TIMEOUT_OR_WALL');
    need(obj(b)&&b.jsonrpc==='2.0'&&b.id===q.request.id&&Object.hasOwn(b,'result')!==Object.hasOwn(b,'error'),'E5B_RPC_ENVELOPE_INVALID');
    if(Object.hasOwn(b,'error')){need(obj(b.error)&&Number.isSafeInteger(b.error.code),'E5B_RPC_ERROR_INVALID');throw Object.assign(Error('E5B_RPC_PROVIDER_FAILURE'),{code:[-32601,-32602].includes(b.error.code)?'E5B_METHOD_UNSUPPORTED_OR_INVALID_PARAMS':'E5B_RPC_PROVIDER_FAILURE'});}
    const a=C.P.anchors.find(a=>a.protocolVersion===q.protocolVersion),n=C.normalizeResult(b.result,a);
    row.sanitizedEnvelope=n.safe;row.result='anchor-identity-verified';
    if(q.role==='primary')first=n;
    else{need(first,'E5B_INCOMPLETE_CAPABILITY');mismatches=C.FIELDS.filter(k=>first.core[k]!==n.core[k]);if(mismatches.length){row.result='provider-mismatch';throw Object.assign(Error('E5B_INDEPENDENT_ENVELOPE_MISMATCH'),{code:'E5B_INDEPENDENT_ENVELOPE_MISMATCH'});}
     pairs.push({protocolVersion:q.protocolVersion,transactionHash:a.transactionHash,envelopeDigest:n.safe.envelopeDigest,matchingNormalizedFields:[...C.FIELDS],economicBuyerClass:'UNRESOLVED',economicBuyerAddress:null});first=null;}
    await journal({phase:'result',...row});
   }catch(e){if(row.completedAtMs===undefined){try{row.completedAtMs=now();}catch{}}
    const code=SAFE_ERRORS.has(e?.code)?e.code:'E5B_NETWORK_OR_REDIRECT_FAILURE';row.failure=code;if(FIELD_SET.has(e?.field))row.failureField=e.field;
    if(mismatches.length)row.mismatchFields=[...mismatches];if(code!=='E5B_JOURNAL_WRITE_FAILED')await journal({phase:'result',...row});throw Object.assign(Error(code),{code,field:e?.field});}
  }
  need(ledger.logicalRequests===4&&issued===4&&pairs.length===2&&first===null,'E5B_INCOMPLETE_CAPABILITY');
 }catch(e){blocked=SAFE_ERRORS.has(e?.code)?e.code:'E5B_NETWORK_OR_REDIRECT_FAILURE';if(FIELD_SET.has(e?.field))field=e.field;}
 return {schema:'weaver-bd07-e5b-guarded-envelope-capability/v1',sourceSha:env.GITHUB_SHA,planSha256:C.PLAN_SHA,archivePrerequisite:source,
  evidenceMode:fixtureOnly?'mock-guarded-network':'guarded-network',fixtureOnly,status:blocked?'blocked':fixtureOnly?'mock-capability-complete':'network-capability-complete-await-review',
  twoEnvelopePairsMatched:!blocked,actualLiveCalls:fixtureOnly?0:issued,issuedHttpEnvelopes:issued,logicalAttemptsReserved:ledger.logicalRequests,ledger,attempts,pairs,
  ownerFreeTierConfirmed:true,billingIndependentlyVerified:false,paidBudgetUsd:0,reviewRequired:true,liveCapabilityAccepted:false,economicBuyerAccepted:false,
  economicBuyerClass:'UNRESOLVED',economicBuyerAddress:null,outcomeResolved:false,originalFullProofAccepted:false,originalStageAccepted:false,independentLiveMultiReplayVerified:false,
  ...(blocked?{failure:blocked,...(field?{failureField:field}:{}),...(mismatches.length?{mismatchFields:mismatches}:{})}:{})};
}
function mockGuarded(options){return runGuarded({...options,fixtureOnly:true});}
function readSmall(file){const st=fs.lstatSync(file);need(st.isFile()&&!st.isSymbolicLink()&&st.size<=65536,'E5B_ARCHIVE_PREREQUISITE_REFUSED');return JSON.parse(fs.readFileSync(file,'utf8'));}
async function actual(){
 const env=process.env;authorize(env);need(typeof env.RUNNER_TEMP==='string'&&path.isAbsolute(env.RUNNER_TEMP),'E5B_ARCHIVE_PREREQUISITE_REFUSED');
 const base=path.join(env.RUNNER_TEMP,'e5b-verified-source'),zip=path.join(base,'e4.zip'),st=fs.lstatSync(zip);need(st.isFile()&&!st.isSymbolicLink()&&st.size===ZIP_SIZE,'E5B_ARCHIVE_PREREQUISITE_REFUSED');
 const h=crypto.createHash('sha256');for await(const chunk of fs.createReadStream(zip,{flags:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW}))h.update(chunk);need(h.digest('hex')===ZIP_SHA,'E5B_ARCHIVE_PREREQUISITE_REFUSED');
 const proof={retrieval:readSmall(path.join(base,'github-retrieval.json')),extraction:readSmall(path.join(base,'extraction.json')),anchors:readSmall(path.join(base,'anchors.json'))};
 verifyPrerequisites(proof);
 const out=path.join(ROOT,'e5b-envelope-results');need(!fs.existsSync(out),'E5B_OUTPUT_EXISTS');fs.mkdirSync(out,{mode:0o700});
 const fd=fs.openSync(path.join(out,'attempt-journal.jsonl'),'wx',0o600);
 try{
  const r=await runGuarded({env,proof,fetcher:globalThis.fetch,clock:()=>Math.floor(performance.now()),pause:ms=>new Promise(r=>setTimeout(r,Math.ceil(ms)+1)),fixtureOnly:false,
   onJournal:row=>{const bytes=Buffer.from(F.canonical(row)+'\n');need(bytes.length<=32768,'E5B_JOURNAL_WRITE_FAILED');fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}});
  const resultFile=path.join(out,'capability-result.json'),rf=fs.openSync(resultFile+'.tmp','wx',0o600);try{fs.writeFileSync(rf,F.canonical(r));fs.fsyncSync(rf);}finally{fs.closeSync(rf);}fs.renameSync(resultFile+'.tmp',resultFile);
  console.log(r.status,r.actualLiveCalls,r.failure||'');if(!r.twoEnvelopePairsMatched)process.exitCode=1;
 }finally{fs.closeSync(fd);}
}
if(require.main===module){
 if(process.argv.length!==3||process.argv[2]!=='capture'){console.error('E5B_GUARDED_USAGE_REFUSED');process.exitCode=1;}
 else actual().catch(e=>{console.error(e.code==='E5B_MANUAL_APPROVAL_REQUIRED'?e.code:'E5B_ARCHIVE_OR_GUARDED_PREREQUISITE_FAILED');process.exitCode=1;});
}
module.exports={BRANCH,authorize,verifyPrerequisites,mockGuarded};
