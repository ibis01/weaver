'use strict';
const assert=require('node:assert/strict'),{test:nodeTest}=require('node:test'),E=require('../../scripts/bd-07-proof/capture-replay-v1'),O=require('../../scripts/bd-07-proof/buyer-transfer-observation-v1'),F=require('../../scripts/bd-07-proof/capture-frame-store-v1');
function test(name,fn){if(typeof global.it==='function')global.it(name,fn);else nodeTest(name,fn);}
const W=n=>BigInt.asUintN(256,BigInt(n)).toString(16).padStart(64,'0'),H=n=>'0x'+W(n),A=n=>'0x'+BigInt(n).toString(16).padStart(40,'0'),tag=n=>'0x'+n.toString(16);
const n=E.PLAN.fromBlock+5,tx=H(19),block=H(20),p1=A(100),p2=A(101),t0=A(1),t1=A(2),t2=A(3),payer=A(300),route=A(301),recipient=A(302),zero=A(0);
const addrTopic=x=>H(BigInt(x));
const pool=(poolAddress,token0,token1,protocolVersion='v2')=>({poolAddress,token0,token1,protocolVersion,creationBlock:n-1,factoryAddress:E.PLAN.factories[protocolVersion]});
const P1=pool(p1,t0,t1),P2=pool(p2,t1,t2),P3=pool(p1,t0,t1,'v3');
const frame={seq:1,rawSha256:'a'.repeat(64),compressedSha256:'b'.repeat(64)},ctx={blockTimestampUnixSec:1700000000,captureManifestDigest:'c'.repeat(64),bulkFrame:frame,headerFrame:frame};
function log(address,i,topics,data){return {address,blockNumber:tag(n),blockHash:block,transactionHash:tx,transactionIndex:'0x0',logIndex:tag(i),topics,data:'0x'+data,removed:false};}
function transfer(token,i,from,to,amt){return log(token,i,[O.TRANSFER,addrTopic(from),addrTopic(to)],W(amt));}
function swap(p,i,a,b,c,d,sender=route,rec=route){
 const data=p.protocolVersion==='v2'?W(a)+W(b)+W(c)+W(d):W(a)+W(b)+W(1)+W(1)+W(0);
 return log(p.poolAddress,i,[E.TOPIC[p.protocolVersion+'Swap'],addrTopic(sender),addrTopic(rec)],data);
}
function leg(p,l){l=E.normalizedLog(l);return {row:E.swapFrom(l,p),log:l,pool:p,rootFrame:frame};}
function receipt(logs,status='0x1'){return E.normalizedReceipt({transactionHash:tx,transactionIndex:'0x0',blockNumber:tag(n),blockHash:block,status,logs},{number:n,hash:block,transactions:[tx]});}
function run(legs,logs){return O.observationsForReceipt(legs,receipt(logs),ctx);}
function unresolved(r){assert.equal(r.economicBuyerClass,'UNRESOLVED');assert.equal(r.economicBuyerAddress,null);assert.equal(r.economicBuyerAccepted,false);assert.equal(r.originatorEvidenceAvailable,false);assert.equal(r.outcomeResolved,false);}
test('E5a exact V2 pool transfer pair observes actual endpoints but no originator or buyer',()=>{
 const s=swap(P1,2,5,0,0,7),i=transfer(t0,0,payer,p1,5),o=transfer(t1,1,p1,recipient,7),[r]=run([leg(P1,s)],[s,o,i]);
 assert.equal(r.observationClass,'EXACT_UNIQUE_POOL_TRANSFER_PAIR');assert.deepEqual(r.poolDirection,{tokenIn:t0,tokenOut:t1,amountInRaw:'5',amountOutRaw:'7'});
 assert.equal(r.inputTransferObservations[0].from,payer);assert.equal(r.outputTransferObservations[0].to,recipient);
 assert.equal(r.swapEventSenderEqualsUniqueInputTransferFrom,false);assert.equal(r.swapEventRecipientEqualsUniqueOutputTransferTo,false);
 assert.equal(r.evidence.rootFrame.rawSha256,frame.rawSha256);assert.equal(r.evidence.rootLogDigest,F.digest(E.normalizedLog(s)));unresolved(r);
});
test('E5a direct-looking swap sender and recipient still unresolved, not a wallet ownership proof',()=>{
 const s=swap(P1,2,5,0,0,7,payer,payer),[r]=run([leg(P1,s)],[transfer(t0,0,payer,p1,5),transfer(t1,1,p1,payer,7),s]);
 assert.equal(r.swapEventSenderEqualsUniqueInputTransferFrom,true);assert.equal(r.swapEventRecipientEqualsUniqueOutputTransferTo,true);unresolved(r);
});
test('E5a signed V3 directions and both V2 orientations are exact raw token amounts',()=>{
 const s=swap(P3,2,-7,5,0,0),[r]=run([leg(P3,s)],[transfer(t1,0,payer,p1,5),transfer(t0,1,p1,recipient,7),s]);
 assert.equal(r.observationClass,'EXACT_UNIQUE_POOL_TRANSFER_PAIR');assert.deepEqual(r.poolDirection,{tokenIn:t1,tokenOut:t0,amountInRaw:'5',amountOutRaw:'7'});unresolved(r);
 assert.deepEqual(O.direction(leg(P1,swap(P1,2,0,5,7,0)).row),r.poolDirection);
});
test('E5a mixed/multi-in V2, same-sign or zero V3 amount refuse simple direction',()=>{
 for(const [p,s] of [[P1,swap(P1,1,5,2,0,7)],[P1,swap(P1,1,0,0,2,7)],[P3,swap(P3,1,5,7,0,0)],[P3,swap(P3,1,0,-5,0,0)]]){
  const [r]=run([leg(p,s)],[s]);assert.equal(r.observationClass,'NO_SIMPLE_DIRECTIONAL_POOL_FLOW');assert.equal(r.poolDirection,null);unresolved(r);
 }
});
test('E5a exact shared pool transfer across two target swap legs is ambiguous, no double-use',()=>{
 const s1=swap(P1,2,5,0,0,7),s2=swap(P2,4,7,0,0,9),shared=transfer(t1,1,p1,p2,7);
 const rows=run([leg(P2,s2),leg(P1,s1)],[transfer(t0,0,payer,p1,5),shared,s1,transfer(t2,3,p2,recipient,9),s2]);
 assert.deepEqual(rows.map(r=>r.observationClass),['SHARED_TRANSFER_ACROSS_TARGET_LEGS','SHARED_TRANSFER_ACROSS_TARGET_LEGS']);
 assert.equal(rows[0].outputTransferObservations[0].eventId,rows[1].inputTransferObservations[0].eventId);
 assert(rows.every(r=>r.targetSwapCountInTransaction===2&&r.swapSignatureLogCountInTransaction===2));rows.forEach(unresolved);
});
test('E5a multiple relevant transfers, amount mismatch and missing transfer are distinct',()=>{
 const s=swap(P1,3,5,0,0,7),l=leg(P1,s),i=transfer(t0,0,payer,p1,5),o=transfer(t1,2,p1,recipient,7);
 const [amb]=run([l],[i,transfer(t0,1,route,p1,2),o,s]);assert.equal(amb.observationClass,'AMBIGUOUS_POOL_TRANSFER_OBSERVATION');assert.equal(amb.inputTransferObservations.length,2);unresolved(amb);
 const [m]=run([l],[transfer(t0,0,payer,p1,4),o,s]);assert.equal(m.observationClass,'RAW_AMOUNT_MISMATCH');assert.equal(m.inputTransferObservations[0].exactRawAmount,false);unresolved(m);
 const [missing]=run([l],[o,s]);assert.equal(missing.observationClass,'MISSING_POOL_TRANSFER_OBSERVATION');unresolved(missing);
});
test('E5a ERC721/nonstandard Transfer shape does not masquerade as fungible transfer',()=>{
 const s=swap(P1,3,5,0,0,7),l=leg(P1,s),bad=log(t0,1,[O.TRANSFER,addrTopic(payer),addrTopic(p1),H(1)],'');
 const [r]=run([l],[transfer(t0,0,payer,p1,5),bad,transfer(t1,2,p1,recipient,7),s]);
 assert.equal(r.observationClass,'NONSTANDARD_RELEVANT_TRANSFER_SHAPE');assert.equal(r.malformedRelevantTransferCount,1);assert.equal(r.inputTransferObservations.length,1);unresolved(r);
});
test('E5a mint or burn-shaped endpoint never becomes buyer',()=>{
 const s=swap(P1,2,5,0,0,7),[r]=run([leg(P1,s)],[transfer(t0,0,zero,p1,5),transfer(t1,1,p1,zero,7),s]);
 assert.equal(r.observationClass,'ZERO_ENDPOINT_OBSERVATION');assert(r.inputTransferObservations[0].zeroEndpoint);assert(r.outputTransferObservations[0].zeroEndpoint);unresolved(r);
});
test('E5a mismatched root log, tampered decoded amount, duplicate/failed receipt refuse',()=>{
 const s=swap(P1,2,5,0,0,7),l=leg(P1,s);
 assert.throws(()=>run([l],[swap(P1,2,6,0,0,7)]),/TARGET_SWAP_RECEIPT_MISMATCH/);
 assert.throws(()=>run([{...l,row:{...l.row,amount0In:'9'}}],[s]),/TARGET_SWAP_RECEIPT_MISMATCH/);
 assert.throws(()=>run([l],[s,s]),/DUPLICATE_RECEIPT_LOG/);
 assert.throws(()=>O.observationsForReceipt([l],{...receipt([s]),status:'0x0'},ctx),/RECEIPT_OBSERVATION_INVALID/);
 assert.throws(()=>run([l,l],[s]),/TARGET_SWAP_RECEIPT_MISMATCH/);
});
test('E5a candidate bound fails closed instead of truncating row-level evidence',()=>{
 const s=swap(P1,150,5,0,0,7),ts=Array.from({length:O.CAP.transferCandidatesPerSide+1},(_,i)=>transfer(t0,i,payer,p1,5));
 assert.throws(()=>run([leg(P1,s)],[...ts,s]),/OBSERVATION_CANDIDATE_LIMIT/);
});
test('E5a raw log permutation yields identical canonical observation and exact provenance',()=>{
 const s=swap(P1,2,5,0,0,7),l=leg(P1,s),i=transfer(t0,0,payer,p1,5),o=transfer(t1,1,p1,recipient,7);
 assert.equal(F.digest(run([l],[s,i,o])),F.digest(run([l],[o,s,i])));
});
test('E5a refuses incompatible fixture manifest without creating row output',async()=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'e5a-refusal-')),out=path.join(d,'rows.jsonl');
 try{
  fs.writeFileSync(path.join(d,'capture-manifest.json'),F.canonical({schema:'weaver-bd07-sealed-fixture-capture/v1',fixtureOnly:true}));
  await assert.rejects(()=>O.auditArchive(d,out),/FRAMED_CAPTURE_NOT_COMPLETE/);
  assert(!fs.existsSync(out));assert(!fs.existsSync(out+'.partial'));
 }finally{fs.rmSync(d,{recursive:true,force:true});}
});
