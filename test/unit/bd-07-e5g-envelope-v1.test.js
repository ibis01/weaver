'use strict';
const assert=require('node:assert/strict'),{test:nodeTest}=require('node:test'),C=require('../../scripts/bd-07-proof/buyer-envelope-e5g-v1'),B=require('../../scripts/bd-07-proof/buyer-envelope-capability-v1');
const {spawnSync}=require('node:child_process'),path=require('node:path');
function test(name,fn){if(typeof global.it==='function')global.it(name,fn);else nodeTest(name,fn);}
const addr=n=>'0x'+BigInt(n).toString(16).padStart(40,'0'),hash=n=>'0x'+BigInt(n).toString(16).padStart(64,'0'),hex=n=>'0x'+BigInt(n).toString(16),A=C.P.candidate;
function fixture(){return {fixtureOnly:true,records:C.requests().map((q,i)=>({role:q.role,request:q.request,issuedAtMs:i*3000,completedAtMs:i*3000+100,httpStatus:200,body:{jsonrpc:'2.0',id:q.request.id,result:{hash:A.transactionHash,blockHash:A.blockHash,blockNumber:hex(A.blockNumber),transactionIndex:hex(A.transactionIndex),from:addr(100),to:addr(200),type:'0x2',input:'0x12345678abcdef',nonce:'0x1',value:'0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',chainId:'0x1'}}}))};}
function run(f=fixture()){const r=C.evaluateMockTranscript(f);for(const k of ['liveCapabilityAccepted','economicBuyerAccepted','outcomeResolved','originalFullProofAccepted','originalStageAccepted','independentLiveMultiReplayVerified'])assert.equal(r[k],false);assert.equal(r.actualLiveCalls,0);assert.equal(r.economicBuyerClass,'UNRESOLVED');assert.equal(r.economicBuyerAddress,null);return r;}
function blocked(f,code,count,field){const r=run(f);assert.equal(r.status,'mock-blocked');assert.equal(r.failure,code);assert.equal(r.ledger.logicalRequests,count);if(field)assert.equal(r.failureField,field);assert(!JSON.stringify(r).includes('fixture-secret'));return r;}
test('E5g exact independent structural selection and two pinned requests; no live CLI',()=>{
 assert.equal(A.blockNumber,20000138);assert.equal(A.transactionIndex,3);assert.equal(A.logIndex,23);assert.equal(A.factoryCreationBlock,20000137);assert.equal(C.P.sampleUniverseEvents,259);assert(C.P.noReplacementIfCandidateFails);
 assert.deepEqual(C.requests().map(x=>[x.role,x.request.id,x.request.method,x.request.params]),[['primary',1,'eth_getTransactionByHash',[A.transactionHash]],['independent',2,'eth_getTransactionByHash',[A.transactionHash]]]);
 assert.equal(C.P.caps.paidBudgetUsd,0);assert.equal(C.P.liveWorkflowRegistered,false);assert.equal(C.P.caps.logicalRequests,2);
 const r=spawnSync(process.execPath,[path.resolve(__dirname,'../../scripts/bd-07-proof/buyer-envelope-e5g-v1.js'),'capture'],{encoding:'utf8'});assert.equal(r.status,1);assert.match(r.stderr,/Offline usage/);
});
test('E5g same-block, different protocol, WETH-out or nonsimple excluded; structurally eligible WETH input alone admitted',()=>{
 const weth='0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2';const row={...A,token0:addr(3),token1:weth,amount0:'-100',amount1:'1'},pool={protocolVersion:'v3',creationBlock:A.factoryCreationBlock};
 assert.equal(C.eligibleIdentity(row,pool).transactionHash,A.transactionHash);
 for(const p of [{...pool,creationBlock:A.blockNumber},{...pool,protocolVersion:'v2'}])assert.equal(C.eligibleIdentity(row,p),null);
 for(const x of [{...row,amount0:'10',amount1:'-1'},{...row,amount0:'0'},{...row,token1:addr(1)}])assert.equal(C.eligibleIdentity(x,pool),null);
});
test('E5g fixture match exact ten normalized fields, raw input masked, precise uint256 preserved',()=>{
 const f=fixture();f.records[1].body.result.input='0x12345678ABCDEF';f.records[0].body.result.untrusted='fixture-secret';const r=run(f);assert(r.mockCapabilityPassed);
 assert.deepEqual(r.ledger,{logicalRequests:2,httpEnvelopes:2,primaryCalls:1,independentCalls:1,estimatedInfuraCredits:80,estimatedAlchemyBillingCu:20,estimatedAlchemyThroughputCu:20});
 assert.deepEqual(r.pairs[0].independentlyMatchingMockFields,B.FIELDS);assert.equal(r.attempts[0].sanitizedEnvelope.value,((1n<<256n)-1n).toString());assert(!JSON.stringify(r).includes('abcdef'));assert(!JSON.stringify(r).includes('fixture-secret'));assert.deepEqual(r,run(f));
});
test('E5g refuses replacement, unexpected method/order, extra or incomplete requests and repeated budget',()=>{
 for(const edit of [r=>r.role='independent',r=>r.request.params=[hash(1)],r=>r.request.method='eth_call',r=>r.request.id=2]){const f=fixture();edit(f.records[0]);blocked(f,'E5G_REQUEST_NOT_ALLOWED',0);}
 let f=fixture();f.records.push(f.records[0]);blocked(f,'E5G_REQUEST_COUNT_LIMIT',0);f=fixture();f.records.pop();blocked(f,'E5G_INCOMPLETE_TRANSCRIPT',1);blocked({fixtureOnly:false,records:[]},'E5G_FIXTURE_REQUIRED',0);
 let b=B.zeroBudget();assert.throws(()=>C.debit(b,'independent'));b=C.debit(b,'primary');assert.throws(()=>C.debit(b,'primary'));b=C.debit(b,'independent');assert.throws(()=>C.debit(b,'independent'));
});
for(const [k,val] of [['hash',hash(1)],['blockHash',hash(2)],['blockNumber','0x1'],['transactionIndex','0x9']])test('E5g anchored '+k+' mismatch refused',()=>{const f=fixture();f.records[0].body.result[k]=val;blocked(f,'E5G_ANCHOR_IDENTITY_MISMATCH',1,k);});
for(const k of C.FIELDS)test('E5g missing '+k+' refused',()=>{const f=fixture();delete f.records[0].body.result[k];blocked(f,'E5G_REQUIRED_FIELD_MISSING',1,k);});
for(const [k,val] of [['from',addr(1)],['to',addr(2)],['type','0x1'],['input','0x1234'],['nonce','0x2'],['value','0x0']])test('E5g provider '+k+' mismatch refused',()=>{const f=fixture();f.records[1].body.result[k]=val;assert.deepEqual(blocked(f,'E5G_INDEPENDENT_ENVELOPE_MISMATCH',2).mismatchFields,[k]);});
for(const [http,code] of [[429,'E5G_RATE_LIMITED'],[402,'E5G_PAYMENT_REQUIRED'],[401,'E5G_AUTH_REFUSED'],[403,'E5G_AUTH_REFUSED'],[500,'E5G_HTTP_FAILURE']])test('E5g HTTP '+http+' refuses no retry',()=>{const f=fixture();f.records[0].httpStatus=http;f.records[0].body='fixture-secret';blocked(f,code,1);});
for(const [name,edit,code] of [['null',x=>x.body.result=null,'E5G_TRANSACTION_UNAVAILABLE'],['wrong chain',x=>x.body.result.chainId='0x2','E5G_CHAIN_MISMATCH'],['nonJSON',x=>x.body='fixture-secret','E5G_NON_JSON_RESPONSE'],['provider error',x=>x.body={id:1,jsonrpc:'2.0',error:{code:-32601,message:'fixture-secret'}},'E5G_METHOD_UNSUPPORTED_OR_INVALID_PARAMS'],['oversized',x=>x.body.extra='x'.repeat(C.P.caps.responseBytes),'E5G_RESPONSE_OVERSIZE'],['wrong id',x=>x.body.id=2,'E5G_RPC_ENVELOPE_INVALID']])test('E5g '+name+' refusal',()=>{const f=fixture();edit(f.records[0]);blocked(f,code,1);});
test('E5g pacing/timeout wall failure stops before next request',()=>{let f=fixture();f.records[1].issuedAtMs=2099;blocked(f,'E5G_PACING_OR_WALL_REFUSAL',1);f=fixture();f.records[0].completedAtMs=30001;blocked(f,'E5G_TIMEOUT_OR_WALL',1);});
