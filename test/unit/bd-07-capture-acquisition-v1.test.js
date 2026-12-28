'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {test:nodeTest}=require('node:test');
const E=require('../../scripts/bd-07-proof/capture-replay-v1.js');
const A2=require('../../scripts/bd-07-proof/capture-acquisition-v1.js');
function test(name,fn){if(typeof global.it==='function')global.it(name,function(){this.timeout(20000);return fn();});else nodeTest(name,fn);}
const P=E.PLAN,W=n=>BigInt(n).toString(16).padStart(64,'0'),H=n=>'0x'+W(n),A=n=>'0x'+BigInt(n).toString(16).padStart(40,'0'),tag=n=>'0x'+n.toString(16);
const F2=P.factories.v2,F3=P.factories.v3,P1=A(100),P2=A(101),P3=A(102),T0=A(200),T1=A(201);
const tx=(n,i)=>H(BigInt(n)*100n+BigInt(i));
const b0=P.fromBlock+1,b1=P.fromBlock+249,b2=P.fromBlock+250,b3=P.toBlock;
const TOPIC=E.TOPIC;
function log(addr,n,index,txi,topics,data){return {address:addr,blockNumber:tag(n),blockHash:H(n),transactionHash:tx(n,txi),transactionIndex:tag(txi),logIndex:tag(index),topics,data:'0x'+data,removed:false};}
const L=[
 log(F2,b0,0,0,[TOPIC.v2Created,H(BigInt(T0)),H(BigInt(T1))],W(BigInt(P1))+W(1)),
 log(F2,b0,1,0,[TOPIC.v2Created,H(BigInt(T0)),H(BigInt(T1))],W(BigInt(P2))+W(2)),
 log(P1,b0,2,1,[TOPIC.v2Swap,H(BigInt(A(300))),H(BigInt(A(301)))],W(5)+W(0)+W(0)+W(8)),
 log(F3,b1,0,0,[TOPIC.v3Created,H(BigInt(T0)),H(BigInt(T1)),H(3000)],W(60)+W(BigInt(P3))),
 log(P1,b2,0,0,[TOPIC.v2Swap,H(BigInt(A(300))),H(BigInt(A(301)))],W(9)+W(0)+W(0)+W(11)),
 log(P2,b2,1,0,[TOPIC.v2Swap,H(BigInt(A(300))),H(BigInt(A(301)))],W(10)+W(0)+W(0)+W(12)),
 log(P3,b2,2,1,[TOPIC.v3Swap,H(BigInt(A(300))),H(BigInt(A(301)))],W((1n<<256n)-7n)+W(11)+W(12345678)+W(987654)+W((1n<<256n)-60n)),
 log(A(999),b2,3,2,[],W(0)), // unrelated receipt log, must not enter swap set
 log(P3,b3,0,0,[TOPIC.v3Swap,H(BigInt(A(300))),H(BigInt(A(301)))],W(6)+W((1n<<256n)-5n)+W(42)+W(33)+W(2))
];
const poolFixture=[{protocolVersion:'v2',poolAddress:P1,creationBlock:b0},{protocolVersion:'v2',poolAddress:P2,creationBlock:b0},{protocolVersion:'v3',poolAddress:P3,creationBlock:b1}];
const txCounts=new Map([[b0,3],[b1,1],[b2,3],[b3,1]]);
function header(n){return {number:tag(n),hash:H(n),parentHash:H(n-1),transactions:Array.from({length:txCounts.get(n)||0},(_,i)=>tx(n,i))};}
function receipts(n){return header(n).transactions.map((h,i)=>({transactionHash:h,transactionIndex:tag(i),blockNumber:tag(n),blockHash:H(n),status:n===b0&&i===2?'0x0':'0x1',logs:L.filter(l=>Number(BigInt(l.blockNumber))===n&&Number(BigInt(l.transactionIndex))===i)}));}
function backend(req){
 const {role,method,params,id}=req;
 let result;
 if(method==='eth_chainId')result='0x1';
 else if(method==='eth_getBlockByNumber')result=header(params[0]==='finalized'?P.toBlock+100:Number(BigInt(params[0])));
 else if(method==='eth_getLogs'){
  const f=params[0],addresses=Array.isArray(f.address)?f.address:[f.address];
  result=L.filter(l=>addresses.includes(l.address)&&l.topics[0]===f.topics[0]&&BigInt(l.blockNumber)>=BigInt(f.fromBlock)&&BigInt(l.blockNumber)<=BigInt(f.toBlock)).reverse();
 }else if(method==='eth_getBlockReceipts')result=receipts(Number(BigInt(params[0]))).reverse();
 else if(method==='eth_getTransactionReceipt')result=[...txCounts.keys()].flatMap(receipts).find(r=>r.transactionHash===params[0]);
 else throw Error('fixture method unsupported');
 return {httpStatus:200,body:{jsonrpc:'2.0',id,result:structuredClone(result)}};
}
const limit=(req,message='query timeout exceeded',code=-32005)=>({httpStatus:200,body:{jsonrpc:'2.0',id:req.id,error:{code,message}}});
async function acquire(mutate=(req,r)=>r,options={}){
 let time=0,calls=[];
 const pack=await A2.acquireFixture({clock:()=>time,pause:async ms=>{time+=options.stalled?0:ms;},transport:async req=>{
  calls.push(req);time+=1;return mutate(req,backend(req),calls);
 }});
 assert.equal(pack.estimatedFixtureLedger.logicalRequests,calls.length);
 return {pack,calls};
}
test('E2: injected offline fixture only, direct acquisition and deterministic immutable replay',async()=>{
 const {pack}=await acquire();
 assert.equal(pack.completed,true,pack.failure);assert.equal(pack.liveCalls,0);
 assert.deepEqual(pack.counts,{pools:3,events:5,coverage:5});
 assert.equal(pack.estimatedFixtureLedger.logicalRequests,pack.projectedFixture.records.length);
 assert.equal(await A2.verifyFixture(pack),true);
 const c1=await A2.replayFixture(pack,'clean-1'),c2=await A2.replayFixture(pack,'clean-2'),
  ck=await A2.replayFixture(pack,'interrupted'),resume=await A2.replayFixture(pack,'resume',ck);
 assert.deepEqual(c1,c2);assert.deepEqual(c1,resume);
 assert.equal(resume.independentLiveMultiReplayVerified,false);assert.equal(resume.liveCaptureAccepted,false);
 assert.equal(c1.canonicalEventDigest,pack.canonicalEventDigest);
 const bad=structuredClone(ck);bad.projectionCheckpoint.cursor++;
 await assert.rejects(()=>A2.replayFixture(pack,'resume',bad));
});
test('E2: deterministic limit splits time then singleton address, exact leaf union and actual extra calls accounted',async()=>{
 const plain=(await acquire()).pack;
 const {pack}=await acquire((req,r)=>{
  if(req.method!=='eth_getLogs')return r;
  const f=req.params[0],span=Number(BigInt(f.toBlock)-BigInt(f.fromBlock))+1;
  if(f.address===F2&&span>250)return limit(req);
  const isV2Array=Array.isArray(f.address)&&f.address.length===2&&f.topics[0]===TOPIC.v2Swap;
  if(isV2Array&&Number(BigInt(f.fromBlock))<=b0&&Number(BigInt(f.toBlock))>=b0)return limit(req);
  return r;
 });
 assert.equal(pack.completed,true,pack.failure);
 assert.ok(pack.partitions.some(s=>s.parent.lo===s.parent.hi&&s.parent.addresses.length===2));
 assert.ok(pack.partitions.length>2);
 assert.ok(pack.estimatedFixtureLedger.logicalRequests>plain.estimatedFixtureLedger.logicalRequests);
 assert.equal(pack.canonicalEventDigest,plain.canonicalEventDigest);assert.equal(pack.canonicalPoolDigest,plain.canonicalPoolDigest);assert.equal(pack.canonicalCoverageDigest,plain.canonicalCoverageDigest);
 assert.equal(await A2.verifyFixture(pack),true);
});
test('E2: exact capped response is split and retained as non-coverage attempt; immutable replay verifies',async()=>{
 const {pack}=await acquire((req,r)=>{
  if(req.method==='eth_getLogs'&&req.params[0].address===F2&&req.params[0].fromBlock===tag(P.fromBlock)&&req.params[0].toBlock===tag(P.toBlock)){
   return {...r,body:{...r.body,result:Array(10000).fill(L[0])}};
  }return r;
 });
 assert.equal(pack.completed,true,pack.failure);
 const capped=pack.attempts.find(a=>a.outcome==='QUERY_RESULT_CAP');
 assert.equal(capped.resultCount,10000);assert.equal(capped.resultDigest,E.digest(capped.result));
 assert.equal(await A2.verifyFixture(pack),true);
});
for(const [name,mutate,code] of [
 ['HTTP429',(q,r)=>q.id===5?{httpStatus:429,body:'retry'}:r,'RATE_LIMITED'],
 ['HTTP402',(q,r)=>q.id===5?{httpStatus:402}:r,'PAYMENT_REQUIRED'],
 ['generic limit',(q,r)=>q.id===5?limit(q,'too many requests') :r,'RPC_PROVIDER_ERROR'],
 ['generic -32005',(q,r)=>q.id===5?limit(q,'limit exceeded'):r,'RPC_PROVIDER_ERROR'],
 ['invalid envelope',(q,r)=>q.id===5?{...r,body:{jsonrpc:'2.0',id:77,result:[]}}:r,'RPC_ENVELOPE_INVALID'],
 ['malformed body',(q,r)=>q.id===5?{...r,body:'fixture html'}:r,'RPC_ENVELOPE_INVALID'],
 ['singleton still limited',(q,r)=>q.method==='eth_getLogs'&&q.params[0].address===F2?limit(q):r,'UNSPLITTABLE_LOG_COVERAGE_UNKNOWN'],
 ['scope spill',(q,r)=>q.method==='eth_getLogs'&&q.params[0].address===F2?{...r,body:{...r.body,result:[L[3]]}}:r,'LOG_OUTSIDE_SHARD'],
 ['duplicate factory evidence',(q,r)=>q.method==='eth_getLogs'&&q.params[0].address===F2?{...r,body:{...r.body,result:[L[0],L[0]]}}:r,'DUPLICATE_EVENT_ID'],
 ['missing V3 swaps',(q,r)=>q.method==='eth_getLogs'&&q.params[0].topics[0]===TOPIC.v3Swap?{...r,body:{...r.body,result:[]}}:r,'EMPTY_OR_MISSING_PROTOCOL_RESULTS'],
 ['missing receipt',(q,r)=>q.method==='eth_getBlockReceipts'?{...r,body:{...r.body,result:r.body.result.slice(1)}}:r,'INCOMPLETE_BLOCK_RECEIPTS'],
 ['independent header mismatch',(q,r)=>q.role==='independent'&&q.method==='eth_getBlockByNumber'&&q.params[0]!=='finalized'?{...r,body:{...r.body,result:{...r.body.result,parentHash:H(123)}}}:r,'INDEPENDENT_HEADER_MISMATCH']
])test('E2 rejects '+name+' without hidden fallback or retry',async()=>{
 const {pack}=await acquire(mutate);assert.equal(pack.completed,false);assert.equal(pack.failure,code);assert.equal(pack.liveCaptureAccepted,false);
 assert.equal(pack.estimatedFixtureLedger.httpEnvelopes,pack.estimatedFixtureLedger.logicalRequests);
});
test('E2: mutation of attempt/result even with resealed outer digest fails deterministic reconstruction',async()=>{
 const {pack}=await acquire();
 const bad=structuredClone(pack),attempt=bad.attempts.find(r=>r.method==='eth_getLogs'&&r.outcome==='success');
 attempt.result=[];const {manifestDigest,...body}=bad;bad.manifestDigest=E.digest(body);
 await assert.rejects(()=>A2.verifyFixture(bad),/TRANSCRIPT_REPLAY_MISMATCH|ATTEMPT_LEDGER_MISMATCH/);
});
test('E2: clock stall fails closed before issuing another call',async()=>{
 const {pack,calls}=await acquire((q,r)=>r,{stalled:true});assert.equal(calls.length,1);assert.equal(pack.failure,'FIXTURE_PACING_FAILED');
});
test('E2: no default transport',async()=>assert.rejects(()=>A2.acquireFixture(),/OFFLINE_FIXTURE_TRANSPORT_REQUIRED/));
test('E2: dense observed log inventory refuses mandatory work before issuing header or receipt collection',async()=>{
 const {pack,calls}=await acquire((q,r)=>{
  if(q.method==='eth_getLogs'&&q.params[0].topics[0]===TOPIC.v2Swap){
   const f=q.params[0],a=Number(BigInt(f.fromBlock)),b=Number(BigInt(f.toBlock));
   return {...r,body:{...r.body,result:Array.from({length:b-a+1},(_,i)=>a+i).filter(n=>n>=b0).map(n=>log(P1,n,0,0,[TOPIC.v2Swap,H(300),H(301)],W(1)+W(0)+W(0)+W(2)))}};
  }return r;
 });
 assert.equal(pack.completed,false);assert.equal(pack.failure,'BUDGET_EXHAUSTED');
 assert.ok(calls.length<2000);assert(calls.every(q=>q.method==='eth_chainId'||q.method==='eth_getLogs'||q.params[0]==='finalized'));
 assert(pack.admissions.every(a=>a.projected.logicalRequests<=2000));
});
test('E2: real offline process interruption exit 10 and durable checkpoint/clean replay equality',async()=>{
 const {pack}=await acquire();
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bd07-e2-fixture-'));
 try{
  const file=path.join(dir,'capture.json'),output=path.join(dir,'result'),block=path.join(dir,'no-network.cjs');
  fs.writeFileSync(file,JSON.stringify(pack));fs.writeFileSync(block,"global.fetch=()=>{throw Error('network forbidden')};");
  const cli=path.resolve(__dirname,'../../scripts/bd-07-proof/capture-acquisition-v1.js');
  for(const mode of ['clean-1','clean-2','interrupted','resume','finalize']){
   const r=spawnSync(process.execPath,['--require',block,cli,mode,file,output],{encoding:'utf8',timeout:10000});
   assert.equal(r.status,mode==='interrupted'?10:0,r.stderr||r.stdout);
  }
  const final=JSON.parse(fs.readFileSync(path.join(output,'acquisition-replay-manifest.json')));
  assert.equal(final.fixtureReplayVerified,true);assert.equal(final.independentLiveMultiReplayVerified,false);assert.equal(final.liveCaptureAccepted,false);
  assert.equal(final.actualFixtureAttemptLedger.logicalRequests,pack.estimatedFixtureLedger.logicalRequests);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('E2: ordinary E0 fixture validator still refuses a capped unsplit root',async()=>{
 const {pack}=await acquire();
 const root=structuredClone(pack.projectedFixture.records);
 const factory=root.find(q=>q.method==='eth_getLogs'&&q.params[0].address===F2);
 factory.response.result=Array(10000).fill(factory.response.result[0]);
 assert.throws(()=>E.verifyCapture(E.sealFixture(root)),/FACTORY_COVERAGE_UNKNOWN/);
});
