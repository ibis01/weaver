'use strict';
const assert=require('node:assert/strict'),{test:nodeTest}=require('node:test'),D=require('../../scripts/bd-07-proof/buyer-verified-event-flow-v1'),E=require('../../scripts/bd-07-proof/capture-replay-v1'),T=require('../../scripts/bd-07-proof/buyer-transfer-observation-v1'),F=require('../../scripts/bd-07-proof/capture-frame-store-v1');
const test=(n,f)=>typeof global.it==='function'?global.it(n,f):nodeTest(n,f);
const W=x=>BigInt.asUintN(256,BigInt(x)).toString(16).padStart(64,'0'),H=x=>'0x'+W(x),A=x=>'0x'+BigInt(x).toString(16).padStart(40,'0');
const n=20000137,tx=H(4),block=H(5),origin=A(6),dest=A(7),pool=A(8),asset=A(9),unknown=A(10);
const p={chainId:1,protocolVersion:'v3',poolAddress:pool,token0:asset,token1:D.WETH,creationBlock:n-1,factoryAddress:E.PLAN.factories.v3};
const v2={...p,protocolVersion:'v2',factoryAddress:E.PLAN.factories.v2},registry=new Map([[pool,p]]),v2reg=new Map([[pool,v2]]);
const log=(address,logIndex,topics,data)=>({address,blockNumber:n,blockHash:block,transactionHash:tx,transactionIndex:1,logIndex,topics,data:'0x'+data});
const deposit=log(D.WETH,1,[D.TOPIC.deposit,H(BigInt(dest))],W(5)),withdraw=log(D.WETH,4,[D.TOPIC.withdrawal,H(BigInt(dest))],W(2)),swap=log(pool,3,[D.TOPIC.v3Swap,H(BigInt(dest)),H(BigInt(origin))],W(-7)+W(5)+W(2)+W(3)+W(-1));
const transfer=(token,i,from,to,amt)=>log(token,i,[T.TRANSFER,H(BigInt(from)),H(BigInt(to))],W(amt));
test('E5d canonical WETH event decodes exact raw uint256 and indexed account only',()=>{
 const a=D.decode(deposit,registry),b=D.decode(withdraw,registry);assert.equal(a.event,'WETH_DEPOSIT');assert.equal(a.account,dest);assert.equal(a.amountRaw,'5');assert.equal(b.event,'WETH_WITHDRAWAL');assert.equal(b.amountRaw,'2');
});
test('E5d forged WETH topic from any other emitter is unresolved even if bytes valid',()=>assert.equal(D.decode({...deposit,address:unknown},registry).reason,'WETH_SIGNATURE_WITH_WRONG_EMITTER'));
test('E5d canonical WETH wrong topic shape, padding or trailing data fails closed',()=>{
 for(const l of [{...deposit,topics:[D.TOPIC.deposit]},{...deposit,topics:[D.TOPIC.deposit,H(1n<<160n)]},{...deposit,data:deposit.data+'00'}])assert.throws(()=>D.decode(l,registry),/E5D_WETH_ABI_INVALID/);
});
test('E5d anchored V2 Sync reserves exact width; unknown pool signatures refused',()=>{
 const s=log(pool,2,[D.TOPIC.sync],W(11)+W(13));assert.equal(D.decode(s,v2reg).reserve1Raw,'13');
 assert.equal(D.decode(s,registry).reason,'POOL_SIGNATURE_WITHOUT_MATCHING_FACTORY_ANCHOR');
 assert.equal(D.decode({...s,address:unknown},v2reg).reason,'POOL_SIGNATURE_WITHOUT_MATCHING_FACTORY_ANCHOR');
 assert.throws(()=>D.decode({...s,data:'0x'+W(1n<<112n)+W(1)},v2reg),/E5D_SYNC_ABI_INVALID/);
});
test('E5d only matching factory/chain/creation anchored pool swaps decode',()=>{
 assert.equal(D.decode(swap,registry).amount0,'-7');
 for(const bad of [{...p,chainId:2},{...p,creationBlock:n+1},{...p,factoryAddress:E.PLAN.factories.v2}])assert.equal(D.decode(swap,new Map([[pool,bad]])).reason,'POOL_SIGNATURE_WITHOUT_MATCHING_FACTORY_ANCHOR');
 assert.throws(()=>D.decode({...swap,data:'0x'+W(-7)+W(5)+W(1n<<160n)+W(3)+W(-1)},registry),/E5D_V3_ABI_INVALID/);
 assert.throws(()=>D.decode({...swap,data:'0x'+W(-7)+W(5)+W(2)+W(1n<<128n)+W(-1)},registry),/E5D_V3_ABI_INVALID/);
});
test('E5d unknown router topics never classified by similar amount fields',()=>{
 const l=log(dest,4,[H(111)],W(5)+W(7)+W(7));assert.equal(D.decode(l,registry).reason,'NO_VERIFIED_EVENT_SCHEMA_AND_EMITTER_IDENTITY');
});
function fixture({extra=[],depositLog=deposit,transferAmt=5}={}){
 const logs=[transfer(asset,0,pool,origin,7),depositLog,transfer(D.WETH,2,dest,pool,transferAmt),swap,...extra].sort((a,b)=>a.logIndex-b.logIndex);
 const receipt={transactionHash:tx,transactionIndex:1,blockNumber:n,blockHash:block,status:'0x1',logs};
 const input=T.transferShape(logs.find(x=>x.logIndex===2)),output=T.transferShape(logs[0]);
 const row={transactionHash:tx,blockNumber:n,transactionIndex:1,receiptDigest:F.digest(receipt),envelopeDigest:'a'.repeat(64),receiptLogCount:logs.length,transactionOriginatorField:origin,transactionDestinationField:dest,transactionValueWeiField:'8',transferRows:logs.map(T.transferShape).filter(x=>x&&!x.malformed),
  malformedTransferLogs:[],otherLogs:logs.filter(l=>!T.transferShape(l)).map(l=>({logIndex:l.logIndex,normalizedLogDigest:F.digest(l)})),
  targetLegs:[{logIndex:3,poolAddress:pool,poolDirection:{tokenIn:D.WETH,tokenOut:asset,amountInRaw:'5',amountOutRaw:'7'},observedUniquePoolPayerAddress:dest,observedUniquePoolRecipientAddress:origin,inputTransferObservations:[input],outputTransferObservations:[output],observedPoolRecipientEqualsEnvelopeFrom:true,observedPoolPayerEqualsEnvelopeTo:true}]};
 return {receipt,row};
}
test('E5d equal earlier wrap and transfer produce zero destination event net, still no causal/native ownership proof',()=>{
 const {receipt,row}=fixture(),x=D.reconcile(receipt,row,registry);assert.equal(x.targetFlow[0].uniqueEqualAmountEarlierWethDeposit.logIndex,1);
 assert.equal(x.wethEventImpliedNet.find(x=>x.account===dest).netRaw,'0');assert.equal(x.topLevelValueMinusDestinationDepositsWeiArithmeticOnly,'3');assert.equal(x.targetFlow[0].beneficiaryAddress,origin);
 assert(x.targetFlow[0].depositTransferMatchIsNotCausalProof&&x.actualNativeNetUnknown&&x.refundAndFeesUnknown);assert.equal(x.economicBuyerAddress,null);assert.equal(x.economicBuyerClass,'UNRESOLVED');
});
test('E5d later matching deposit is not earlier evidence and withdrawal reduces event net',()=>{
 const {receipt,row}=fixture({extra:[{...deposit,logIndex:4},{...withdraw,logIndex:5}]});
 // second deposit occurs later: exact chronological match is still only the earlier one.
 const x=D.reconcile(receipt,row,registry);assert.equal(x.targetFlow[0].uniqueEqualAmountEarlierWethDeposit.logIndex,1);assert.equal(x.wethEventImpliedNet.find(x=>x.account===dest).netRaw,'3');assert(x.actualNativeNetUnknown);
});
test('E5d two equal earlier deposits refuse a unique log match',()=>{
 const {receipt,row}=fixture();
 receipt.logs=[{...deposit,logIndex:0},...receipt.logs.map(l=>({...l,logIndex:l.logIndex+1}))];
 row.receiptDigest=F.digest(receipt);row.receiptLogCount=receipt.logs.length;
 row.transferRows=receipt.logs.map(T.transferShape).filter(x=>x&&!x.malformed);
 row.otherLogs=receipt.logs.filter(l=>!T.transferShape(l)).map(l=>({logIndex:l.logIndex,normalizedLogDigest:F.digest(l)}));
 row.targetLegs[0].logIndex=4;row.targetLegs[0].inputTransferObservations=[row.transferRows[1]];row.targetLegs[0].outputTransferObservations=[row.transferRows[0]];
 const x=D.reconcile(receipt,row,registry);assert.equal(x.targetFlow[0].uniqueEqualAmountEarlierWethDeposit,null);assert.equal(x.economicBuyerClass,'UNRESOLVED');
});
test('E5d altered E5c log digest/receipt identity or bogus target pool fails closed',()=>{
 const {receipt,row}=fixture();
 assert.throws(()=>D.reconcile(receipt,{...row,receiptDigest:'a'.repeat(64)},registry),/E5D_RECEIPT_IDENTITY_INVALID/);
 assert.throws(()=>D.reconcile(receipt,{...row,otherLogs:[]},registry),/E5D_E5C_ROW_MISMATCH/);
 assert.throws(()=>D.reconcile(receipt,row,new Map()),/E5D_TARGET_POOL_COVERAGE_MISMATCH/);
});
