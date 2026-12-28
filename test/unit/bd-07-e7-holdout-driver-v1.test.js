'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const D=require('../../scripts/bd-07-proof/buyer-holdout-e7-v1'),F=require('../../scripts/bd-07-proof/capture-frame-store-v1');
const digest=x=>crypto.createHash('sha256').update(x).digest('hex');
const q=x=>'0x'+BigInt(x).toString(16),word=x=>BigInt.asUintN(256,BigInt(x)).toString(16).padStart(64,'0');
function fixture(){
 const rows=D.P.rows.map((r,i)=>{const input='0x12345678'+word(i);return {...r,testInput:input,traceInputSha256:digest(Buffer.from(input.slice(2),'hex')),traceSelector:'0x12345678'}});
 let t=0;
 const records=D.requests(rows).map(qry=>{const a=rows[qry.rank-1];let result;
  if(qry.kind==='envelope')result={hash:a.transactionHash,blockHash:a.blockHash,blockNumber:q(a.blockNumber),transactionIndex:q(a.transactionIndex),from:a.traceRootFrom,to:a.traceRootTo,type:'0x2',nonce:'0x0',value:q(a.grossReportedWei),input:a.testInput,chainId:'0x1'};
  else if(qry.kind==='slot0')result='0x'+[a.priorSwapDiagnostic.sqrtPriceX96,-100,0,1,1,0,1].map(word).join('');
  else if(qry.kind==='originCode')result='0x';else result='0x'+word(18);
  const issuedAtMs=t;t+=10;const completedAtMs=t;t+=2100;
  return {...qry,issuedAtMs,completedAtMs,httpStatus:200,bodyUtf8:F.canonical({jsonrpc:'2.0',id:qry.request.id,result})};
 });
 return {rows,pack:{fixtureOnly:true,syntheticFixture:true,records}};
}
const evaluate=({rows,pack})=>D.evaluateSyntheticFixture(rows,pack);
test('immutable plan exact 10 ranks and 100 paired requests; pin every parent and method',()=>{
 const req=D.requests();assert.equal(req.length,100);assert.equal(new Set(req.map(x=>x.request.id)).size,100);
 for(let i=0;i<req.length;i++){const r=req[i],a=D.P.rows[r.rank-1];assert.equal(r.role,i%2?'independent':'primary');if(r.kind!=='envelope')assert.deepEqual(r.request.params[1],{blockHash:a.parentHash,requireCanonical:true});else assert.deepEqual(r.request.params,[a.transactionHash]);}
 assert.equal(D.P.recommended100RequestBudget.paidBudgetUsd,0);assert.equal(D.P.alternative80RequestBudget.logicalRequests,80);
});
test('synthetic complete fixture yields exactly 100 requests, paired budgets and diagnostics without acceptance',()=>{
 const f=fixture(),r=evaluate(f);assert.equal(r.failure,null);assert.equal(r.status,'mock-complete');assert.equal(r.ledger.logicalRequests,100);assert.equal(r.ledger.primaryCalls,50);assert.equal(r.ledger.independentCalls,50);assert.equal(r.ledger.estimatedInfuraCredits,4000);assert.equal(r.ledger.estimatedAlchemyBillingCu,1180);assert.equal(r.ledger.estimatedAlchemyThroughputCu,1180);assert.equal(r.pairs.length,50);assert.equal(r.diagnostics.length,10);assert.equal(r.frames.length,100);assert.equal(r.actualLiveCalls,0);assert.equal(r.economicBuyerAccepted,false);assert.equal(r.populationAcceptance,false);assert.equal(r.predictiveValidationAccepted,false);assert.equal(r.frames.at(-1).frameDigest,r.frameChainDigest);
});
test('immutable entrypoint rejects synthetic calldata overrides and candidate substitution',()=>{
 const f=fixture();assert.equal(D.evaluateMockTranscript(f.pack).failure,'E7_TRACE_ENVELOPE_MISMATCH');f.rows[0].transactionHash='0x'+'12'.repeat(32);assert.throws(()=>evaluate(f),/E7_SYNTHETIC_FIXTURE_REQUIRED/);
});
test('missing fixture mode and extra record rejected before any request',()=>{const f=fixture();delete f.pack.fixtureOnly;assert.equal(evaluate(f).failure,'E7_FIXTURE_REQUIRED');const g=fixture();g.pack.records.push(g.pack.records[0]);assert.equal(evaluate(g).failure,'E7_REQUEST_COUNT_LIMIT');assert.equal(evaluate(g).ledger.logicalRequests,0)});
test('incomplete capture refuses without treating missing as negative',()=>{const f=fixture();f.pack.records.pop();const r=evaluate(f);assert.equal(r.failure,'E7_INCOMPLETE_TRANSCRIPT');assert.equal(r.ledger.logicalRequests,99);assert.equal(r.acceptedNewBuyerCount,0)});
test('wrong parent hash / block selector / duplicate request refused',()=>{const f=fixture();f.pack.records[2].request.params[1]={blockNumber:'latest'};assert.equal(evaluate(f).failure,'E7_REQUEST_NOT_ALLOWED');const g=fixture();g.pack.records[2]=g.pack.records[1];assert.equal(evaluate(g).failure,'E7_REQUEST_NOT_ALLOWED')});
test('429/402/auth/HTTP faults stop after exact failed pair; response fingerprint retained',()=>{for(const [status,code] of [[429,'E7_RATE_LIMITED'],[402,'E7_PAYMENT_REQUIRED'],[403,'E7_AUTH_REFUSED'],[500,'E7_HTTP_FAILURE']]){const f=fixture();f.pack.records[3].httpStatus=status;f.pack.records[3].bodyUtf8='untrusted provider body';const r=evaluate(f);assert.equal(r.failure,code);assert.equal(r.ledger.logicalRequests,4);assert.equal(r.frames.length,4);assert.equal(r.frames[3].bodySha256,digest('untrusted provider body'));assert.equal(JSON.stringify(r).includes('untrusted provider body'),false)}});
test('pacing, timeout and bytes fail closed',()=>{let f=fixture();f.pack.records[1].issuedAtMs=100;assert.equal(evaluate(f).failure,'E7_PACING_OR_WALL');f=fixture();f.pack.records[0].completedAtMs=30001;assert.equal(evaluate(f).failure,'E7_TIMEOUT_OR_WALL');f=fixture();f.pack.records[0].bodyUtf8='x'.repeat(524289);assert.equal(evaluate(f).failure,'E7_RESPONSE_BUDGET')});
test('invalid RPC id, non-canonical duplicate key and invalid JSON are refused',()=>{let f=fixture();f.pack.records[0].bodyUtf8=F.canonical({jsonrpc:'2.0',id:2,result:null});assert.equal(evaluate(f).failure,'E7_RPC_ENVELOPE');f=fixture();f.pack.records[0].bodyUtf8='{"id":1,"id":1,"jsonrpc":"2.0","result":null}';assert.equal(evaluate(f).failure,'E7_FIXTURE_BODY_NOT_CANONICAL');f=fixture();f.pack.records[0].bodyUtf8='not json';assert.equal(evaluate(f).failure,'E7_NON_JSON_RESPONSE')});
test('provider envelope nonce/state/decimals/code disagreement refused',()=>{for(const index of [1,3,5,7,9]){const f=fixture();const b=JSON.parse(f.pack.records[index].bodyUtf8);if(index===1)b.result.nonce='0x1';else if(index===3)b.result='0x'+[10000000,-100,0,1,1,0,1].map(word).join('');else if(index===9)b.result='0xab';else b.result='0x'+word(19);f.pack.records[index].bodyUtf8=F.canonical(b);assert.equal(evaluate(f).failure,'E7_INDEPENDENT_MISMATCH')}});
test('real scientific negative remains counted, no replacement or automatic classification',()=>{const f=fixture(),r=evaluate(f);assert.equal(r.status,'mock-complete');assert.ok(r.diagnostics.some(x=>!x.grossNativeDeviation.withinFrozenTenPercent));assert.ok(r.diagnostics.every(x=>x.economicBuyerClass==='UNRESOLVED'&&x.notGateAcceptance));assert.equal(r.acceptedNewBuyerCount,0)});
