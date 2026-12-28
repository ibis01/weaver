'use strict';
const assert=require('node:assert/strict'),{test:nodeTest}=require('node:test'),E=require('../../scripts/bd-07-proof/capture-replay-v1'),O=require('../../scripts/bd-07-proof/buyer-transfer-observation-v1'),F=require('../../scripts/bd-07-proof/capture-frame-store-v1'),C=require('../../scripts/bd-07-proof/buyer-two-transaction-flow-v1');
const test=(n,f)=>typeof global.it==='function'?global.it(n,f):nodeTest(n,f);
const W=x=>BigInt.asUintN(256,BigInt(x)).toString(16).padStart(64,'0'),H=x=>'0x'+W(x),A=x=>'0x'+BigInt(x).toString(16).padStart(40,'0'),q=x=>'0x'+x.toString(16);
const n=20000040,tx=H(5),block=H(6),payer=A(1),route=A(2),recipient=A(3),pool=A(4),t0=A(5),t1=A(6),zero=A(0);
const p={poolAddress:pool,token0:t0,token1:t1,protocolVersion:'v2',creationBlock:n-1,factoryAddress:E.PLAN.factories.v2};
const frame={seq:1,rawSha256:'a'.repeat(64),compressedSha256:'b'.repeat(64)},context={blockTimestampUnixSec:1700000000,captureManifestDigest:'c'.repeat(64),bulkFrame:frame,headerFrame:frame};
const log=(address,i,topics,data)=>({address,blockNumber:q(n),blockHash:block,transactionHash:tx,transactionIndex:'0x0',logIndex:q(i),topics,data:'0x'+data,removed:false});
const transfer=(token,i,from,to,amt)=>log(token,i,[O.TRANSFER,H(BigInt(from)),H(BigInt(to))],W(amt));
const swap=log(pool,3,[E.TOPIC.v2Swap,H(BigInt(route)),H(BigInt(route))],W(5)+W(0)+W(0)+W(7));
function fixture(extra=[],inputFrom=payer,outputTo=route){
 const l=E.normalizedLog(swap),legs=[{row:E.swapFrom(l,p),log:l,pool:p,rootFrame:frame}];
 const receipt=E.normalizedReceipt({transactionHash:tx,transactionIndex:'0x0',blockNumber:q(n),blockHash:block,status:'0x1',
  logs:[transfer(t0,0,inputFrom,pool,5),transfer(t1,1,pool,outputTo,7),swap,...extra]},{number:n,hash:block,transactions:[tx]});
 const anchor={transactionHash:tx,blockNumber:n,blockHash:block,transactionIndex:0,swapLogIndex:3,poolAddress:pool,normalizedReceiptDigest:F.digest(receipt),selectedSwapLogDigest:F.digest(l)};
 const envelope={hash:tx,blockNumber:n,blockHash:block,transactionIndex:0,from:payer,to:route,value:'0',envelopeDigest:'a'.repeat(64),inputSha256:'b'.repeat(64),inputSelector:'0x12345678'};
 return {receipt,legs,anchor,envelope,context};
}
const run=x=>C.flowForReceipt(x),unknown=x=>{assert.equal(x.economicBuyerClass,'UNRESOLVED');assert.equal(x.economicBuyerAddress,null);assert.equal(x.economicBuyerAccepted,false);assert.equal(x.outcomeResolved,false);assert.equal(x.netAmountsAreNotBalanceDeltas,true);};
test('E5c routed receipt preserves exact pool-side flow and downstream log net, without economic identity',()=>{
 const x=run(fixture([transfer(t1,4,route,recipient,7)])),l=x.targetLegs[0];
 assert.equal(l.observedUniquePoolPayerAddress,payer);assert.equal(l.observedUniquePoolRecipientAddress,route);
 assert.equal(l.observedPoolPayerEqualsEnvelopeFrom,true);assert.equal(l.observedPoolRecipientEqualsEnvelopeTo,true);
 assert.equal(x.netTransferLogAmounts.find(r=>r.tokenAddress===t1&&r.address===route).netRaw,'0');
 assert.deepEqual(l.outputTokenNetPositiveAddresses,[recipient]);assert.equal(l.finalEconomicRecipientAddress,null);unknown(x);unknown({...l,netAmountsAreNotBalanceDeltas:true});
});
test('E5c direct-looking origin/destination match stays unresolved',()=>{
 const x=run(fixture([],payer,payer));assert.equal(x.targetLegs[0].observedPoolRecipientEqualsEnvelopeFrom,true);unknown(x);
});
test('E5c multiple pool transfers and split downstream paths never infer exclusive payer/recipient',()=>{
 const x=run(fixture([transfer(t0,2,route,pool,1),transfer(t1,4,route,recipient,3),transfer(t1,5,route,payer,4)]));
 assert.equal(x.targetLegs[0].observedUniquePoolPayerAddress,null);
 assert.deepEqual(x.targetLegs[0].outputTokenNetPositiveAddresses,[payer,recipient]);unknown(x);
});
test('E5c nonstandard transfer shape retained as unclassified, not balance observation',()=>{
 const x=run(fixture([log(t0,2,[O.TRANSFER,H(BigInt(payer)),H(BigInt(route)),H(1)],'')]));
 assert.equal(x.malformedTransferLogs.length,1);assert.equal(x.transferRows.length,2);assert.equal(x.targetLegs[0].observedUniquePoolPayerAddress,null);unknown(x);
});
test('E5c zero-address mint/burn and self transfers net without creating buyer evidence',()=>{
 const x=run(fixture([transfer(t1,4,zero,recipient,9),transfer(t1,5,recipient,recipient,3)]));
 assert.equal(x.netTransferLogAmounts.find(r=>r.tokenAddress===t1&&r.address===zero).netRaw,'-9');
 assert.equal(x.netTransferLogAmounts.find(r=>r.tokenAddress===t1&&r.address===recipient).netRaw,'9');unknown(x);
});
test('E5c refuses identity drift, missing root, changed receipt, duplicate/reordered logs',()=>{
 const x=fixture();assert.throws(()=>run({...x,envelope:{...x.envelope,hash:H(99)}}),/E5C_RECEIPT_OR_ANCHOR_MISMATCH/);
 assert.throws(()=>run({...x,anchor:{...x.anchor,swapLogIndex:8}}),/E5C_RECEIPT_OR_ANCHOR_MISMATCH/);
 assert.throws(()=>run({...x,receipt:{...x.receipt,logs:x.receipt.logs.slice(1)}}),/E5C_RECEIPT_OR_ANCHOR_MISMATCH/);
 const receipt={...x.receipt,logs:[...x.receipt.logs].reverse()};assert.throws(()=>run({...x,receipt,anchor:{...x.anchor,normalizedReceiptDigest:F.digest(receipt)}}),/E5C_LOG_ORDER_INVALID/);
 const dupe={...x.receipt,logs:[...x.receipt.logs,x.receipt.logs[0]]};assert.throws(()=>run({...x,receipt:dupe,anchor:{...x.anchor,normalizedReceiptDigest:F.digest(dupe)}}),/RECEIPT_LOG_IDENTITY_INVALID/);
});
test('E5c receipt bound fails closed rather than dropping evidence',()=>{const x=fixture();assert.throws(()=>run({...x,receipt:{...x.receipt,logs:Array(4097).fill(x.receipt.logs[0])}}),/E5C_RECEIPT_OR_ANCHOR_MISMATCH/);});
test('E5c exact accepted E5b artifact members and unresolved boundary independently checked',()=>{const {a,r}=C.acceptedEvidence();assert(a.scopedTwoEnvelopeEvidenceAccepted);assert.equal(r.actualLiveCalls,4);assert(!r.economicBuyerAccepted);});
