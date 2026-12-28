'use strict';
// E5d offline ABI study. Known event topics are not emitter identity;
// canonical WETH deployment and E4 factory-anchored pools are the only admitted emitters.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const E=require('./capture-replay-v1'),F=require('./capture-frame-store-v1'),R=require('./capture-framed-live-v1'),B=require('./buyer-envelope-capability-v1'),T=require('./buyer-transfer-observation-v1');
const RECEIPT_SHA='258edb657d179c856fb5a4de705723d632fe9826f963b6e37bcb3d2731f898c2';
const RECEIPT=path.resolve(__dirname,'../../docs/bd-07-proof/e5c-two-transaction-flow/exact-two-transaction-audit-receipt.json');
const WETH='0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2';
const TOPIC=Object.freeze({deposit:'0xe1fffcc4923d04b559f4d29a8bfc6cda04eb5b0d3c460751c2402c5c5cc9109c',withdrawal:'0x7fcf532c15f0a6db0bd6d0e038bea71d30d808c7d98cb3bf7268a95bf5081b65',sync:'0x1c411e9a96e071241c2f21f7726b17ae89e3cab4c78be50e062b03a9fffbbad1',v2Swap:E.TOPIC.v2Swap,v3Swap:E.TOPIC.v3Swap});
const SOURCE=Object.freeze({
 weth:'canonical-weth@0dd1ea3e295eef916d0c6223ec63141137d22d67:contracts/WETH9.sol',
 v2:'Uniswap/v2-core@6a9e7c97860676e0992f22a49665760444c1cdf5:contracts/interfaces/IUniswapV2Pair.sol',
 v3:'Uniswap/v3-core@5ea68a77cb541c6b3812df783be71ba8c081e25f:contracts/interfaces/pool/IUniswapV3PoolEvents.sol'});
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),eq=(a,b)=>F.digest(a)===F.digest(b);
const need=(ok,code)=>{if(!ok)throw Object.assign(new Error(code),{code});};
const padded=x=>typeof x==='string'&&/^0x0{24}[0-9a-f]{40}$/.test(x);
const words=(data,n)=>typeof data==='string'&&new RegExp('^0x[0-9a-f]{'+(64*n)+'}$').test(data);
const u=(d,i)=>BigInt('0x'+d.slice(2+i*64,2+(i+1)*64));
function decode(l,pools){
 const topic=l.topics[0],base={logIndex:l.logIndex,emitter:l.address,topic0:topic??null,normalizedLogDigest:F.digest(l)};
 const unknown=reason=>({...base,status:'UNRESOLVED_EVENT',reason});
 if([TOPIC.deposit,TOPIC.withdrawal].includes(topic)){
  if(l.address!==WETH)return unknown('WETH_SIGNATURE_WITH_WRONG_EMITTER');
  need(l.topics.length===2&&padded(l.topics[1])&&words(l.data,1),'E5D_WETH_ABI_INVALID');
  return {...base,status:'DECODED_EVENT',event:topic===TOPIC.deposit?'WETH_DEPOSIT':'WETH_WITHDRAWAL',account:'0x'+l.topics[1].slice(-40),amountRaw:u(l.data,0).toString(),
   schemaSource:SOURCE.weth,identityBasis:'Ethereum-mainnet canonical WETH9 verified source and deployment address; historical code not re-read'};
 }
 if([TOPIC.sync,TOPIC.v2Swap,TOPIC.v3Swap].includes(topic)){
  const p=pools.get(l.address),version=topic===TOPIC.v3Swap?'v3':'v2';
  if(!p||p.protocolVersion!==version||p.chainId!==1||p.factoryAddress!==E.PLAN.factories[version]||l.blockNumber<p.creationBlock)return unknown('POOL_SIGNATURE_WITHOUT_MATCHING_FACTORY_ANCHOR');
  const source=SOURCE[version],identityBasis='E4 retained canonical factory creation and receipt provenance';
  if(topic===TOPIC.sync){
   need(l.topics.length===1&&words(l.data,2)&&u(l.data,0)<(1n<<112n)&&u(l.data,1)<(1n<<112n),'E5D_SYNC_ABI_INVALID');
   return {...base,status:'DECODED_EVENT',event:'V2_SYNC',reserve0Raw:u(l.data,0).toString(),reserve1Raw:u(l.data,1).toString(),schemaSource:source,identityBasis};
  }
  const row=E.swapFrom(l,p);if(version==='v3')need(u(l.data,2)<(1n<<160n)&&u(l.data,3)<(1n<<128n),'E5D_V3_ABI_INVALID');
  const fields=version==='v2'?{amount0In:row.amount0In,amount1In:row.amount1In,amount0Out:row.amount0Out,amount1Out:row.amount1Out}:{amount0:row.amount0,amount1:row.amount1,sqrtPriceX96:row.sqrtPriceX96,liquidity:row.liquidity,tick:row.tick};
  return {...base,status:'DECODED_EVENT',event:version==='v2'?'V2_SWAP':'V3_SWAP',sender:row.sender,recipient:row.recipient,asset0:p.token0,asset1:p.token1,...fields,schemaSource:source,identityBasis};
 }
 return unknown('NO_VERIFIED_EVENT_SCHEMA_AND_EMITTER_IDENTITY');
}
function reconcile(receipt,row,pools){
 need(receipt.status==='0x1'&&receipt.transactionHash===row.transactionHash&&receipt.blockNumber===row.blockNumber&&receipt.transactionIndex===row.transactionIndex&&F.digest(receipt)===row.receiptDigest&&receipt.logs.length===row.receiptLogCount&&receipt.logs.length<=4096,'E5D_RECEIPT_IDENTITY_INVALID');
 const transfers=[],events=[],malformed=[];let last=-1;
 for(const l of receipt.logs){
  need(l.logIndex>last&&l.transactionHash===receipt.transactionHash&&l.blockHash===receipt.blockHash&&l.transactionIndex===receipt.transactionIndex,'E5D_LOG_IDENTITY_INVALID');last=l.logIndex;
  const t=T.transferShape(l);
  if(t&&!t.malformed)transfers.push(t);
  else if(t?.malformed)malformed.push({logIndex:l.logIndex,emitter:l.address,normalizedLogDigest:F.digest(l)});
  else events.push(decode(l,pools));
 }
 need(eq(transfers,row.transferRows)&&malformed.length===row.malformedTransferLogs.length&&malformed.every((x,i)=>x.logIndex===row.malformedTransferLogs[i].logIndex&&x.normalizedLogDigest===row.malformedTransferLogs[i].normalizedLogDigest)&&events.length===row.otherLogs.length&&events.every((x,i)=>x.logIndex===row.otherLogs[i].logIndex&&x.normalizedLogDigest===row.otherLogs[i].normalizedLogDigest),'E5D_E5C_ROW_MISMATCH');
 const balance=new Map(),changes=[];
 const delta=(account,amount)=>balance.set(account,(balance.get(account)||0n)+amount);
 for(const t of transfers.filter(x=>x.tokenAddress===WETH)){const amt=BigInt(t.amountRaw);delta(t.from,-amt);delta(t.to,amt);changes.push({logIndex:t.logIndex,event:'WETH_TRANSFER',from:t.from,to:t.to,amountRaw:t.amountRaw,normalizedLogDigest:t.normalizedLogDigest});}
 for(const ev of events.filter(x=>x.event==='WETH_DEPOSIT'||x.event==='WETH_WITHDRAWAL')){
  const amount=BigInt(ev.amountRaw);delta(ev.account,ev.event==='WETH_DEPOSIT'?amount:-amount);changes.push(ev);
 }
 changes.sort((a,b)=>a.logIndex-b.logIndex);
 const destination=row.transactionDestinationField,origin=row.transactionOriginatorField;
 const wrapToDestination=events.filter(x=>x.event==='WETH_DEPOSIT'&&x.account===destination).reduce((s,x)=>s+BigInt(x.amountRaw),0n);
 const value=BigInt(row.transactionValueWeiField),nativeValueMinusDestinationDeposits=value-wrapToDestination;
 const decodedPoolSwaps=events.filter(x=>x.event==='V2_SWAP'||x.event==='V3_SWAP');
 need(decodedPoolSwaps.length===row.targetLegs.length,'E5D_TARGET_POOL_COVERAGE_MISMATCH');
 const targetFlow=row.targetLegs.map(l=>{
  const ev=decodedPoolSwaps.find(x=>x.logIndex===l.logIndex);need(ev&&ev.emitter===l.poolAddress,'E5D_TARGET_POOL_LOG_MISMATCH');
  const exactInput=l.observedUniquePoolPayerAddress&&l.inputTransferObservations.length===1?l.inputTransferObservations[0]:null;
  const matches=exactInput&&exactInput.tokenAddress===WETH?events.filter(x=>x.event==='WETH_DEPOSIT'&&x.account===exactInput.from&&x.amountRaw===exactInput.amountRaw&&x.logIndex<exactInput.logIndex):[];
  return {logIndex:l.logIndex,poolAddress:l.poolAddress,poolDirection:l.poolDirection,observedPoolPayer:l.observedUniquePoolPayerAddress,observedPoolRecipient:l.observedUniquePoolRecipientAddress,
   observedRecipientEqualsOriginator:l.observedPoolRecipientEqualsEnvelopeFrom,observedPayerEqualsDestination:l.observedPoolPayerEqualsEnvelopeTo,
   uniqueEqualAmountEarlierWethDeposit:matches.length===1?{logIndex:matches[0].logIndex,account:matches[0].account,amountRaw:matches[0].amountRaw,normalizedLogDigest:matches[0].normalizedLogDigest}:null,
   depositTransferMatchIsNotCausalProof:true,beneficiaryAddress:l.observedUniquePoolRecipientAddress,beneficiaryBasis:'observed pool output transfer only',economicBuyerClass:'UNRESOLVED',economicBuyerAddress:null};
 });
 return {schema:'weaver-bd07-e5d-verified-event-flow-row/v1',transactionHash:row.transactionHash,blockNumber:row.blockNumber,receiptDigest:row.receiptDigest,envelopeDigest:row.envelopeDigest,
  envelopeFrom:origin,envelopeTo:destination,transactionValueWei:row.transactionValueWeiField,receiptLogCount:receipt.logs.length,decodedEvents:events.filter(x=>x.status==='DECODED_EVENT'),unresolvedEvents:events.filter(x=>x.status==='UNRESOLVED_EVENT'),malformedTransferObservations:malformed,
  transferLogCount:transfers.length,targetFlow,wethEventChanges:changes,wethEventImpliedNet:[...balance.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([account,amount])=>({account,netRaw:amount.toString()})),
  totalDestinationDepositRaw:wrapToDestination.toString(),topLevelValueMinusDestinationDepositsWeiArithmeticOnly:nativeValueMinusDestinationDeposits.toString(),
  actualNativeNetUnknown:true,refundAndFeesUnknown:true,transactionBalanceDeltaUnverified:true,callGraphUnknown:true,economicOwnershipUnknown:true,economicBuyerClass:'UNRESOLVED',economicBuyerAddress:null,economicBuyerAccepted:false,outcomeResolved:false};
}
function loadE5c(file){
 const recBytes=fs.readFileSync(RECEIPT);need(sha(recBytes)===RECEIPT_SHA,'E5D_E5C_RECEIPT_MISMATCH');const rec=JSON.parse(recBytes);
 const bytes=fs.readFileSync(file);need(bytes.length===rec.exactAuditBytes&&sha(bytes)===rec.exactAuditSha256,'E5D_E5C_ARTIFACT_MISMATCH');const a=JSON.parse(bytes);
 need(a.rows.length===2&&a.rowsDigest===rec.rowsDigest&&F.digest(a.rows)===rec.rowsDigest&&!a.economicBuyerAccepted&&a.rows.every(x=>x.economicBuyerClass==='UNRESOLVED'),'E5D_E5C_SCOPE_MISMATCH');return a;
}
async function audit(root,e5cFile){
 const a=loadE5c(e5cFile),anchors=await B.verifyArchiveAnchors(root),{p,reader}=R.openCapture(root),m=reader.manifest,pools=new Map(),headers=new Map(),receipts=new Map();
 need(p.manifestDigest===a.sourceE4CaptureManifestDigest&&anchors.allImmutableFramesVerified===1756,'E5D_ARCHIVE_MISMATCH');
 for await(const f of reader.frames()){
  need(f.outcome==='success'&&f.httpStatus===200,'E5D_ARCHIVE_FRAME_INVALID');
  if(f.method==='eth_getLogs'&&[E.TOPIC.v2Created,E.TOPIC.v3Created].includes(f.params[0].topics[0])){
   const v=f.params[0].topics[0]===E.TOPIC.v2Created?'v2':'v3';
   for(const raw of f.result){const pool=E.poolFrom(E.normalizedLog(raw),v);need(!pools.has(pool.poolAddress)&&pools.size<48,'E5D_POOL_REGISTRY_INVALID');pools.set(pool.poolAddress,pool);}
  }
  if(f.role==='primary'&&f.method==='eth_getBlockByNumber'&&f.params[0]!=='finalized'){
   const n=Number(BigInt(f.params[0]));if(B.P.anchors.some(x=>x.blockNumber===n)){need(!headers.has(n),'E5D_DUPLICATE_HEADER');headers.set(n,E.header(f.result,n));}
  }
  if(f.role==='primary'&&f.method==='eth_getTransactionReceipt'){
   const anchor=B.P.anchors.find(x=>x.transactionHash===f.params[0]);if(anchor){
    need(f.seq===anchor.primarySelectedReceiptFrame.seq&&m.frames[f.seq-1].rawSha256===anchor.primarySelectedReceiptFrame.rawSha256&&!receipts.has(anchor.transactionHash),'E5D_SELECTED_RECEIPT_FRAME_INVALID');
    const receipt=E.normalizedReceipt(f.result,headers.get(anchor.blockNumber));need(F.digest(receipt)===anchor.normalizedReceiptDigest,'E5D_SELECTED_RECEIPT_INVALID');receipts.set(anchor.transactionHash,receipt);
   }
  }
 }
 need(pools.size===48&&receipts.size===2,'E5D_ARCHIVE_COVERAGE_MISMATCH');
 const rows=a.rows.map(row=>reconcile(receipts.get(row.transactionHash),row,pools));
 return {schema:'weaver-bd07-e5d-verified-event-flow-audit/v1',sourceE5cReceiptSha256:RECEIPT_SHA,sourceE5cRowsDigest:a.rowsDigest,sourceE4CaptureManifestDigest:p.manifestDigest,anchorDigest:anchors.anchorDigest,rows,rowsDigest:F.digest(rows),sampleTransactions:2,newLiveCalls:0,actualNativeNetUnknown:true,economicBuyerAccepted:false,originalFullProofAccepted:false,originalStageAccepted:false,independentLiveMultiReplayVerified:false,predictiveValidationAccepted:false};
}
if(require.main===module){const [root,file]=process.argv.slice(2);if(!root||!file||process.argv.length!==4){console.error('Usage: buyer-verified-event-flow-v1.js <exact E4 archive> <exact E5c row report>');process.exitCode=1;}else audit(root,file).then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(e.code||'E5D_AUDIT_FAILED');process.exitCode=1;});}
module.exports={WETH,TOPIC,decode,reconcile,audit,loadE5c};
