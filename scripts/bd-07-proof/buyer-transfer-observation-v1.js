'use strict';
// E5a offline observational audit only. No network, provider credentials,
// buyer assignment, outcome computation, or production engine dependency.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const E=require('./capture-replay-v1'),F=require('./capture-frame-store-v1'),R=require('./capture-framed-live-v1');
const ACCEPTED_RECEIPT_SHA='512682fd0a33c844a1701b71fdc85078516ff54bedbaa80559d9291aaa0af9c9';
const RECEIPT=path.resolve(__dirname,'../../docs/bd-07-proof/e4-scoped-evidence/run-52180011204/owner-accepted-receipt.json');
const TRANSFER='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',ZERO='0x'+'0'.repeat(40);
const CAP=Object.freeze({pools:48,swaps:7636,swapTxs:7035,headers:870,bulkBlocks:868,headerTransactions:200000,transferCandidatesPerSide:128,rowBytes:128*1024,outputBytes:32*1024*1024});
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),eq=(a,b)=>F.digest(a)===F.digest(b);
const need=(ok,code)=>{if(!ok)throw Object.assign(new Error(code),{code});};
const eid=l=>[1,l.transactionHash,l.logIndex].join(':');
const order=(a,b)=>a.blockNumber-b.blockNumber||a.transactionIndex-b.transactionIndex||a.logIndex-b.logIndex||a.transactionHash.localeCompare(b.transactionHash);
const address=x=>typeof x==='string'&&/^0x[0-9a-f]{40}$/.test(x),padded=x=>typeof x==='string'&&/^0x0{24}[0-9a-f]{40}$/.test(x);
function direction(row){
 need(address(row.token0)&&address(row.token1)&&row.token0!==row.token1,'INVALID_POOL_TOKEN_IDENTITY');
 if(row.protocolVersion==='v2'){
  const a=BigInt(row.amount0In),b=BigInt(row.amount1In),c=BigInt(row.amount0Out),d=BigInt(row.amount1Out);
  need([a,b,c,d].every(x=>x>=0n),'INVALID_V2_AMOUNTS');
  if(a>0n&&b===0n&&c===0n&&d>0n)return {tokenIn:row.token0,tokenOut:row.token1,amountInRaw:a.toString(),amountOutRaw:d.toString()};
  if(b>0n&&a===0n&&d===0n&&c>0n)return {tokenIn:row.token1,tokenOut:row.token0,amountInRaw:b.toString(),amountOutRaw:c.toString()};
 }else if(row.protocolVersion==='v3'){
  const a=BigInt(row.amount0),b=BigInt(row.amount1);
  if(a>0n&&b<0n)return {tokenIn:row.token0,tokenOut:row.token1,amountInRaw:a.toString(),amountOutRaw:(-b).toString()};
  if(b>0n&&a<0n)return {tokenIn:row.token1,tokenOut:row.token0,amountInRaw:b.toString(),amountOutRaw:(-a).toString()};
 }else need(false,'INVALID_SWAP_PROTOCOL');
 return null;
}
function transferShape(l){
 if(l.topics[0]!==TRANSFER)return null;
 if(l.topics.length!==3||!padded(l.topics[1])||!padded(l.topics[2])||!/^0x[0-9a-f]{64}$/.test(l.data))return {malformed:true,tokenAddress:l.address};
 return {eventId:eid(l),tokenAddress:l.address,from:'0x'+l.topics[1].slice(-40),to:'0x'+l.topics[2].slice(-40),amountRaw:BigInt(l.data).toString(),
  logIndex:l.logIndex,normalizedLogDigest:F.digest(l)};
}
function observationsForReceipt(legs,receipt,context){
 need(Array.isArray(legs)&&legs.length>0&&receipt.status==='0x1'&&Number.isSafeInteger(context.blockTimestampUnixSec),'RECEIPT_OBSERVATION_INVALID');
 const logs=receipt.logs,ids=new Map(),observed=[],malformedByToken=new Map();
 for(const l of logs){
  const id=eid(l);need(l.transactionHash===receipt.transactionHash&&l.blockNumber===receipt.blockNumber&&l.blockHash===receipt.blockHash&&l.transactionIndex===receipt.transactionIndex&&!ids.has(id),'RECEIPT_LOG_IDENTITY_INVALID');
  ids.set(id,l);const t=transferShape(l);
  if(t?.malformed)malformedByToken.set(t.tokenAddress,(malformedByToken.get(t.tokenAddress)||0)+1);
  else if(t)observed.push(t);
 }
 const signatureCount=logs.filter(l=>[E.TOPIC.v2Swap,E.TOPIC.v3Swap].includes(l.topics[0])).length;
 const usage=new Map(),pre=[],seen=new Set();
 for(const leg of [...legs].sort((a,b)=>order(a.row,b.row))){
  const {row,log,pool,rootFrame}=leg,id=eid(log);
  need(!seen.has(id)&&ids.has(id)&&eq(log,ids.get(id))&&pool&&eq(row,E.swapFrom(log,pool))&&row.transactionHash===receipt.transactionHash&&row.blockNumber===receipt.blockNumber&&row.transactionIndex===receipt.transactionIndex&&row.logIndex===log.logIndex&&row.poolAddress===log.address,'TARGET_SWAP_RECEIPT_MISMATCH');seen.add(id);
  const d=direction(row);
  const ins=d?observed.filter(t=>t.tokenAddress===d.tokenIn&&t.to===row.poolAddress):[];
  const outs=d?observed.filter(t=>t.tokenAddress===d.tokenOut&&t.from===row.poolAddress):[];
  need(ins.length<=CAP.transferCandidatesPerSide&&outs.length<=CAP.transferCandidatesPerSide,'OBSERVATION_CANDIDATE_LIMIT');
  for(const t of [...ins,...outs])usage.set(t.eventId,(usage.get(t.eventId)||0)+1);
  pre.push({leg,id,d,ins,outs});
 }
 return pre.map(({leg,id,d,ins,outs})=>{
  const {row,log,rootFrame}=leg;
  const annotate=(xs,n)=>xs.map(t=>({...t,exactRawAmount:t.amountRaw===n,sharedAcrossTargetLegs:usage.get(t.eventId)>1,zeroEndpoint:t.from===ZERO||t.to===ZERO}));
  const input=annotate(ins,d?.amountInRaw),output=annotate(outs,d?.amountOutRaw);
  const malformedRelevant=d?(malformedByToken.get(d.tokenIn)||0)+(malformedByToken.get(d.tokenOut)||0):0;
  let observation='EXACT_UNIQUE_POOL_TRANSFER_PAIR';
  if(!d)observation='NO_SIMPLE_DIRECTIONAL_POOL_FLOW';
  else if(malformedRelevant)observation='NONSTANDARD_RELEVANT_TRANSFER_SHAPE';
  else if(!input.length||!output.length)observation='MISSING_POOL_TRANSFER_OBSERVATION';
  else if(input.length!==1||output.length!==1)observation='AMBIGUOUS_POOL_TRANSFER_OBSERVATION';
  else if(!input[0].exactRawAmount||!output[0].exactRawAmount)observation='RAW_AMOUNT_MISMATCH';
  else if(input[0].sharedAcrossTargetLegs||output[0].sharedAcrossTargetLegs)observation='SHARED_TRANSFER_ACROSS_TARGET_LEGS';
  else if(input[0].zeroEndpoint||output[0].zeroEndpoint)observation='ZERO_ENDPOINT_OBSERVATION';
  return {schema:'weaver-bd07-buyer-transfer-observation/v1',chainId:1,eventId:id,blockNumber:row.blockNumber,blockHash:row.blockHash,
   blockTimestampUnixSec:context.blockTimestampUnixSec,transactionHash:row.transactionHash,transactionIndex:row.transactionIndex,logIndex:row.logIndex,
   protocolVersion:row.protocolVersion,poolAddress:row.poolAddress,token0:row.token0,token1:row.token1,
   swapEventSender:row.sender,swapEventRecipient:row.recipient,poolDirection:d,observationClass:observation,
   targetSwapCountInTransaction:legs.length,swapSignatureLogCountInTransaction:signatureCount,malformedRelevantTransferCount:malformedRelevant,
   inputTransferObservations:input,outputTransferObservations:output,
   swapEventSenderEqualsUniqueInputTransferFrom:input.length===1?row.sender===input[0].from:null,
   swapEventRecipientEqualsUniqueOutputTransferTo:output.length===1?row.recipient===output[0].to:null,
   evidence:{captureManifestDigest:context.captureManifestDigest,rootFrame,rootLogDigest:F.digest(log),independentBulkFrame:context.bulkFrame,primaryHeaderFrame:context.headerFrame,
    receiptTransactionHash:receipt.transactionHash,receiptLogCount:logs.length,normalizedReceiptDigest:F.digest(receipt),
    transferLogObservationOnly:true},
   originatorEvidenceAvailable:false,callGraphEvidenceAvailable:false,accountTypeEvidenceAvailable:false,economicOwnershipEvidenceAvailable:false,
   economicBuyerClass:'UNRESOLVED',economicBuyerAddress:null,economicBuyerAccepted:false,outcomeResolved:false};
 });
}
function frameRef(d){return {seq:d.seq,rawSha256:d.rawSha256,compressedSha256:d.compressedSha256};}
function acceptedReceipt(){
 const raw=fs.readFileSync(RECEIPT);need(sha(raw)===ACCEPTED_RECEIPT_SHA,'SCOPED_ACCEPTANCE_RECEIPT_MISMATCH');const a=JSON.parse(raw);
 need(a.scopedE4Acceptance===true&&a.originalFullProofAccepted===false&&a.originalStageAccepted===false&&a.liveCaptureAccepted===false&&a.economicBuyerAttributionAccepted===false&&eq(a.scope,{chainId:1,fromBlock:20000000,toBlock:20000999}),'SCOPED_ACCEPTANCE_INVALID');
 return a;
}
async function auditArchive(root,outputFile){
 const accept=acceptedReceipt(),{p,reader}=R.openCapture(root),m=reader.manifest;
 need(p.sourceSha===accept.workflow.sourceSha&&p.evidenceMode==='guarded-network'&&!p.fixtureOnly&&p.manifestDigest===accept.captureManifestDigest&&m.manifestDigest===accept.frameStoreManifestDigest&&m.frameChainDigest===accept.frameChainDigest&&Object.entries(p.semantic.counts).every(([k,v])=>accept.counts[k]===v)&&Object.entries(accept.canonicalDigests).every(([k,v])=>p.semantic[k]===v),'UNAPPROVED_ARCHIVE');
 need(!fs.existsSync(outputFile)&&!fs.existsSync(outputFile+'.partial'),'OBSERVATION_OUTPUT_EXISTS');
 const pools=new Map(),roots=new Map(),byTx=new Map(),headers=new Map(),bulk=new Set(),seenSwaps=new Set(),hash=crypto.createHash('sha256');
 const counts={},protocol={},denominator={allSwapEvents:0,distinctSwapTransactions:0,allUnresolved:0};
 let headerTx=0,outputBytes=0,last=null,fd=fs.openSync(outputFile+'.partial','wx',0o600),closed=false;
 try{
  for await(const a of reader.frames()){
   const d=m.frames[a.seq-1],ref=frameRef(d);need(a.outcome==='success'&&a.httpStatus===200,'UNSUCCESSFUL_CAPTURE_FRAME');
   if(a.method==='eth_getLogs'){
    const topic=a.params[0].topics[0],version=[E.TOPIC.v2Created,E.TOPIC.v2Swap].includes(topic)?'v2':'v3';
    for(const raw of a.result){
     const l=E.normalizedLog(raw),id=eid(l);
     if([E.TOPIC.v2Created,E.TOPIC.v3Created].includes(topic)){
      const pool=E.poolFrom(l,version);need(!pools.has(pool.poolAddress)&&pools.size<CAP.pools,'POOL_REGISTRY_LIMIT');pools.set(pool.poolAddress,pool);
     }else{
      need(!roots.has(id)&&roots.size<CAP.swaps&&pools.has(l.address),'SWAP_ROOT_LIMIT_OR_DUPLICATE');
      const pool=pools.get(l.address),row=E.swapFrom(l,pool),leg={row,log:l,pool,rootFrame:ref};roots.set(id,leg);
      if(!byTx.has(row.transactionHash)){need(byTx.size<CAP.swapTxs,'SWAP_TX_LIMIT');byTx.set(row.transactionHash,[]);}
      byTx.get(row.transactionHash).push(leg);
     }
    }
   }else if(a.role==='primary'&&a.method==='eth_getBlockByNumber'&&a.params[0]!=='finalized'){
    const h=E.header(a.result,Number(BigInt(a.params[0]))),timestamp=Number(BigInt(a.result.timestamp));
    need(Number.isSafeInteger(timestamp)&&timestamp>0&&!headers.has(h.number)&&headers.size<CAP.headers,'HEADER_LIMIT_OR_TIMESTAMP');
    headerTx+=h.transactions.length;need(headerTx<=CAP.headerTransactions,'HEADER_TX_LIMIT');headers.set(h.number,{h,timestamp,ref});
   }else if(a.role==='independent'&&a.method==='eth_getBlockReceipts'){
    const n=Number(BigInt(a.params[0])),header=headers.get(n);need(header&&!bulk.has(n)&&bulk.size<CAP.bulkBlocks,'BULK_HEADER_OR_LIMIT');bulk.add(n);
    for(const receipt of E.blockReceipts(a.result,header.h)){
     // All target signature logs in this independent block must remain in the
     // accepted root set. Unrelated receipts never become candidate buys.
     for(const l of receipt.logs){const pool=pools.get(l.address);if(pool&&l.topics[0]===E.TOPIC[pool.protocolVersion+'Swap'])need(roots.has(eid(l)),'UNEXPECTED_INDEPENDENT_TARGET_SWAP');}
     const legs=byTx.get(receipt.transactionHash);if(!legs)continue;
     need(legs.every(x=>!seenSwaps.has(eid(x.log))),'DUPLICATE_TARGET_RECEIPT');
     const rows=observationsForReceipt(legs,receipt,{blockTimestampUnixSec:header.timestamp,captureManifestDigest:p.manifestDigest,bulkFrame:ref,headerFrame:header.ref});
     denominator.distinctSwapTransactions++;
     for(const row of rows){
      need(!seenSwaps.has(row.eventId)&&(!last||order(last,row)<0)&&row.economicBuyerClass==='UNRESOLVED'&&row.economicBuyerAddress===null,'OBSERVATION_ORDER_OR_IDENTITY');
      seenSwaps.add(row.eventId);last=row;denominator.allSwapEvents++;denominator.allUnresolved++;
      counts[row.observationClass]=(counts[row.observationClass]||0)+1;
      protocol[row.protocolVersion]=(protocol[row.protocolVersion]||0)+1;
      const buf=Buffer.from(F.canonical(row)+'\n');
      need(buf.length<=CAP.rowBytes&&outputBytes+buf.length<=CAP.outputBytes,'OBSERVATION_OUTPUT_LIMIT');
      fs.writeFileSync(fd,buf);hash.update(buf);outputBytes+=buf.length;
     }
    }
   }
  }
  need(pools.size===CAP.pools&&roots.size===CAP.swaps&&byTx.size===CAP.swapTxs&&headers.size===CAP.headers&&bulk.size===CAP.bulkBlocks&&seenSwaps.size===CAP.swaps&&
   denominator.allSwapEvents===CAP.swaps&&denominator.distinctSwapTransactions===CAP.swapTxs&&denominator.allUnresolved===CAP.swaps&&protocol.v2===7212&&protocol.v3===424,'OBSERVATION_COVERAGE_INCOMPLETE');
  fs.fsyncSync(fd);fs.closeSync(fd);closed=true;fs.renameSync(outputFile+'.partial',outputFile);
  const dirfd=fs.openSync(path.dirname(path.resolve(outputFile)),'r');try{fs.fsyncSync(dirfd);}finally{fs.closeSync(dirfd);}
  return {schema:'weaver-bd07-buyer-transfer-observation-audit/v1',scope:p.scope,acceptedE4ReceiptSha256:ACCEPTED_RECEIPT_SHA,captureManifestDigest:p.manifestDigest,frameStoreManifestDigest:m.manifestDigest,
   evidenceMode:'accepted-bounded-archive-offline-observation-only',counts,protocol,denominator,economicBuyerLabels:{DIRECT_ORIGINATOR:0,TRACED_ECONOMIC_RECIPIENT:0,INTERMEDIARY:0,UNRESOLVED:denominator.allUnresolved},
   economicBuyerAccepted:false,originalFullProofAccepted:false,originalStageAccepted:false,independentLiveMultiReplayVerified:false,predictiveValidationAccepted:false,
   allTransferObservationsAreLogShapeOnly:true,allOutcomeLabelsUnresolved:true,outputBytes,outputSha256:hash.digest('hex'),headerTransactionsObserved:headerTx,newLiveCalls:0};
 }finally{if(!closed)fs.closeSync(fd);if(fs.existsSync(outputFile+'.partial'))fs.unlinkSync(outputFile+'.partial');}
}
if(require.main===module){
 const [root,out]=process.argv.slice(2);if(!root||!out||process.argv.length!==4){console.error('Usage: buyer-transfer-observation-v1.js <exact extracted E4 archive> <new JSONL output>');process.exitCode=1;}
 else auditArchive(root,out).then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(e.code||'OBSERVATION_AUDIT_FAILED');process.exitCode=1;});
}
module.exports={TRANSFER,CAP,direction,transferShape,observationsForReceipt,auditArchive};
