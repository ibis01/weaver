'use strict';
// E5h fixture-only source review. No fetch, endpoint, credentials, live
// transport, state/trace query execution or economic-buyer classifier.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const E=require('./capture-replay-v1'),F=require('./capture-frame-store-v1'),R=require('./capture-framed-live-v1'),G=require('./buyer-envelope-e5g-v1');
const ROOT=path.resolve(__dirname,'../../docs/bd-07-proof'),PLAN_SHA='7dcaed4caa104b51a58cb0fdf239c7d0dc04ff1ed977d997f464f33f3c6b9f37';
const sha=x=>crypto.createHash('sha256').update(x).digest('hex'),eq=(a,b)=>F.digest(a)===F.digest(b),obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x),int=x=>Number.isSafeInteger(x)&&x>=0;
const need=(ok,code)=>{if(!ok)throw Object.assign(Error(code),{code});};
function freeze(x){if(obj(x)||Array.isArray(x)){Object.values(x).forEach(freeze);Object.freeze(x);}return x;}
const bytes=fs.readFileSync(path.join(ROOT,'e5h-historical-state-plan-v1.json'));need(sha(bytes)===PLAN_SHA,'E5H_PLAN_MISMATCH');const P=freeze(JSON.parse(bytes)),A=P.candidate;
const receiptBytes=fs.readFileSync(path.join(ROOT,'e5g-envelope/run-52243382869/owner-accepted-receipt.json')),owner=JSON.parse(receiptBytes);
need(sha(receiptBytes)===P.acceptedE5gReceiptSha256&&owner.scopedOneEnvelopeEvidenceAccepted===true&&owner.workflow.zipSha256===P.acceptedE5gArtifactSha256&&owner.planSha256===G.PLAN_SHA&&P.priorE5gPlanSha256===G.PLAN_SHA&&owner.sanitizedEnvelope.hash===A.transactionHash&&owner.sanitizedEnvelope.from===A.originatorAddress&&owner.sanitizedEnvelope.to===A.destinationAddress&&owner.sanitizedEnvelope.value===A.outerNativeValueRaw&&P.chainId===1&&A.parentBlock===A.blockNumber-1&&A.parentBlockHash===G.P.candidate.parentBlockHash&&A.poolAddress===G.P.candidate.poolAddress&&eq(P.canonicalBlockParameter,{blockHash:A.parentBlockHash,requireCanonical:true})&&A.noReplacementIfCandidateFails&&P.caps.logicalRequests===6&&P.caps.estimatedInfuraCredits===240&&P.caps.estimatedAlchemyBillingCu===72&&P.caps.estimatedAlchemyThroughputCu===72&&P.caps.paidBudgetUsd===0&&!P.retry&&!P.fallback&&!P.batch&&!P.liveStateAccepted&&!P.liveWorkflowRegistered&&!P.economicBuyerAccepted&&!P.originalFullProofAccepted&&!P.originalStageAccepted&&!P.independentLiveMultiReplayVerified&&!owner.economicBuyerAccepted,'E5H_LINEAGE_MISMATCH');
function readFrame(root,m,ref){
 const d=m.frames[ref.seq-1];need(d&&d.seq===ref.seq&&d.rawSha256===ref.rawSha256&&d.compressedSha256===ref.compressedSha256,'E5H_FRAME_REFERENCE_MISMATCH');
 const file=path.join(root,'frame-store',d.file),s=fs.lstatSync(file);need(s.isFile()&&!s.isSymbolicLink()&&s.size===d.compressedBytes&&s.size<=F.CAP.maxFrameCompressedBytes,'E5H_FRAME_SIZE_MISMATCH');
 const b=fs.readFileSync(file,{flag:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW});need(sha(b)===d.compressedSha256,'E5H_FRAME_COMPRESSED_HASH_MISMATCH');
 const raw=zlib.gunzipSync(b,{maxOutputLength:d.rawBytes});need(raw.length===d.rawBytes&&sha(raw)===d.rawSha256,'E5H_FRAME_RAW_HASH_MISMATCH');const row=JSON.parse(raw);need(F.canonical(row)===raw.toString('utf8')&&row.seq===d.seq&&row.outcome==='success','E5H_FRAME_RECORD_MISMATCH');return row;
}
async function verifyArchiveAnchors(root){
 const a=await G.verifyArchiveAnchors(root);need(a.selectedTransactionHash===A.transactionHash&&a.selectedReceiptDigest===G.P.candidate.selectedEvidence.normalizedReceiptDigest,'E5H_E5G_ANCHOR_MISMATCH');
 const {reader}=R.openCapture(root),m=reader.manifest,v=A.evidence;
 const [pr,ir]=v.parentHeaderFrames.map(r=>readFrame(root,m,r));need(pr.role==='primary'&&ir.role==='independent'&&eq(pr.result,ir.result),'E5H_PARENT_HEADERS_MISMATCH');
 const h=E.header(pr.result,A.parentBlock);need(pr.result.hash===A.parentBlockHash,'E5H_PARENT_HASH_MISMATCH');
 const parent=readFrame(root,m,v.parentBulkReceiptFrame);need(parent.role==='independent'&&parent.method==='eth_getBlockReceipts','E5H_PARENT_RECEIPTS_MISMATCH');
 const prior=E.blockReceipts(parent.result,h).flatMap(r=>r.logs).filter(l=>l.address===A.poolAddress).sort((x,y)=>x.logIndex-y.logIndex);
 const last=prior.at(-1),p=v.parentLastPoolSwap;need(last&&last.topics[0]===E.TOPIC.v3Swap&&last.transactionHash===p.transactionHash&&last.transactionIndex===p.transactionIndex&&last.logIndex===p.logIndex&&F.digest(last)===p.normalizedLogDigest,'E5H_LAST_PARENT_SWAP_MISMATCH');
 const w=i=>BigInt('0x'+last.data.slice(2+i*64,66+i*64));need(w(2).toString()===p.sqrtPriceX96&&Number(BigInt.asIntN(256,w(4)))===p.tick&&w(3).toString()===p.liquidity,'E5H_PARENT_EVENT_FIELDS_MISMATCH');
 const sh=readFrame(root,m,G.P.candidate.selectedEvidence.primaryHeaderFrame);need(sh.result.hash===A.blockHash&&sh.result.parentHash===A.parentBlockHash,'E5H_SELECTED_HEADER_MISMATCH');
 const selected=readFrame(root,m,v.selectedBulkReceiptFrame),rs=E.blockReceipts(selected.result,E.header(sh.result,A.blockNumber));need(selected.role==='independent'&&rs.slice(0,A.transactionIndex).flatMap(r=>r.logs).every(l=>l.address!==A.poolAddress),'E5H_EARLIER_POOL_LOGS_MISMATCH');
 const rec=rs[A.transactionIndex];need(rec&&rec.status==='0x1'&&rec.transactionHash===A.transactionHash&&F.digest(rec)===G.P.candidate.selectedEvidence.normalizedReceiptDigest,'E5H_RECEIPT_MISMATCH');
 const [out,wrap,inp]=rec.logs;need(F.digest(out)===v.selectedOutputLogDigest&&F.digest(wrap)===v.selectedWrapLogDigest&&F.digest(inp)===v.selectedPoolInputLogDigest&&out.address===A.targetContract&&out.topics[2].slice(-40)===A.originatorAddress.slice(2)&&BigInt(out.data).toString()===A.targetInflowRaw&&BigInt(inp.data).toString()===A.poolWethInputRaw&&wrap.data===inp.data,'E5H_OBSERVED_FLOW_MISMATCH');
 return {schema:'weaver-bd07-e5h-archive-anchor/v1',planSha256:PLAN_SHA,acceptedEnvelopeReceiptSha256:P.acceptedE5gReceiptSha256,allImmutableFramesVerified:a.allImmutableFramesVerified,selectedReceiptDigest:a.selectedReceiptDigest,parentBlockHash:A.parentBlockHash,lastParentSwapLogDigest:p.normalizedLogDigest,lastParentSwapSqrtPriceX96:p.sqrtPriceX96,lastParentSwapTick:p.tick,earlierPoolEmitterLogsInSelectedBlock:0,liveCalls:0,economicBuyerClass:'UNRESOLVED',diagnosticNotLiveState:true};
}
function requests(){return P.methods.flatMap(m=>['primary','independent'].map(role=>({kind:m.kind,role,request:{jsonrpc:'2.0',id:0,method:m.method,params:[m.method==='eth_call'?{to:A[m.contractField],data:m.selector}:A[m.contractField],{...P.canonicalBlockParameter}]}}))).map((x,i)=>({...x,request:{...x.request,id:i+1}}));}
const zeroBudget=()=>({logicalRequests:0,httpEnvelopes:0,primaryCalls:0,independentCalls:0,estimatedInfuraCredits:0,estimatedAlchemyBillingCu:0,estimatedAlchemyThroughputCu:0});
function debit(b,q){
 const expected=requests(),cost=zeroBudget();
 need(obj(b)&&Object.keys(b).sort().join()===Object.keys(cost).sort().join()&&int(b.logicalRequests)&&b.logicalRequests<expected.length,'E5H_BUDGET_OR_ORDER_REFUSED');
 for(let i=0;i<b.logicalRequests;i++){const x=expected[i];cost.logicalRequests++;cost.httpEnvelopes++;if(x.role==='primary'){cost.primaryCalls++;cost.estimatedInfuraCredits+=80;}else{cost.independentCalls++;cost.estimatedAlchemyBillingCu+=P.roles.independent.estimatedBillingCu[x.kind];cost.estimatedAlchemyThroughputCu+=P.roles.independent.estimatedThroughputCu[x.kind];}}
 need(eq(b,cost)&&eq(q,expected[b.logicalRequests]),'E5H_BUDGET_OR_ORDER_REFUSED');
 cost.logicalRequests++;cost.httpEnvelopes++;if(q.role==='primary'){cost.primaryCalls++;cost.estimatedInfuraCredits+=80;}else{cost.independentCalls++;cost.estimatedAlchemyBillingCu+=P.roles.independent.estimatedBillingCu[q.kind];cost.estimatedAlchemyThroughputCu+=P.roles.independent.estimatedThroughputCu[q.kind];}
 for(const [k,max] of Object.entries(P.caps))if(Object.hasOwn(cost,k))need(cost[k]<=max,'E5H_BUDGET_EXHAUSTED');
 need(cost.primaryCalls<=3&&cost.independentCalls<=3,'E5H_BUDGET_EXHAUSTED');return cost;
}
function normalize(kind,result){
 need(typeof result==='string'&&result.length>=2&&result.length%2===0&&/^0x[0-9a-fA-F]*$/.test(result),'E5H_INVALID_STATE_RESULT');
 const x=result.toLowerCase(),word=i=>BigInt('0x'+x.slice(2+i*64,66+i*64));
 if(kind==='slot0'){
  need(x.length===450,'E5H_SLOT0_ABI_LENGTH');const sqrt=word(0),tick=BigInt.asIntN(24,word(1)),idx=word(2),card=word(3),next=word(4),fee=word(5), unlocked=word(6);
  need(sqrt>0n&&sqrt<(1n<<160n)&&BigInt.asUintN(256,tick)===word(1)&&tick>=-887272n&&tick<=887272n&&idx<=65535n&&card>0n&&card<=65535n&&idx<card&&next>=card&&next<=65535n&&fee<=255n&&unlocked===1n,'E5H_SLOT0_ABI_INVALID');
  const p=A.evidence.parentLastPoolSwap;need(sqrt.toString()===p.sqrtPriceX96&&Number(tick)===p.tick,'E5H_SLOT0_ARCHIVED_EVENT_MISMATCH');
  return {canonical:x,safe:{sqrtPriceX96:sqrt.toString(),tick:Number(tick),observationIndex:Number(idx),observationCardinality:Number(card),observationCardinalityNext:Number(next),feeProtocol:Number(fee),unlocked:true}};
 }
 if(kind==='decimals'){need(x.length===66&&word(0)<=255n,'E5H_DECIMALS_ABI_INVALID');return {canonical:x,safe:{decimals:Number(word(0))}};}
 need(kind==='accountCode'&&(x.length-2)/2<=P.caps.codeRawBytes,'E5H_ACCOUNT_CODE_LIMIT');const b=Buffer.from(x.slice(2),'hex');return {canonical:x,safe:{codeBytes:b.length,codeSha256:sha(b),emptyCode:b.length===0,historicalCodeOnly:true,ownershipNotProven:true}};
}
function quoteDiagnostic(sqrt,decimals){
 const num=BigInt(A.targetInflowRaw)*BigInt(sqrt)**2n,den=1n<<192n;const diff=n=>{const v=BigInt(n)*den-num;const abs=v<0n?-v:v;return {numerator:abs.toString(),denominator:num.toString(),withinFrozenTenPercent:abs*10n<=num};};
 return {expectedWethRaw:{numerator:num.toString(),denominator:den.toString()},targetDecimals:decimals,wethDecimals:18,priceWethPerTargetToken:{numerator:(BigInt(sqrt)**2n*10n**BigInt(decimals)).toString(),denominator:(den*10n**18n).toString()},poolInputDiagnostic:diff(A.poolWethInputRaw),outerNativeDiagnostic:diff(A.outerNativeValueRaw),notEconomicNetOutflow:true,notGateAcceptance:true};
}
function evaluateMockTranscript(pack){
 let ledger=zeroBudget(),attempts=[],pairs=[],last=null,prior=null,failure=null;const expected=requests();
 try{
  need(obj(pack)&&pack.fixtureOnly===true&&Array.isArray(pack.records),'E5H_FIXTURE_REQUIRED');need(pack.records.length<=6,'E5H_REQUEST_COUNT_LIMIT');
  for(const [i,q] of expected.entries()){
   const r=pack.records[i];need(r,'E5H_INCOMPLETE_TRANSCRIPT');need(obj(r)&&r.role===q.role&&eq(r.request,q.request),'E5H_REQUEST_NOT_ALLOWED');
   need(int(r.issuedAtMs)&&r.issuedAtMs<=P.caps.wallMs&&(last===null||r.issuedAtMs-last>=P.roles[q.role].minimumSpacingAfterResponseMs),'E5H_PACING_OR_WALL_REFUSAL');
   ledger=debit(ledger,q);const a={id:q.request.id,role:q.role,kind:q.kind,issuedAtMs:r.issuedAtMs,httpStatus:null,result:'blocked'};attempts.push(a);
   need(int(r.completedAtMs)&&r.completedAtMs>=r.issuedAtMs&&r.completedAtMs-r.issuedAtMs<=P.caps.perRequestMs&&r.completedAtMs<=P.caps.wallMs,'E5H_TIMEOUT_OR_WALL');last=r.completedAtMs;a.completedAtMs=last;
   need(Number.isInteger(r.httpStatus)&&r.httpStatus>=100&&r.httpStatus<=599,'E5H_INVALID_HTTP_STATUS');a.httpStatus=r.httpStatus;
   if(r.httpStatus!==200){a.retryAfterPresent=r.retryAfterPresent===true;need(false,r.httpStatus===429?'E5H_RATE_LIMITED':r.httpStatus===402?'E5H_PAYMENT_REQUIRED':[401,403].includes(r.httpStatus)?'E5H_AUTH_REFUSED':'E5H_HTTP_FAILURE');}
   const body=r.body;let size;try{size=Buffer.byteLength(typeof body==='string'?body:JSON.stringify(body));}catch{need(false,'E5H_INVALID_RESPONSE');}
   need(size<=P.caps.responseBytes,'E5H_RESPONSE_OVERSIZE');need(obj(body)&&body.jsonrpc==='2.0'&&body.id===q.request.id&&Object.hasOwn(body,'result')!==Object.hasOwn(body,'error'),'E5H_RPC_ENVELOPE_INVALID');
   if(Object.hasOwn(body,'error')){need(obj(body.error)&&Number.isSafeInteger(body.error.code),'E5H_RPC_ERROR_INVALID');need(false,[-32601,-32602].includes(body.error.code)?'E5H_UNSUPPORTED_METHOD_OR_HASH_PARAMETER':'E5H_STATE_UNAVAILABLE');}
   const n=normalize(q.kind,body.result);a.sanitizedState=n.safe;a.result='state-shape-verified';
   if(i%2===0)prior=n;else{need(prior&&prior.canonical===n.canonical,'E5H_PROVIDER_STATE_MISMATCH');pairs.push({kind:q.kind,state:n.safe,independentlyMatchingMockState:true});prior=null;}
  }
  need(pairs.length===3&&ledger.logicalRequests===6,'E5H_INCOMPLETE_TRANSCRIPT');
 }catch(e){failure=typeof e?.code==='string'&&/^E5H_[A-Z0-9_]+$/.test(e.code)?e.code:'E5H_FIXTURE_FAILURE';}
 return {schema:'weaver-bd07-e5h-fixture-result/v1',planSha256:PLAN_SHA,fixtureOnly:true,actualLiveCalls:0,status:failure?'mock-blocked':'mock-state-complete',mockStateComplete:!failure,attempts,ledger,pairs,liveStateAccepted:false,originalFullProofAccepted:false,originalStageAccepted:false,independentLiveMultiReplayVerified:false,economicBuyerAccepted:false,economicBuyerClass:'UNRESOLVED',economicBuyerAddress:null,outcomeResolved:false,...(failure?{failure}:{diagnostic:quoteDiagnostic(pairs[0].state.sqrtPriceX96,pairs[1].state.decimals)})};
}
if(require.main===module){
 const [mode,file]=process.argv.slice(2);
 if(mode==='verify-anchors'&&file&&process.argv.length===4)verifyArchiveAnchors(file).then(r=>console.log(F.canonical(r))).catch(e=>{console.error(e.code||'E5H_ANCHOR_FAILURE');process.exitCode=1;});
 else if(mode==='verify-fixture'&&file&&process.argv.length===4){try{need(fs.statSync(file).size<=6*P.caps.responseBytes+65536,'E5H_FIXTURE_FILE_LIMIT');const r=evaluateMockTranscript(JSON.parse(fs.readFileSync(file,'utf8')));console.log(F.canonical(r));if(!r.mockStateComplete)process.exitCode=1;}catch(e){console.error(e.code||'E5H_FIXTURE_FILE_INVALID');process.exitCode=1;}}
 else{console.error('Offline usage: verify-anchors <accepted-extracted-archive> | verify-fixture <fixture-only JSON>');process.exitCode=1;}
}
module.exports={P,PLAN_SHA,requests,zeroBudget,debit,normalize,quoteDiagnostic,evaluateMockTranscript,verifyArchiveAnchors};
