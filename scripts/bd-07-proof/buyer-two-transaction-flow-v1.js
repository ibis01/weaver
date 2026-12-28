'use strict';
// E5c offline observation, never an ownership/attribution authority.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const E=require('./capture-replay-v1'),F=require('./capture-frame-store-v1'),R=require('./capture-framed-live-v1');
const B=require('./buyer-envelope-capability-v1'),T=require('./buyer-transfer-observation-v1');
const BASE=path.resolve(__dirname,'../../docs/bd-07-proof/e5b-envelope-capability/run-52197771623');
const RECEIPT_SHA='b85e953b57282b286e890f47e44d8908ce29d1519f0ffb70ea3c71bdcf052074';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),eq=(a,b)=>F.digest(a)===F.digest(b);
const need=(ok,code)=>{if(!ok)throw Object.assign(new Error(code),{code});};
const int=x=>Number.isSafeInteger(x)&&x>=0,address=x=>typeof x==='string'&&/^0x[0-9a-f]{40}$/.test(x);
const ZERO='0x'+'0'.repeat(40);
function acceptedEvidence(){
 const bytes=fs.readFileSync(path.join(BASE,'owner-accepted-receipt.json'));need(sha(bytes)===RECEIPT_SHA,'E5C_ACCEPTANCE_MISMATCH');
 const a=JSON.parse(bytes);
 need(a.scopedTwoEnvelopeEvidenceAccepted===true&&a.economicBuyerAccepted===false&&a.originalFullProofAccepted===false&&a.originalStageAccepted===false,'E5C_SCOPE_MISMATCH');
 for(const [name,hash] of Object.entries(a.exactArtifactMembers))need(sha(fs.readFileSync(path.join(BASE,name)))===hash,'E5C_ARTIFACT_MEMBER_MISMATCH');
 const r=JSON.parse(fs.readFileSync(path.join(BASE,'capability-result.json')));
 need(r.twoEnvelopePairsMatched===true&&r.actualLiveCalls===4&&r.attempts.length===4&&r.economicBuyerAccepted===false&&eq(r.pairs,a.pairs),'E5C_ENVELOPES_INVALID');
 return {a,r};
}
function flowForReceipt({receipt,legs,anchor,envelope,context}){
 need(receipt.status==='0x1'&&receipt.logs.length<=4096&&legs.length>0&&legs.length<=128&&
   envelope.hash===receipt.transactionHash&&envelope.blockNumber===receipt.blockNumber&&envelope.blockHash===receipt.blockHash&&
   envelope.transactionIndex===receipt.transactionIndex&&address(envelope.from)&&(envelope.to===null||address(envelope.to))&&
   anchor.transactionHash===receipt.transactionHash&&anchor.blockNumber===receipt.blockNumber&&anchor.blockHash===receipt.blockHash&&anchor.transactionIndex===receipt.transactionIndex&&
   F.digest(receipt)===anchor.normalizedReceiptDigest&&legs.some(l=>l.log.logIndex===anchor.swapLogIndex&&l.log.address===anchor.poolAddress&&F.digest(l.log)===anchor.selectedSwapLogDigest),
   'E5C_RECEIPT_OR_ANCHOR_MISMATCH');
 const observations=T.observationsForReceipt(legs,receipt,context);
 const transferRows=[],otherLogs=[],malformedTransferLogs=[],balances=new Map();let last=-1;
 function add(token,account,incoming,amount){
  const k=token+':'+account;if(!balances.has(k))balances.set(k,{tokenAddress:token,address:account,incoming:0n,outgoing:0n});
  const r=balances.get(k);r[incoming?'incoming':'outgoing']+=amount;
 }
 for(const l of receipt.logs){
  need(int(l.logIndex)&&l.logIndex>last,'E5C_LOG_ORDER_INVALID');last=l.logIndex;
  const t=T.transferShape(l);
  if(!t||t.malformed){
   const ref={logIndex:l.logIndex,emitter:l.address,topic0:l.topics[0]??null,normalizedLogDigest:F.digest(l)};
   (t?.malformed?malformedTransferLogs:otherLogs).push(ref);continue;
  }
  transferRows.push(t);
  const amount=BigInt(t.amountRaw);add(t.tokenAddress,t.from,false,amount);add(t.tokenAddress,t.to,true,amount);
 }
 const net=[...balances.values()].sort((a,b)=>a.tokenAddress.localeCompare(b.tokenAddress)||a.address.localeCompare(b.address)).map(x=>({
  tokenAddress:x.tokenAddress,address:x.address,incomingRaw:x.incoming.toString(),outgoingRaw:x.outgoing.toString(),netRaw:(x.incoming-x.outgoing).toString(),zeroAddress:x.address===ZERO,
  equalsEnvelopeFrom:x.address===envelope.from,equalsEnvelopeTo:x.address===envelope.to}));
 const targetLegs=observations.map(o=>{
  const d=o.poolDirection;
  const unique=o.observationClass==='EXACT_UNIQUE_POOL_TRANSFER_PAIR';
  const input=unique?o.inputTransferObservations[0]:null,output=unique?o.outputTransferObservations[0]:null;
  return {...o,e5aOriginatorEvidenceAvailable:o.originatorEvidenceAvailable,originatorEvidenceAvailable:true,originatorEvidenceIsCorroboratedEnvelopeFieldOnly:true,observedUniquePoolPayerAddress:input?.from??null,observedUniquePoolRecipientAddress:output?.to??null,
   observedPoolPayerEqualsEnvelopeFrom:input?input.from===envelope.from:null,observedPoolRecipientEqualsEnvelopeFrom:output?output.to===envelope.from:null,
   observedPoolPayerEqualsEnvelopeTo:input?input.from===envelope.to:null,observedPoolRecipientEqualsEnvelopeTo:output?output.to===envelope.to:null,
   inputLogBeforeSwap:input?input.logIndex<o.logIndex:null,outputLogBeforeSwap:output?output.logIndex<o.logIndex:null,
   inputTokenNetPositiveAddresses:d?net.filter(x=>x.tokenAddress===d.tokenIn&&BigInt(x.netRaw)>0n).map(x=>x.address):[],
   outputTokenNetPositiveAddresses:d?net.filter(x=>x.tokenAddress===d.tokenOut&&BigInt(x.netRaw)>0n).map(x=>x.address):[],
   outputTokenNetNegativeAddresses:d?net.filter(x=>x.tokenAddress===d.tokenOut&&BigInt(x.netRaw)<0n).map(x=>x.address):[],
   finalEconomicRecipientAddress:null,economicPayerAddress:null};
 });
 return {schema:'weaver-bd07-e5c-two-transaction-log-flow/v1',scopeChainId:1,transactionHash:receipt.transactionHash,
  blockNumber:receipt.blockNumber,blockHash:receipt.blockHash,transactionIndex:receipt.transactionIndex,receiptDigest:F.digest(receipt),
  envelopeDigest:envelope.envelopeDigest,transactionOriginatorField:envelope.from,transactionDestinationField:envelope.to,
  transactionValueWeiField:envelope.value,inputDigest:envelope.inputSha256,inputSelector:envelope.inputSelector,
  receiptLogCount:receipt.logs.length,transferRows,malformedTransferLogs,otherLogs,netTransferLogAmounts:net,targetLegs,
  logShapeOnly:true,netAmountsAreNotBalanceDeltas:true,nativeTransferAndGasUnknown:true,internalCallGraphUnknown:true,accountOwnershipUnknown:true,
  tokenSemanticsAndDecimalsUnknown:true,signatureNotReconstructed:true,economicBuyerClass:'UNRESOLVED',economicBuyerAddress:null,economicBuyerAccepted:false,outcomeResolved:false};
}
async function audit(root){
 const {a,r}=acceptedEvidence(),anchors=await B.verifyArchiveAnchors(root);
 need(anchors.anchorDigest===a.archivePrerequisite.anchorDigest,'E5C_ANCHOR_REVERIFICATION_MISMATCH');
 const {p,reader}=R.openCapture(root),m=reader.manifest,pools=new Map(),legs=new Map(B.P.anchors.map(x=>[x.transactionHash,[]])),headers=new Map(),receipts=new Map(),bulkFrames=new Map();
 const ref=d=>({seq:d.seq,rawSha256:d.rawSha256,compressedSha256:d.compressedSha256});
 for await(const f of reader.frames()){
  need(f.outcome==='success'&&f.httpStatus===200,'E5C_ARCHIVE_FRAME_FAILURE');
  const descriptor=ref(m.frames[f.seq-1]);
  if(f.method==='eth_getLogs'){
   const topic=f.params[0].topics[0],v=[E.TOPIC.v2Created,E.TOPIC.v2Swap].includes(topic)?'v2':'v3';
   for(const raw of f.result){
    const l=E.normalizedLog(raw);
    if([E.TOPIC.v2Created,E.TOPIC.v3Created].includes(topic)){const pool=E.poolFrom(l,v);need(!pools.has(pool.poolAddress)&&pools.size<48,'E5C_POOL_REGISTRY_MISMATCH');pools.set(pool.poolAddress,pool);}
    else if(legs.has(l.transactionHash)){
     const pool=pools.get(l.address),ls=legs.get(l.transactionHash);need(pool&&ls.length<128&&!ls.some(x=>x.log.logIndex===l.logIndex),'E5C_INVALID_TARGET_LOG');
     ls.push({row:E.swapFrom(l,pool),log:l,pool,rootFrame:descriptor});
    }
   }
  }else if(f.method==='eth_getBlockByNumber'&&f.role==='primary'&&f.params[0]!=='finalized'){
   const n=Number(BigInt(f.params[0]));if(B.P.anchors.some(x=>x.blockNumber===n)){
    need(!headers.has(n),'E5C_DUPLICATE_HEADER');headers.set(n,{h:E.header(f.result,n),timestamp:Number(BigInt(f.result.timestamp)),ref:descriptor});
   }
  }else if(f.method==='eth_getBlockReceipts'){
   const n=Number(BigInt(f.params[0]));if(B.P.anchors.some(x=>x.blockNumber===n)){
    const h=headers.get(n);need(h&&!bulkFrames.has(n),'E5C_DUPLICATE_OR_MISSING_BULK_HEADER');bulkFrames.set(n,descriptor);
    for(const receipt of E.blockReceipts(f.result,h.h))if(legs.has(receipt.transactionHash)){need(!receipts.has(receipt.transactionHash),'E5C_DUPLICATE_RECEIPT');receipts.set(receipt.transactionHash,receipt);}
   }
  }
 }
 const rows=B.P.anchors.map((anchor,i)=>{
  const first=r.attempts[i*2].sanitizedEnvelope,second=r.attempts[i*2+1].sanitizedEnvelope;
  need(eq(first,second)&&first.envelopeDigest===r.pairs[i].envelopeDigest&&first.hash===anchor.transactionHash,'E5C_ENVELOPE_DISAGREEMENT');
  const h=headers.get(anchor.blockNumber),receipt=receipts.get(anchor.transactionHash);
  need(h&&receipt&&eq(h.ref,anchor.primaryHeaderFrame)&&eq(bulkFrames.get(anchor.blockNumber),anchor.independentBulkReceiptFrame),'E5C_FRAME_PROVENANCE_MISMATCH');
  return flowForReceipt({receipt,legs:legs.get(anchor.transactionHash),anchor,envelope:first,context:{blockTimestampUnixSec:h.timestamp,captureManifestDigest:p.manifestDigest,bulkFrame:bulkFrames.get(anchor.blockNumber),headerFrame:h.ref}});
 });
 return {schema:'weaver-bd07-e5c-offline-two-transaction-audit/v1',sampleTransactions:2,scope:'two deterministic E5b anchors only',sourceE5bAcceptanceSha256:RECEIPT_SHA,sourceE4CaptureManifestDigest:p.manifestDigest,
  rows,rowsDigest:F.digest(rows),newLiveCalls:0,economicBuyerAccepted:false,originalFullProofAccepted:false,originalStageAccepted:false,independentLiveMultiReplayVerified:false,predictiveValidationAccepted:false};
}
if(require.main===module){const [root]=process.argv.slice(2);if(!root||process.argv.length!==3){console.error('Usage: buyer-two-transaction-flow-v1.js <exact extracted E4 archive>');process.exitCode=1;}else audit(root).then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(e.code||'E5C_AUDIT_FAILED');process.exitCode=1;});}
module.exports={flowForReceipt,audit,acceptedEvidence};
