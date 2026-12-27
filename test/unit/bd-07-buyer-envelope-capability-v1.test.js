'use strict';
const assert=require('node:assert/strict'),{test:nodeTest}=require('node:test'),C=require('../../scripts/bd-07-proof/buyer-envelope-capability-v1');
const {spawnSync}=require('node:child_process'),path=require('node:path');
function test(name,fn){if(typeof global.it==='function')global.it(name,fn);else nodeTest(name,fn);}
const A=n=>'0x'+BigInt(n).toString(16).padStart(40,'0'),H=n=>'0x'+BigInt(n).toString(16).padStart(64,'0'),tag=n=>'0x'+BigInt(n).toString(16);
function result(a){return {hash:a.transactionHash,blockHash:a.blockHash,blockNumber:tag(a.blockNumber),transactionIndex:tag(a.transactionIndex),from:A(100),to:A(200),type:'0x2',input:'0x12345678abcdef',nonce:'0xffffffffffffffff',value:'0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',chainId:'0x1'};}
function fixture(){
 const records=C.requests().map((q,i)=>({role:q.role,request:q.request,issuedAtMs:i*3000,completedAtMs:i*3000+100,httpStatus:200,
  body:{jsonrpc:'2.0',id:q.request.id,result:result(C.P.anchors.find(a=>a.protocolVersion===q.protocolVersion))}}));
 return {fixtureOnly:true,records};
}
function run(f=fixture()){const r=C.evaluateMockTranscript(f);assert.equal(r.actualLiveCalls,0);assert.equal(r.liveCapabilityAccepted,false);assert.equal(r.economicBuyerAccepted,false);assert.equal(r.economicBuyerClass,'UNRESOLVED');assert.equal(r.economicBuyerAddress,null);assert.equal(r.outcomeResolved,false);return r;}
function blocked(f,code,attempts,field){const r=run(f);assert.equal(r.status,'mock-blocked');assert.equal(r.mockCapabilityPassed,false);assert.equal(r.failure,code);assert.equal(r.ledger.logicalRequests,attempts);if(field)assert.equal(r.failureField,field);return r;}
test('E5b plan strictly pins four fixed logical transaction requests; no live entrypoint',()=>{
 assert.deepEqual(C.requests().map(q=>[q.role,q.protocolVersion,q.request.method,q.request.params[0]]),[
  ['primary','v2','eth_getTransactionByHash',C.P.anchors[0].transactionHash],['independent','v2','eth_getTransactionByHash',C.P.anchors[0].transactionHash],
  ['primary','v3','eth_getTransactionByHash',C.P.anchors[1].transactionHash],['independent','v3','eth_getTransactionByHash',C.P.anchors[1].transactionHash]]);
 assert.equal(C.P.caps.logicalRequests,4);assert.equal(C.P.caps.paidBudgetUsd,0);assert.equal(C.P.liveWorkflowRegistered,false);
 const cli=path.resolve(__dirname,'../../scripts/bd-07-proof/buyer-envelope-capability-v1.js');const res=spawnSync(process.execPath,[cli,'capture'],{encoding:'utf8'});assert.equal(res.status,1);assert.match(res.stderr,/Offline usage/);
});
test('E5b two matching mock transaction envelopes compare raw input and preserve exact integer quantities',()=>{
 const f=fixture();f.records[1].body.result.from=f.records[0].body.result.from.toUpperCase().replace('0X','0x');f.records[1].body.result.input='0x12345678ABCDEF';
 const r=run(f);assert.equal(r.mockCapabilityPassed,true);assert.equal(r.status,'mock-capability-complete');assert.equal(r.pairs.length,2);assert.deepEqual(r.ledger,{logicalRequests:4,httpEnvelopes:4,primaryCalls:2,independentCalls:2,estimatedInfuraCredits:160,estimatedAlchemyBillingCu:40,estimatedAlchemyThroughputCu:40});
 const e=r.attempts[0].sanitizedEnvelope;assert.equal(e.nonce,'18446744073709551615');assert.equal(e.value,((1n<<256n)-1n).toString());assert.equal(e.inputBytes,7);assert.equal(e.inputSelector,'0x12345678');assert.match(e.inputSha256,/^[a-f0-9]{64}$/);assert(!('input' in e));assert.equal(e.economicBuyerAddress,null);assert.equal(e.signatureNotReconstructed,true);
 assert.deepEqual(r,run(f));
});
test('E5b optional chain field omitted is explicitly absent, explicit null destination is contract creation shape not buyer',()=>{
 const f=fixture();for(const r of f.records){delete r.body.result.chainId;r.body.result.to=null;r.body.result.type='0x0';r.body.result.input='0x';}
 const r=run(f);assert.equal(r.mockCapabilityPassed,true);assert.equal(r.attempts[0].sanitizedEnvelope.chainIdFieldPresent,false);assert.equal(r.attempts[0].sanitizedEnvelope.to,null);assert.equal(r.attempts[0].sanitizedEnvelope.inputBytes,0);assert.equal(r.attempts[0].sanitizedEnvelope.inputSelector,null);
});
test('E5b request and credit caps refuse extra records, wrong method/hash/role/id and incoherent budget',()=>{
 const f=fixture();f.records.push(f.records[0]);blocked(f,'E5B_REQUEST_COUNT_LIMIT',0);
 for(const edit of [r=>r.role='independent',r=>r.request.method='eth_getLogs',r=>r.request.params=[H(1)],r=>r.request.id=2,r=>r.request.params.push('latest')]){const f=fixture();edit(f.records[0]);blocked(f,'E5B_REQUEST_NOT_ALLOWED',0);}
 let b=C.zeroBudget();b=C.debit(b,'primary');b=C.debit(b,'primary');assert.throws(()=>C.debit(b,'primary'),/E5B_BUDGET_EXHAUSTED/);
 b=C.debit(b,'independent');b=C.debit(b,'independent');assert.throws(()=>C.debit(b,'independent'),/E5B_BUDGET_EXHAUSTED/);
 assert.throws(()=>C.debit({...C.zeroBudget(),logicalRequests:1},'primary'),/E5B_BUDGET_INVALID/);
});
test('E5b non-fixture, missing or incomplete transcript remains blocked',()=>{
 blocked({fixtureOnly:false,records:fixture().records},'E5B_FIXTURE_REQUIRED',0);
 const f=fixture();f.records.pop();blocked(f,'E5B_INCOMPLETE_FIXTURE_TRANSCRIPT',3);
});
for(const [field,value] of [['hash',H(2)],['blockHash',H(3)],['blockNumber','0x1'],['transactionIndex','0x9']])test('E5b anchored receipt/header identity rejects wrong '+field,()=>{
 const f=fixture();f.records[0].body.result[field]=value;blocked(f,'E5B_ANCHOR_IDENTITY_MISMATCH',1,field);
});
for(const field of C.FIELDS)test('E5b missing required '+field+' fails closed',()=>{
 const f=fixture();delete f.records[0].body.result[field];blocked(f,'E5B_REQUIRED_FIELD_MISSING',1,field);
});
for(const [field,value,code] of [['from',null,'E5B_FIELD_INVALID'],['to','nonsense','E5B_FIELD_INVALID'],['blockHash',null,'E5B_FIELD_INVALID'],['blockNumber',null,'E5B_FIELD_INVALID'],['transactionIndex',null,'E5B_FIELD_INVALID'],
 ['type',null,'E5B_FIELD_INVALID'],['type','0x4','E5B_UNSUPPORTED_TRANSACTION_TYPE'],['type','0x02','E5B_FIELD_INVALID'],['nonce','0x10000000000000000','E5B_FIELD_INVALID'],['value','0x1'+'0'.repeat(64),'E5B_FIELD_INVALID'],
 ['input','0x123','E5B_FIELD_INVALID'],['input','0xgg','E5B_FIELD_INVALID'],['input','0x'+'aa'.repeat(C.P.caps.inputRawBytes+1),'E5B_INPUT_OVERSIZE'],['chainId','0x2','E5B_CHAIN_MISMATCH'],['chainId',null,'E5B_FIELD_INVALID'],['chainID','0x2','E5B_CHAIN_MISMATCH']])test('E5b invalid/null/unsupported '+field+' fails '+code,()=>{
 const f=fixture();f.records[0].body.result[field]=value;blocked(f,code,1,field);
});
for(const [field,value] of [['from',A(101)],['to',A(201)],['type','0x1'],['input','0x12345678abcdee'],['nonce','0x1'],['value','0x0']])test('E5b independent mismatch '+field+' blocks after first pair without retry',()=>{
 const f=fixture();f.records[1].body.result[field]=value;const r=blocked(f,'E5B_INDEPENDENT_ENVELOPE_MISMATCH',2);assert.deepEqual(r.mismatchFields,[field]);assert.equal(r.pairs.length,0);assert.equal(r.attempts.length,2);
});
test('E5b red-first second pair mismatch leaves no whole capability acceptance',()=>{
 const f=fixture();f.records[3].body.result.from=A(999);const r=blocked(f,'E5B_INDEPENDENT_ENVELOPE_MISMATCH',4);assert.equal(r.pairs.length,1);assert.equal(r.mockCapabilityPassed,false);
});
for(const [status,code] of [[429,'E5B_RATE_LIMITED'],[402,'E5B_PAYMENT_REQUIRED'],[401,'E5B_AUTH_REFUSED'],[403,'E5B_AUTH_REFUSED'],[500,'E5B_HTTP_FAILURE']])test('E5b '+status+' fails without retry or leaking provider response',()=>{
 const f=fixture();f.records[0].httpStatus=status;f.records[0].body='fixture-secret-never-retain';f.records[0].retryAfterPresent=true;const r=blocked(f,code,1);assert.equal(r.attempts[0].retryAfterPresent,true);assert(!JSON.stringify(r).includes('fixture-secret'));
});
for(const [name,edit,code] of [
 ['null',r=>r.body.result=null,'E5B_TRANSACTION_UNAVAILABLE'],
 ['partial envelope',r=>delete r.body.result,'E5B_RPC_ENVELOPE_INVALID'],
 ['wrong id',r=>r.body.id=2,'E5B_RPC_ENVELOPE_INVALID'],
 ['non-JSON',r=>r.body='<html>fixture-secret</html>','E5B_NON_JSON_RESPONSE'],
 ['unsupported method',r=>r.body={jsonrpc:'2.0',id:1,error:{code:-32601,message:'fixture-secret'}},'E5B_METHOD_UNSUPPORTED_OR_INVALID_PARAMS'],
 ['generic provider fault',r=>r.body={jsonrpc:'2.0',id:1,error:{code:-32005,message:'fixture-secret'}},'E5B_RPC_PROVIDER_FAILURE'],
 ['oversize',r=>r.body.result.untrusted='x'.repeat(C.P.caps.responseBytes),'E5B_RESPONSE_OVERSIZE']
])test('E5b '+name+' refuses and logs no body',()=>{const f=fixture();edit(f.records[0]);const r=blocked(f,code,1);assert(!JSON.stringify(r).includes('fixture-secret'));});
test('E5b response-anchored pacing and request/wall timeout guards refuse before further issuance',()=>{
 let f=fixture();f.records[1].issuedAtMs=2099;blocked(f,'E5B_PACING_OR_WALL_REFUSAL',1);
 f=fixture();f.records[0].completedAtMs=30001;blocked(f,'E5B_REQUEST_TIMEOUT_OR_WALL',1);
 f=fixture();f.records[0].issuedAtMs=180001;blocked(f,'E5B_PACING_OR_WALL_REFUSAL',0);
});
test('E5b sanitized fixture results ignore provider extras and retain only input hash/selector/length',()=>{
 const f=fixture();f.records[0].body.result.providerHint='fixture-secret-not-evidence';f.records[0].body.result.authorization='fixture-secret-not-evidence';
 const r=run(f);assert(r.mockCapabilityPassed);assert(!JSON.stringify(r).includes('fixture-secret'));assert(!JSON.stringify(r).includes('abcdef'));assert.equal(r.attempts[0].sanitizedEnvelope.inputBytes,7);
});
test('E5b archive anchor verifier rejects an incompatible mock archive without live access',async()=>{
 const fs=require('node:fs'),os=require('node:os'),F=require('../../scripts/bd-07-proof/capture-frame-store-v1');
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'e5b-anchor-refusal-'));
 try{fs.writeFileSync(path.join(d,'capture-manifest.json'),F.canonical({schema:'weaver-bd07-sealed-fixture-capture/v1',fixtureOnly:true}));await assert.rejects(()=>C.verifyArchiveAnchors(d),/FRAMED_CAPTURE_NOT_COMPLETE/);}
 finally{fs.rmSync(d,{recursive:true,force:true});}
});
