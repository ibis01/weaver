'use strict';
// E5g offline source review. No network transport, credential access, or
// capture entrypoint. Future registration and live authorization are separate.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const B=require('./buyer-envelope-capability-v1'),E=require('./capture-replay-v1'),F=require('./capture-frame-store-v1'),R=require('./capture-framed-live-v1');
const PLAN_SHA='220ea545ecd64e15eed9b266154514f4c405ee81c4c13cffa5c99841bf478594';
const sha=x=>crypto.createHash('sha256').update(x).digest('hex'),eq=(a,b)=>F.digest(a)===F.digest(b);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x),int=x=>Number.isSafeInteger(x)&&x>=0;
const need=(ok,code,field)=>{if(!ok)throw Object.assign(Error(code),{code,field});};
function freeze(x){if(obj(x)||Array.isArray(x)){Object.values(x).forEach(freeze);Object.freeze(x);}return x;}
const bytes=fs.readFileSync(path.join(__dirname,'../../docs/bd-07-proof/e5g-envelope-plan-v1.json'));
need(sha(bytes)===PLAN_SHA,'E5G_PLAN_MISMATCH');const P=freeze(JSON.parse(bytes)),A=P.candidate;
const FIELDS=B.FIELDS, WETH='0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2';
need(P.chainId===1&&P.method==='eth_getTransactionByHash'&&P.noReplacementIfCandidateFails&&P.caps.logicalRequests===2&&P.caps.httpEnvelopes===2&&P.caps.estimatedInfuraCredits===80&&P.caps.estimatedAlchemyBillingCu===20&&P.caps.estimatedAlchemyThroughputCu===20&&P.caps.paidBudgetUsd===0&&P.roles.primary.requestCeiling===1&&P.roles.independent.requestCeiling===1&&P.acceptedE4ReceiptSha256===B.P.acceptedE4ReceiptSha256&&P.sourceCaptureManifestDigest===B.P.sourceCaptureManifestDigest&&P.sourceFrameStoreManifestDigest===B.P.sourceFrameStoreManifestDigest&&P.sourceFrameChainDigest===B.P.sourceFrameChainDigest&&!P.retry&&!P.fallback&&!P.batch&&!P.liveWorkflowRegistered&&!P.liveCapabilityAccepted&&!P.economicBuyerAccepted&&!P.originalFullProofAccepted&&!P.originalStageAccepted&&!P.independentLiveMultiReplayVerified,'E5G_PLAN_LINEAGE_MISMATCH');
const frameRef=f=>({seq:f.seq,rawSha256:f.rawSha256,compressedSha256:f.compressedSha256});
const sort=(a,b)=>a.blockNumber-b.blockNumber||a.transactionIndex-b.transactionIndex||a.logIndex-b.logIndex||a.transactionHash.localeCompare(b.transactionHash);
function eligibleIdentity(row,pool){
 if(pool.protocolVersion!=='v3'||pool.creationBlock>=row.blockNumber)return null;
 if(!((row.token0===WETH&&BigInt(row.amount0)>0n&&BigInt(row.amount1)<0n)||(row.token1===WETH&&BigInt(row.amount1)>0n&&BigInt(row.amount0)<0n)))return null;
 return {blockNumber:row.blockNumber,transactionIndex:row.transactionIndex,logIndex:row.logIndex,transactionHash:row.transactionHash,poolAddress:row.poolAddress,factoryCreationBlock:pool.creationBlock};
}
async function verifyArchiveAnchors(root){
 // Reuse the accepted E4 archive verifier (all 1,756 frame hashes, exact
 // owner lineage and original selected receipts), then independently derive
 // the distinct structural selection and its own root/header/receipt anchor.
 await B.verifyArchiveAnchors(root);
 const {p,reader}=R.openCapture(root),m=reader.manifest;
 const pools=new Map(),rows=[],eligible=[],wanted=new Map(),headers=new Map(),confirmed=new Set();let chosen=null,factory=null,parentPrimary=null,parentIndependent=null,selectedHeader=null,selectedReceipt=null;
 for await(const r of reader.frames()){
  need(r.outcome==='success'&&r.httpStatus===200,'E5G_ARCHIVE_FRAME_FAILURE');const f=frameRef(m.frames[r.seq-1]);
  if(r.method==='eth_getLogs'){
   const t=r.params[0].topics[0],v=[E.TOPIC.v2Created,E.TOPIC.v2Swap].includes(t)?'v2':'v3';
   for(const raw of r.result){const l=E.normalizedLog(raw);
    if([E.TOPIC.v2Created,E.TOPIC.v3Created].includes(t)){const pool=E.poolFrom(l,v);need(!pools.has(pool.poolAddress),'E5G_DUPLICATE_POOL');pools.set(pool.poolAddress,pool);if(pool.poolAddress===A.poolAddress)factory={pool,f};}
    else{const pool=pools.get(l.address);need(pool,'E5G_UNKNOWN_POOL');const row=E.swapFrom(l,pool);rows.push(row);
     const i=eligibleIdentity(row,pool);if(i){eligible.push(i);const group=wanted.get(row.blockNumber)||[];group.push(l);wanted.set(row.blockNumber,group);}
     if(row.transactionHash===A.transactionHash&&row.logIndex===A.logIndex){need(!chosen,'E5G_DUPLICATE_CANDIDATE');chosen={row,l,f};}
    }
   }
  }else if(r.method==='eth_getBlockByNumber'&&r.params[0]!=='finalized'){
   const n=Number(BigInt(r.params[0]));
   if(r.role==='primary'&&(wanted.has(n)||n===A.parentBlockNumber)){const h=E.header(r.result,n);need(!headers.has(n),'E5G_DUPLICATE_HEADER');headers.set(n,h);if(n===A.blockNumber)selectedHeader={h,payload:r.result,f};if(n===A.parentBlockNumber)parentPrimary={h,payload:r.result,f};}
   if(r.role==='independent'&&n===A.parentBlockNumber)parentIndependent={payload:r.result,f};
  }else if(r.method==='eth_getBlockReceipts'){
   const n=Number(BigInt(r.params[0]));if(!wanted.has(n))continue;
   need(r.role==='independent'&&headers.has(n)&&!confirmed.has(n),'E5G_BULK_COVERAGE_MISMATCH');
   const rs=E.blockReceipts(r.result,headers.get(n));for(const l of wanted.get(n)){E.assertLogHeader(l,headers.get(n));const rec=rs[l.transactionIndex];need(rec&&rec.status==='0x1'&&rec.transactionHash===l.transactionHash&&rec.logs.some(x=>eq(x,l)),'E5G_ELIGIBLE_RECEIPT_MISMATCH');}
   confirmed.add(n);if(n===A.blockNumber)selectedReceipt={rec:rs[A.transactionIndex],f};
  }
 }
 eligible.sort(sort);need(rows.length===7636&&pools.size===48&&eligible.length===P.sampleUniverseEvents&&new Set(eligible.map(x=>x.transactionHash)).size===P.sampleUniverseTransactions&&new Set(eligible.map(x=>x.poolAddress)).size===P.sampleUniversePools&&F.digest(eligible)===P.orderedEligibleIdentityDigest&&confirmed.size===wanted.size,'E5G_STRUCTURAL_UNIVERSE_MISMATCH');
 const first=eligible[0];need(first.transactionHash===A.transactionHash&&first.blockNumber===A.blockNumber&&first.transactionIndex===A.transactionIndex&&first.logIndex===A.logIndex&&first.poolAddress===A.poolAddress&&first.factoryCreationBlock===A.factoryCreationBlock,'E5G_CANDIDATE_REPLACEMENT_REFUSED');
 const s=A.selectedEvidence;need(chosen&&factory&&selectedHeader&&selectedReceipt&&parentPrimary&&parentIndependent&&eq(chosen.f,s.rootFrame)&&F.digest(chosen.l)===s.rootLogDigest&&eq(factory.f,A.factoryFrame)&&factory.pool.creationBlock===A.factoryCreationBlock&&eq(selectedHeader.f,s.primaryHeaderFrame)&&selectedHeader.payload.hash===A.blockHash&&selectedHeader.payload.parentHash===A.parentBlockHash&&Number(BigInt(selectedHeader.payload.timestamp))===A.blockTimestampUnixSec&&eq(selectedReceipt.f,s.independentBulkFrame)&&F.digest(selectedReceipt.rec)===s.normalizedReceiptDigest&&selectedReceipt.rec.logs.length===s.receiptLogCount&&eq([parentPrimary.f,parentIndependent.f],A.parentPrimaryAndIndependentHeaderFrames)&&eq(parentPrimary.payload,parentIndependent.payload)&&parentPrimary.payload.hash===A.parentBlockHash,'E5G_SELECTED_ANCHOR_MISMATCH');
 return {schema:'weaver-bd07-e5g-anchor-verification/v1',planSha256:PLAN_SHA,sourceCaptureManifestDigest:p.manifestDigest,allImmutableFramesVerified:m.frames.length,eligibleIdentityDigest:F.digest(eligible),eligibleEvents:eligible.length,eligibleTransactions:P.sampleUniverseTransactions,eligiblePools:P.sampleUniversePools,eligibleIndependentBulkBlocks:confirmed.size,selectedTransactionHash:A.transactionHash,selectedReceiptDigest:F.digest(selectedReceipt.rec),selectedRootLogDigest:F.digest(chosen.l),newLiveCalls:0,economicBuyerClass:'UNRESOLVED'};
}
function requests(){return ['primary','independent'].map((role,i)=>({role,request:{jsonrpc:'2.0',id:i+1,method:P.method,params:[A.transactionHash]}}));}
function debit(b,role){need((role==='primary'&&b.logicalRequests===0)||(role==='independent'&&b.logicalRequests===1&&b.primaryCalls===1),'E5G_BUDGET_OR_ORDER_REFUSED');const t=B.debit(b,role);need(t.logicalRequests<=2&&t.primaryCalls<=1&&t.independentCalls<=1&&t.estimatedInfuraCredits<=80&&t.estimatedAlchemyBillingCu<=20&&t.estimatedAlchemyThroughputCu<=20,'E5G_BUDGET_EXHAUSTED');return t;}
function evaluateMockTranscript(pack){
 const expected=requests();let ledger=B.zeroBudget(),attempts=[],pairs=[],last=null,first=null,failure=null,field=null,mismatchFields=[];
 try{
  need(obj(pack)&&pack.fixtureOnly===true&&Array.isArray(pack.records),'E5G_FIXTURE_REQUIRED');need(pack.records.length<=2,'E5G_REQUEST_COUNT_LIMIT');
  for(const [i,q] of expected.entries()){
   const r=pack.records[i];need(r,'E5G_INCOMPLETE_TRANSCRIPT');need(obj(r)&&r.role===q.role&&obj(r.request)&&eq(r.request,q.request),'E5G_REQUEST_NOT_ALLOWED');
   need(int(r.issuedAtMs)&&r.issuedAtMs<=P.caps.wallMs&&(last===null||r.issuedAtMs-last>=P.roles[q.role].minimumSpacingAfterResponseMs),'E5G_PACING_OR_WALL_REFUSAL');
   ledger=debit(ledger,q.role);const a={id:q.request.id,role:q.role,issuedAtMs:r.issuedAtMs,httpStatus:null,result:'blocked'};attempts.push(a);
   need(int(r.completedAtMs)&&r.completedAtMs>=r.issuedAtMs&&r.completedAtMs-r.issuedAtMs<=P.caps.perRequestMs&&r.completedAtMs<=P.caps.wallMs,'E5G_TIMEOUT_OR_WALL');last=r.completedAtMs;a.completedAtMs=last;
   need(Number.isInteger(r.httpStatus)&&r.httpStatus>=100&&r.httpStatus<=599,'E5G_INVALID_HTTP_STATUS');a.httpStatus=r.httpStatus;
   if(r.httpStatus!==200){a.retryAfterPresent=r.retryAfterPresent===true;need(false,r.httpStatus===429?'E5G_RATE_LIMITED':r.httpStatus===402?'E5G_PAYMENT_REQUIRED':[401,403].includes(r.httpStatus)?'E5G_AUTH_REFUSED':'E5G_HTTP_FAILURE');}
   const b=r.body;let size;try{size=Buffer.byteLength(typeof b==='string'?b:JSON.stringify(b));}catch{need(false,'E5G_RESPONSE_INVALID');}
   need(size<=P.caps.responseBytes,'E5G_RESPONSE_OVERSIZE');need(obj(b),'E5G_NON_JSON_RESPONSE');need(b.jsonrpc==='2.0'&&b.id===q.request.id&&Object.hasOwn(b,'result')!==Object.hasOwn(b,'error'),'E5G_RPC_ENVELOPE_INVALID');
   if(Object.hasOwn(b,'error')){need(obj(b.error)&&Number.isSafeInteger(b.error.code),'E5G_RPC_ERROR_INVALID');need(false,[-32601,-32602].includes(b.error.code)?'E5G_METHOD_UNSUPPORTED_OR_INVALID_PARAMS':'E5G_RPC_PROVIDER_FAILURE');}
   const n=B.normalizeResult(b.result,A);a.sanitizedEnvelope=n.safe;a.result='anchor-identity-verified';
   if(i===0)first=n;
   else{mismatchFields=FIELDS.filter(k=>first.core[k]!==n.core[k]);if(mismatchFields.length){a.result='provider-mismatch';need(false,'E5G_INDEPENDENT_ENVELOPE_MISMATCH');}pairs.push({transactionHash:A.transactionHash,envelopeDigest:n.safe.envelopeDigest,independentlyMatchingMockFields:[...FIELDS],economicBuyerClass:'UNRESOLVED',economicBuyerAddress:null});first=null;}
  }
  need(pairs.length===1&&first===null&&ledger.logicalRequests===2,'E5G_INCOMPLETE_TRANSCRIPT');
 }catch(e){failure=typeof e?.code==='string'&&/^E5[BG]_[A-Z_]+$/.test(e.code)?e.code.replace('E5B_','E5G_'):'E5G_FIXTURE_FAILURE';if([...FIELDS,'chainId','chainID'].includes(e?.field))field=e.field;}
 return {schema:'weaver-bd07-e5g-envelope-fixture-result/v1',planSha256:PLAN_SHA,fixtureOnly:true,status:failure?'mock-blocked':'mock-capability-complete',mockCapabilityPassed:!failure,actualLiveCalls:0,ledger,attempts,pairs,liveCapabilityAccepted:false,economicBuyerAccepted:false,economicBuyerClass:'UNRESOLVED',economicBuyerAddress:null,outcomeResolved:false,originalFullProofAccepted:false,originalStageAccepted:false,independentLiveMultiReplayVerified:false,...(failure?{failure,...(field?{failureField:field}:{}),...(mismatchFields.length?{mismatchFields}:{})}:{})};
}
if(require.main===module){
 const [mode,file]=process.argv.slice(2);
 if(mode==='verify-anchors'&&file&&process.argv.length===4)verifyArchiveAnchors(file).then(r=>console.log(F.canonical(r))).catch(e=>{console.error(e.code||'E5G_ANCHOR_FAILURE');process.exitCode=1;});
 else if(mode==='verify-fixture'&&file&&process.argv.length===4){try{need(fs.statSync(file).size<=2*P.caps.responseBytes+65536,'E5G_FIXTURE_FILE_LIMIT');const r=evaluateMockTranscript(JSON.parse(fs.readFileSync(file,'utf8')));console.log(F.canonical(r));if(!r.mockCapabilityPassed)process.exitCode=1;}catch(e){console.error(e.code||'E5G_FIXTURE_FILE_INVALID');process.exitCode=1;}}
 else{console.error('Offline usage: verify-anchors <accepted-extracted-archive> | verify-fixture <fixture-only JSON>');process.exitCode=1;}
}
module.exports={P,PLAN_SHA,FIELDS,requests,debit,eligibleIdentity,evaluateMockTranscript,verifyArchiveAnchors};
