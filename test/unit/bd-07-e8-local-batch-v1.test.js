'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const M=require('../../scripts/bd-07-proof/buyer-batch-e8-v1'),G=require('../../scripts/bd-07-proof/buyer-batch-e8-local-v1'),F=require('../../scripts/bd-07-proof/capture-frame-store-v1');
// Synthetic equality topology only: no chain transaction, pool, origin, or raw calldata.
globalThis.fetch=()=>{throw Error('NO_NETWORK_IN_E8_TEST')};
const topology=[[1,1,1,1,0],[2,2,2,2,0],[3,2,2,3,0],[4,3,3,4,1],[5,3,3,5,1],[6,1,1,6,0],[7,3,3,7,1],[8,3,3,8,1],[9,4,4,9,1],[10,3,3,10,1],[11,1,1,11,0],[12,4,4,12,1],[13,2,2,13,0],[14,3,3,14,1],[15,2,2,15,0],[16,5,5,16,0],[17,6,6,17,0],[18,7,7,18,0],[8,6,6,19,0],[19,6,6,20,0],[20,6,6,21,0],[21,7,7,22,0],[22,6,6,23,0],[23,6,6,24,0],[24,6,6,25,0],[25,6,6,26,0],[20,6,6,27,0],[20,6,6,24,0],[26,6,6,28,0],[8,6,6,29,0],[25,6,6,30,0],[27,6,6,31,0],[28,7,7,32,0],[29,6,6,33,0],[30,6,6,34,0],[31,6,6,35,0],[32,7,7,36,0],[33,6,6,37,0],[28,7,7,38,0],[34,6,6,39,0],[35,6,6,40,0],[36,6,6,35,0],[34,6,6,41,0],[37,6,6,42,0],[38,6,6,43,0],[39,8,8,44,0],[40,8,8,45,0],[41,6,6,46,0]];
const hash=s=>'0x'+M.sha(Buffer.from('E8 synthetic '+s)),addr=s=>hash(s).slice(0,42),WETH='0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2';
const words=(...xs)=>'0x'+xs.map(x=>BigInt.asUintN(256,BigInt(x)).toString(16).padStart(64,'0')).join('');
function fixture(){
 const rows=topology.map(([b,p,t,o,w],i)=>{
  const rank=i+1,protocolVersion=rank<=16?'v2':'v3',stratum=rank<=16?'v2-other-root':rank<=32?'v3-direct-root':'v3-other-root',traceSelector=rank>16&&rank<=32?'0x3593564c':'0x12345678';
  const transactionHash=hash('transaction'+rank),eventId='1:'+transactionHash+':0',target=addr('target'+t);
  return {rank,protocolVersion,stratum,traceSelector,transactionHash,eventId,logIndex:0,transactionIndex:0,blockNumber:20000000+b,blockHash:hash('block'+b),parentHash:hash('parent'+b),factoryCreationBlock:20000000,poolAddress:addr('pool'+p),targetContractAddress:target,quoteContractAddress:WETH,token0:w?WETH:target,token1:w?target:WETH,traceRootFrom:addr('origin'+o),traceRootTo:addr('router'),traceInputSha256:M.sha(Buffer.from(traceSelector.slice(2),'hex')),grossReportedWei:'1',poolInputAmountRaw:'1',targetAmountRaw:'1',fundingSignalOnly:'reported-outer-native',traceSingleSource:true,classification:'UNRESOLVED',selectionRankSha256:M.sha(Buffer.from('E8-structural-v1:'+eventId))};
 });
 const jobs=new Map();for(const r of rows)for(const [kind,k] of M.rowKeys(r)){const keyDigest=F.digest(k);if(!jobs.has(keyDigest))jobs.set(keyDigest,{keyDigest,requestKey:k,consumers:[],reuse:null});jobs.get(keyDigest).consumers.push({rank:r.rank,kind});}
 const reuseKeys=new Set();for(const rank of [26,33,42])for(const [kind,k] of M.rowKeys(rows[rank-1]))if(['poolState','targetDecimals','quoteDecimals'].includes(kind))reuseKeys.add(F.digest(k));
 const requestKeys=[{keyDigest:F.digest(M.key('eth_chainId',[])),requestKey:M.key('eth_chainId',[]),consumers:[],reuse:null}],reusedKeys=[],reused=[];
 for(const j of jobs.values()){
  if(!reuseKeys.has(j.keyDigest)){requestKeys.push(j);continue}
  const kind=j.consumers[0].kind,source={source:'E7-accepted-independent-capture',sourceArtifactSha256:M.E7RESULT,sourceRank:1,sourcePairKind:kind==='poolState'?'slot0':kind==='targetDecimals'?'targetDecimals':'wethDecimals',safePairDigest:'0'.repeat(64)};
  const safe=kind==='poolState'?{sqrtPriceX96:(1n<<96n).toString(),tick:0,observationIndex:0,observationCardinality:1,observationCardinalityNext:1,feeProtocol:0,unlocked:true}:{decimals:18};
  j.reuse=source;reusedKeys.push(j);reused.push({keyDigest:j.keyDigest,source,safe});
 }
 const p=M.validateShape({rows,requestKeys,reusedKeys,logicalRequests:426,providerRequestLimit:213,reusedPairs:9,uniqueRequiredPairsBeforeReuse:221,deduplicatedPairs:19,newLabels:0,actualLiveCalls:0,paidBudgetUsd:0,noMerge:true,noPopulationInference:true,noPredictiveClaim:true,infuraEstimatedCredits:16965,alchemyEstimatedBillingCu:4936,alchemyEstimatedThroughputCu:4941,eligibleCounts:{'v2-direct-root':0,'v2-other-root':1512,'v3-direct-root':45,'v3-other-root':156},shortfall:{'v2-direct-root':16,'v2-other-root':0,'v3-direct-root':0,'v3-other-root':0},excludedReasonCounts:{'parent-header-not-captured':107,'prior-E5i-or-E7-reviewed':10,'same-block-factory-creation':38}});
 return {p,reused,qs:M.requests(p),proof:{archiveFramesVerified:1756,archivedRowsVerified:48,traceRowsVerified:104533,traceRootsVerified:48,priorE7RawFramesReverified:100,priorE7PairsReverified:50,actualLiveCalls:0}};
}
const {p,reused,qs,proof}=fixture();
function result(q){
 const m=q.request.method;if(m==='eth_chainId')return '0x1';if(m==='eth_getCode')return '0x';
 if(m==='eth_getTransactionByHash'){const r=p.rows[q.j.consumers[0].rank-1];return {hash:r.transactionHash,blockHash:r.blockHash,blockNumber:'0x'+r.blockNumber.toString(16),transactionIndex:'0x0',from:r.traceRootFrom,to:r.traceRootTo,input:r.traceSelector,type:'0x2',nonce:'0x1',value:'0x1'}}
 const sig=q.request.params[0].data;return sig==='0x313ce567'?words(18):sig==='0x0902f1ac'?words(1,2,3):words(1n<<96n,0,0,1,1,0,1)
}
async function scenario(change={},opts={}){
 let t=0,calls=0;const journal=[],frames=[];
 const r=await G.mockGuarded({p,reused,proof,env:{BD07_PRIMARY_RPC_URL:'https://mainnet.infura.io/v3/fixture_only',BD07_ALCHEMY_RPC_URL:'https://eth-mainnet.g.alchemy.com/v2/fixture_only'},clock:()=>t,pause:ms=>{t+=ms},onJournal:x=>journal.push(x),onCapture:(f,b)=>frames.push([f,b]),fetcher:async(_url,req)=>{
  const q=qs[calls++];assert.deepEqual(JSON.parse(req.body),q.request);assert.equal(req.redirect,'error');t+=17;let status=200,b=JSON.stringify({jsonrpc:'2.0',id:q.request.id,result:result(q)});
  if(change.id===q.request.id){status=change.status??status;if(Object.hasOwn(change,'value'))b=JSON.stringify({jsonrpc:'2.0',id:q.request.id,result:change.value});if(change.body!==undefined)b=change.body}
  return new Response(b,{status});
 },...opts});return {r,journal,frames,calls};
}
test('synthetic E8 complete 426 mocks, 9 reused keys and exact hash/journal coverage',async()=>{
 const {r,journal,frames,calls}=await scenario();assert.equal(r.status,'mock-complete');assert.equal(calls,426);assert.equal(r.pairs.length,213);assert.equal(r.reused.length,9);assert.equal(r.rowsCovered,48);assert.equal(r.actualLiveCalls,0);assert.equal(r.acceptedNewBuyerCount,0);assert.equal(r.ledger.estimatedInfuraCredits,16965);assert.equal(r.ledger.estimatedAlchemyBillingCu,4936);assert.equal(r.ledger.estimatedAlchemyThroughputCu,4941);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'e8-fixture-'));fs.chmodSync(dir,0o700);
 try{for(const [f,b] of frames)fs.writeFileSync(path.join(dir,String(f.id).padStart(3,'0')+'.bin'),b,{mode:0o600});
  assert.equal(G.verifyPrivateCapture(dir,p,r,{normalize:true}).providerPairsRecomputed,213);
  const j=Buffer.from(journal.map(x=>F.canonical(x)+'\n').join(''));assert.equal(G.validateCompleteJournal(p,r,j).journalEntriesRecomputed,852);
  const f=path.join(dir,'001.bin'),b=fs.readFileSync(f);b[0]^=1;fs.writeFileSync(f,b);assert.throws(()=>G.verifyPrivateCapture(dir,p,r,{normalize:true}),/E8_SEAL_HASH/);j[0]^=1;assert.throws(()=>G.validateCompleteJournal(p,r,j));
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
const v2=qs.find(q=>q.role==='independent'&&q.request.method==='eth_call'&&q.request.params[0].data==='0x0902f1ac').request.id,v3=qs.find(q=>q.role==='independent'&&q.request.method==='eth_call'&&q.request.params[0].data==='0x3850c7bd').request.id;
for(const [name,change,fail,opts] of [
 ['429',{id:1,status:429},'E8_RATE_LIMITED'],['402',{id:1,status:402},'E8_PAYMENT_REQUIRED'],['403',{id:1,status:403},'E8_AUTH_REFUSED'],['chain',{id:1,value:'0x2'},'E8_CHAIN_ID'],['duplicate',{id:1,body:'{"jsonrpc":"2.0","id":1,"id":1,"result":"0x1"}'},'E8_STRICT_JSON'],['wrong id',{id:1,body:'{"jsonrpc":"2.0","id":2,"result":"0x1"}'},'E8_RPC_RESPONSE'],['V2 mismatch',{id:v2,value:words(1,3,3)},'E8_INDEPENDENT_MISMATCH'],['V2 zero',{id:v2,value:words(0,3,3)},'E8_V2_RESERVE_ABI'],['V3 null',{id:v3,value:null},'E8_STATE_HEX'],['oversize',{id:1,body:'x'.repeat(524289)},'E8_BODY_LIMIT'],['stalled clock',{},'E8_PACING',{pause:()=>{}}],['journal',{},'E8_JOURNAL',{onJournal:()=>{throw Error('fixture')}}],['capture',{},'E8_CAPTURE',{onCapture:()=>{throw Error('fixture')}}]
])test('refuses '+name+' without retry or acceptance',async()=>{const x=await scenario(change,opts);assert.equal(x.r.status,'blocked');assert.equal(x.r.failure,fail);assert.equal(x.r.actualLiveCalls,0);assert.equal(x.r.acceptedNewBuyerCount,0);assert.ok(x.calls<426)});
test('missing reuse, wrong anchor and changed plan never activate transport',async()=>{
 await assert.rejects(()=>scenario({}, {reused:reused.slice(1)}),/E8_REUSE_COVERAGE/);
 await assert.rejects(()=>scenario({}, {proof:{...proof,traceRootsVerified:47}}),/E8_PREREQUISITE_REQUIRED/);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'e8-plan-'));try{const f=path.join(dir,'p.json');fs.writeFileSync(f,JSON.stringify(p));assert.throws(()=>M.loadPlan(f),/E8_PLAN_HASH/)}finally{fs.rmSync(dir,{recursive:true,force:true})}
});
test('consent hash, exclusive lock and duplicate attempts fail closed',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'e8-lock-'));fs.chmodSync(dir,0o700);
 try{const s='a'.repeat(40),c=G.writeConsent(dir,s);assert.throws(()=>G.writeConsent(dir,s));assert.throws(()=>G.readConsent(dir,s,'b'.repeat(64)));G.lockAttempt(dir,s,c.consentSha256);assert.throws(()=>G.lockAttempt(dir,s,c.consentSha256));assert.throws(()=>G.requireUnused(dir));}finally{fs.rmSync(dir,{recursive:true,force:true})}
});
