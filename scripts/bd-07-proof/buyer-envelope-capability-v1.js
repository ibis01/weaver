'use strict';
// E5b plan/fixtures only. No fetch, provider credentials, network driver,
// live entrypoint, classification, or trading behavior.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const E=require('./capture-replay-v1'),F=require('./capture-frame-store-v1'),R=require('./capture-framed-live-v1');
const BASE=path.resolve(__dirname,'../../docs/bd-07-proof');
const PLAN_SHA='901cdb6499a66e4b321d586375adcec81bc5a0f84a8ef0936c106a99503ed059';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),eq=(x,y)=>F.digest(x)===F.digest(y);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x),int=x=>Number.isSafeInteger(x)&&x>=0;
const fail=(code,field)=>{throw Object.assign(new Error(code),{code,field});},need=(ok,code,field)=>{if(!ok)fail(code,field);};
function deepFreeze(x){if(obj(x)||Array.isArray(x)){Object.values(x).forEach(deepFreeze);Object.freeze(x);}return x;}
const bytes=fs.readFileSync(path.join(BASE,'e5b-envelope-capability-plan-v1.json'));
need(sha(bytes)===PLAN_SHA,'E5B_PLAN_MISMATCH');const P=deepFreeze(JSON.parse(bytes));
const FIELDS=Object.freeze(['hash','blockHash','blockNumber','transactionIndex','from','to','type','input','nonce','value']);
const DIAGNOSTIC_FIELDS=new Set([...FIELDS,'chainId','chainID']);
const acceptedBytes=fs.readFileSync(path.join(BASE,'e4-scoped-evidence/run-52180011204/owner-accepted-receipt.json'));
const owner=JSON.parse(acceptedBytes),e5a=JSON.parse(fs.readFileSync(path.join(BASE,'e5a-buyer-observations/actual-archive-observation-audit.json')));
need(sha(acceptedBytes)===P.acceptedE4ReceiptSha256&&owner.scopedE4Acceptance===true&&owner.economicBuyerAttributionAccepted===false&&
 owner.captureManifestDigest===P.sourceCaptureManifestDigest&&owner.frameStoreManifestDigest===P.sourceFrameStoreManifestDigest&&owner.frameChainDigest===P.sourceFrameChainDigest&&
 owner.canonicalDigests.canonicalEventDigest===P.sourceCanonicalEventDigest&&e5a.outputSha256===P.sourceE5aOutputSha256&&P.chainId===1&&P.method==='eth_getTransactionByHash'&&
 P.anchors.length===2&&P.anchors.map(a=>a.protocolVersion).join()==='v2,v3'&&P.anchors[0].transactionHash!==P.anchors[1].transactionHash&&
 P.caps.logicalRequests===4&&P.caps.httpEnvelopes===4&&P.caps.estimatedInfuraCredits===160&&P.caps.estimatedAlchemyBillingCu===40&&P.caps.estimatedAlchemyThroughputCu===40&&P.caps.paidBudgetUsd===0&&
 !P.retry&&!P.fallback&&!P.batch&&!P.liveWorkflowRegistered&&!P.liveCapabilityAccepted&&!P.economicBuyerAccepted&&!P.originalFullProofAccepted&&!P.originalStageAccepted&&!P.independentLiveMultiReplayVerified,'E5B_LINEAGE_MISMATCH');
const ref=d=>({seq:d.seq,rawSha256:d.rawSha256,compressedSha256:d.compressedSha256});
const cmp=(a,b)=>a.blockNumber-b.blockNumber||a.transactionIndex-b.transactionIndex||a.logIndex-b.logIndex||a.transactionHash.localeCompare(b.transactionHash);
async function verifyArchiveAnchors(root){
 const {p,reader}=R.openCapture(root),m=reader.manifest;
 need(p.manifestDigest===P.sourceCaptureManifestDigest&&m.manifestDigest===P.sourceFrameStoreManifestDigest&&m.frameChainDigest===P.sourceFrameChainDigest&&
  p.sourceSha===owner.workflow.sourceSha&&p.evidenceMode==='guarded-network'&&!p.fixtureOnly&&p.semantic.canonicalEventDigest===P.sourceCanonicalEventDigest,'E5B_UNAPPROVED_ARCHIVE');
 const pools=new Map(),selected={},header={},bulk={},sample={},independent={},ids=new Set();let frames=0;
 for await(const r of reader.frames()){
  frames++;const f=ref(m.frames[r.seq-1]);need(r.outcome==='success'&&r.httpStatus===200,'E5B_ARCHIVE_FRAME_FAILURE');
  if(r.method==='eth_getLogs'){
   const topic=r.params[0].topics[0],v=[E.TOPIC.v2Created,E.TOPIC.v2Swap].includes(topic)?'v2':'v3';
   for(const raw of r.result){
    const l=E.normalizedLog(raw);
    if([E.TOPIC.v2Created,E.TOPIC.v3Created].includes(topic)){const pool=E.poolFrom(l,v);need(!pools.has(pool.poolAddress)&&pools.size<48,'E5B_POOL_REGISTRY_MISMATCH');pools.set(pool.poolAddress,pool);}
    else{need(pools.has(l.address),'E5B_UNKNOWN_POOL');const row=E.swapFrom(l,pools.get(l.address)),id=[1,l.transactionHash,l.logIndex].join(':');
     need(!ids.has(id)&&ids.size<7636,'E5B_SWAP_IDENTITY_MISMATCH');ids.add(id);if(!selected[v]||cmp(row,selected[v].row)<0)selected[v]={row,l,f};}
   }
  }else if(r.method==='eth_getBlockByNumber'&&r.params[0]!=='finalized'){
   const n=Number(BigInt(r.params[0]));
   for(const [v,s] of Object.entries(selected))if(s.row.blockNumber===n){
    const h=E.header(r.result,n);E.assertLogHeader(s.l,h);
    if(r.role==='primary'){need(!header[v],'E5B_DUPLICATE_HEADER');header[v]={h,payload:r.result,f};}
    else{need(header[v]&&!independent[v]&&eq(r.result,header[v].payload),'E5B_SELECTED_HEADER_MISMATCH');independent[v]={f};}
   }
  }else if(r.method==='eth_getBlockReceipts'){
   const n=Number(BigInt(r.params[0]));
   for(const [v,s] of Object.entries(selected))if(s.row.blockNumber===n){
    const rs=E.blockReceipts(r.result,header[v].h),rec=rs.find(x=>x.transactionHash===s.row.transactionHash);
    need(!bulk[v]&&rec&&rec.status==='0x1'&&rec.logs.some(l=>eq(l,s.l)),'E5B_SELECTED_BULK_RECEIPT_MISMATCH');bulk[v]={rec,f};
   }
  }else if(r.method==='eth_getTransactionReceipt'){
   for(const [v,s] of Object.entries(selected))if(s.row.transactionHash===r.params[0]){
    const rec=E.normalizedReceipt(r.result,header[v].h);need(!sample[v]&&bulk[v]&&eq(rec,bulk[v].rec),'E5B_SELECTED_PRIMARY_RECEIPT_MISMATCH');sample[v]={rec,f};
   }
  }
 }
 need(frames===1756&&pools.size===48&&ids.size===7636,'E5B_ARCHIVE_DENOMINATOR_MISMATCH');
 const anchors=['v2','v3'].map(v=>{
  const s=selected[v],h=header[v],b=bulk[v],r=sample[v],i=independent[v];need(s&&h&&b&&r&&i,'E5B_SELECTED_EVIDENCE_INCOMPLETE');
  return {protocolVersion:v,transactionHash:s.row.transactionHash,blockNumber:s.row.blockNumber,blockHash:s.row.blockHash,transactionIndex:s.row.transactionIndex,swapLogIndex:s.row.logIndex,poolAddress:s.row.poolAddress,
   selectedRootFrame:s.f,selectedSwapLogDigest:F.digest(s.l),selectedSwapEventDigest:F.digest(s.row),primaryHeaderFrame:h.f,independentHeaderFrame:i.f,normalizedHeaderDigest:F.digest(h.h),
   sanitizedHeaderDigest:F.digest(h.payload),independentBulkReceiptFrame:b.f,primarySelectedReceiptFrame:r.f,normalizedReceiptDigest:F.digest(r.rec),transactionCountInHeader:h.h.transactions.length,receiptLogCount:r.rec.logs.length,receiptStatus:r.rec.status};
 });
 need(eq(anchors,P.anchors),'E5B_SELECTED_ANCHOR_PLAN_MISMATCH');
 return {schema:'weaver-bd07-e5b-anchor-reverification/v1',planSha256:PLAN_SHA,sourceCaptureManifestDigest:p.manifestDigest,allImmutableFramesVerified:frames,
  swapEventsConsideredForDeterministicSelection:ids.size,anchors,anchorDigest:F.digest(anchors),newLiveCalls:0,liveCapabilityAccepted:false,economicBuyerAccepted:false};
}
function requests(){return P.anchors.flatMap(a=>['primary','independent'].map(role=>({role,protocolVersion:a.protocolVersion,request:{jsonrpc:'2.0',id:0,method:P.method,params:[a.transactionHash]}}))).map((x,i)=>({...x,request:{...x.request,id:i+1}}));}
const zeroBudget=()=>({logicalRequests:0,httpEnvelopes:0,primaryCalls:0,independentCalls:0,estimatedInfuraCredits:0,estimatedAlchemyBillingCu:0,estimatedAlchemyThroughputCu:0});
function debit(b,role){
 need(['primary','independent'].includes(role)&&obj(b)&&Object.keys(zeroBudget()).every(k=>int(b[k]))&&b.logicalRequests===b.httpEnvelopes&&b.logicalRequests===b.primaryCalls+b.independentCalls&&b.estimatedInfuraCredits===b.primaryCalls*80&&b.estimatedAlchemyBillingCu===b.independentCalls*20&&b.estimatedAlchemyThroughputCu===b.independentCalls*20,'E5B_BUDGET_INVALID');const t={...b,logicalRequests:b.logicalRequests+1,httpEnvelopes:b.httpEnvelopes+1};
 if(role==='primary'){t.primaryCalls++;t.estimatedInfuraCredits+=P.roles.primary.estimatedCreditsPerRequest;}
 else{t.independentCalls++;t.estimatedAlchemyBillingCu+=P.roles.independent.estimatedBillingCuPerRequest;t.estimatedAlchemyThroughputCu+=P.roles.independent.estimatedThroughputCuPerRequest;}
 need(t.logicalRequests<=P.caps.logicalRequests&&t.httpEnvelopes<=P.caps.httpEnvelopes&&t.primaryCalls<=P.roles.primary.requestCeiling&&t.independentCalls<=P.roles.independent.requestCeiling&&
  t.estimatedInfuraCredits<=P.caps.estimatedInfuraCredits&&t.estimatedAlchemyBillingCu<=P.caps.estimatedAlchemyBillingCu&&t.estimatedAlchemyThroughputCu<=P.caps.estimatedAlchemyThroughputCu,'E5B_BUDGET_EXHAUSTED');return t;
}
const has=(o,k)=>Object.hasOwn(o,k),h=(x,n,k)=>{need(typeof x==='string'&&new RegExp('^0x[0-9a-fA-F]{'+n*2+'}$').test(x),'E5B_FIELD_INVALID',k);return x.toLowerCase();};
function quantity(x,k,max=(1n<<256n)-1n){need(typeof x==='string'&&x.length<=66&&/^0x(?:0|[1-9a-fA-F][0-9a-fA-F]*)$/.test(x),'E5B_FIELD_INVALID',k);const v=BigInt(x);need(v<=max,'E5B_FIELD_INVALID',k);return v;}
function normalizeResult(r,a){
 need(r!==null,'E5B_TRANSACTION_UNAVAILABLE');need(obj(r),'E5B_TRANSACTION_RESULT_INVALID');
 for(const k of FIELDS)need(has(r,k)&&r[k]!==undefined,'E5B_REQUIRED_FIELD_MISSING',k);
 const core={hash:h(r.hash,32,'hash'),blockHash:h(r.blockHash,32,'blockHash'),blockNumber:Number(quantity(r.blockNumber,'blockNumber',BigInt(Number.MAX_SAFE_INTEGER))),
  transactionIndex:Number(quantity(r.transactionIndex,'transactionIndex',BigInt(Number.MAX_SAFE_INTEGER))),from:h(r.from,20,'from'),
  to:r.to===null?null:h(r.to,20,'to'),type:Number(quantity(r.type,'type',127n)),nonce:quantity(r.nonce,'nonce',(1n<<64n)-1n).toString(),value:quantity(r.value,'value').toString()};
 need(core.from!=='0x'+'0'.repeat(40),'E5B_FIELD_INVALID','from');
 need([0,1,2,3].includes(core.type),'E5B_UNSUPPORTED_TRANSACTION_TYPE','type');
 need(typeof r.input==='string'&&r.input.length>=2&&r.input.length%2===0,'E5B_FIELD_INVALID','input');
 need((r.input.length-2)/2<=P.caps.inputRawBytes,'E5B_INPUT_OVERSIZE','input');need(/^0x(?:[a-fA-F0-9]{2})*$/.test(r.input),'E5B_FIELD_INVALID','input');core.input=r.input.toLowerCase();
 const suppliedChainFields=['chainId','chainID'].filter(k=>has(r,k));
 for(const k of suppliedChainFields)need(quantity(r[k],k)===1n,'E5B_CHAIN_MISMATCH',k);
 for(const [k,v] of Object.entries({hash:a.transactionHash,blockHash:a.blockHash,blockNumber:a.blockNumber,transactionIndex:a.transactionIndex}))need(core[k]===v,'E5B_ANCHOR_IDENTITY_MISMATCH',k);
 const {input,...fields}=core,calldata=Buffer.from(input.slice(2),'hex');
 const safe={...fields,inputBytes:calldata.length,inputSha256:sha(calldata),inputSelector:calldata.length>=4?input.slice(0,10):null,chainIdFieldPresent:suppliedChainFields.length>0,
  envelopeDigest:F.digest(core),scopeChainId:1,transactionOriginatorFieldOnly:true,signatureNotReconstructed:true,economicBuyerClass:'UNRESOLVED',economicBuyerAddress:null};
 return {core,safe};
}
function evaluateMockTranscript(pack){
 let ledger=zeroBudget(),attempts=[],pairs=[],last=null,firstForProtocol=null,blocked=null,field=null,mismatchFields=[];
 const expected=requests();
 const finish=()=>({schema:'weaver-bd07-e5b-envelope-fixture-result/v1',planSha256:PLAN_SHA,fixtureOnly:true,status:blocked?'mock-blocked':'mock-capability-complete',
  mockCapabilityPassed:!blocked,actualLiveCalls:0,liveCapabilityAccepted:false,economicBuyerAccepted:false,originalFullProofAccepted:false,originalStageAccepted:false,independentLiveMultiReplayVerified:false,
  economicBuyerClass:'UNRESOLVED',economicBuyerAddress:null,outcomeResolved:false,plannedMockRequests:expected.length,ledger,attempts,pairs,
  ...(blocked?{failure:blocked,...(field?{failureField:field}:{}),...(mismatchFields.length?{mismatchFields}: {})}:{})});
 try{
  need(obj(pack)&&pack.fixtureOnly===true&&Array.isArray(pack.records),'E5B_FIXTURE_REQUIRED');
  need(pack.records.length<=P.caps.logicalRequests,'E5B_REQUEST_COUNT_LIMIT');
  for(const [i,q] of expected.entries()){
   const rec=pack.records[i];need(rec,'E5B_INCOMPLETE_FIXTURE_TRANSCRIPT');
   need(obj(rec)&&rec.role===q.role&&obj(rec.request)&&eq(rec.request,q.request),'E5B_REQUEST_NOT_ALLOWED');
   need(int(rec.issuedAtMs)&&rec.issuedAtMs<=P.caps.wallMs&&(last===null||rec.issuedAtMs-last>=P.roles[q.role].minimumSpacingAfterResponseMs),'E5B_PACING_OR_WALL_REFUSAL');
   ledger=debit(ledger,q.role);const row={id:q.request.id,role:q.role,protocolVersion:q.protocolVersion,issuedAtMs:rec.issuedAtMs,httpStatus:null,result:'blocked'};attempts.push(row);
   need(int(rec.completedAtMs)&&rec.completedAtMs>=rec.issuedAtMs&&rec.completedAtMs-rec.issuedAtMs<=P.caps.perRequestMs&&rec.completedAtMs<=P.caps.wallMs,'E5B_REQUEST_TIMEOUT_OR_WALL');last=rec.completedAtMs;row.completedAtMs=last;
   need(Number.isInteger(rec.httpStatus)&&rec.httpStatus>=100&&rec.httpStatus<=599,'E5B_INVALID_HTTP_STATUS');row.httpStatus=rec.httpStatus;
   if(rec.httpStatus!==200){row.retryAfterPresent=rec.retryAfterPresent===true;
    fail(rec.httpStatus===429?'E5B_RATE_LIMITED':rec.httpStatus===402?'E5B_PAYMENT_REQUIRED':[401,403].includes(rec.httpStatus)?'E5B_AUTH_REFUSED':'E5B_HTTP_FAILURE');}
   let size;try{size=Buffer.byteLength(typeof rec.body==='string'?rec.body:JSON.stringify(rec.body));}catch{fail('E5B_RESPONSE_INVALID');}
   need(size<=P.caps.responseBytes,'E5B_RESPONSE_OVERSIZE');
   const b=rec.body;need(obj(b),'E5B_NON_JSON_RESPONSE');
   need(b.jsonrpc==='2.0'&&b.id===q.request.id&&has(b,'result')!==has(b,'error'),'E5B_RPC_ENVELOPE_INVALID');
   if(has(b,'error')){need(obj(b.error)&&Number.isSafeInteger(b.error.code),'E5B_RPC_ERROR_INVALID');fail([-32601,-32602].includes(b.error.code)?'E5B_METHOD_UNSUPPORTED_OR_INVALID_PARAMS':'E5B_RPC_PROVIDER_FAILURE');}
   const a=P.anchors.find(v=>v.protocolVersion===q.protocolVersion),normalized=normalizeResult(b.result,a);
   row.sanitizedEnvelope=normalized.safe;row.result='anchor-identity-verified';
   if(q.role==='primary'){need(firstForProtocol===null,'E5B_PAIR_ORDER');firstForProtocol=normalized;}
   else{
    need(firstForProtocol!==null,'E5B_PAIR_ORDER');
    mismatchFields=FIELDS.filter(k=>firstForProtocol.core[k]!==normalized.core[k]);
    if(mismatchFields.length){row.result='provider-mismatch';fail('E5B_INDEPENDENT_ENVELOPE_MISMATCH');}
    pairs.push({protocolVersion:q.protocolVersion,transactionHash:a.transactionHash,envelopeDigest:normalized.safe.envelopeDigest,
     independentlyMatchingMockFields:[...FIELDS],anchoredHeaderAndReceiptIdentityOnly:true,economicBuyerClass:'UNRESOLVED',economicBuyerAddress:null});firstForProtocol=null;
   }
  }
  need(pairs.length===2&&firstForProtocol===null&&ledger.logicalRequests===4&&ledger.estimatedInfuraCredits===160&&ledger.estimatedAlchemyBillingCu===40&&ledger.estimatedAlchemyThroughputCu===40,'E5B_INCOMPLETE_FIXTURE_TRANSCRIPT');
 }catch(e){blocked=typeof e?.code==='string'&&e.code.startsWith('E5B_')?e.code:'E5B_FIXTURE_FAILURE';if(DIAGNOSTIC_FIELDS.has(e?.field))field=e.field;}
 return finish();
}
if(require.main===module){
 const [mode,file]=process.argv.slice(2);
 if(mode==='verify-anchors'&&file&&process.argv.length===4)verifyArchiveAnchors(file).then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(e.code||'E5B_ANCHOR_FAILURE');process.exitCode=1;});
 else if(mode==='verify-fixture'&&file&&process.argv.length===4){
  try{need(fs.statSync(file).size<=4*P.caps.responseBytes+65536,'E5B_FIXTURE_FILE_LIMIT');const r=evaluateMockTranscript(JSON.parse(fs.readFileSync(file,'utf8')));console.log(JSON.stringify(r,null,2));if(!r.mockCapabilityPassed)process.exitCode=1;}
  catch(e){console.error(e.code||'E5B_FIXTURE_FILE_INVALID');process.exitCode=1;}
 }else{console.error('Offline usage: verify-anchors <accepted-extracted-archive> | verify-fixture <explicit fixture-only JSON>');process.exitCode=1;}
}
module.exports={P,PLAN_SHA,FIELDS,requests,zeroBudget,debit,normalizeResult,evaluateMockTranscript,verifyArchiveAnchors};
