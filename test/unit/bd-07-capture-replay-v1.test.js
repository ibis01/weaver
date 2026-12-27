'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {test:nodeTest}=require('node:test');
const E=require('../../scripts/bd-07-proof/capture-replay-v1.js');
const CLI=path.resolve(__dirname,'../../scripts/bd-07-proof/capture-replay-v1.js');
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
function records(groupSize=P.addressGroupSize){
 const r=[];let t=0;
 function add(role,method,params,result){
  const seq=r.length+1;t+=role==='primary'?1500:2000;
  r.push({seq,role,method,params,requestId:seq,issuedAtMs:t,completedAtMs:t+10,httpStatus:200,response:{jsonrpc:'2.0',id:seq,result}});t+=10;
 }
 for(const role of ['primary','independent']){add(role,'eth_chainId',[],'0x1');add(role,'eth_getBlockByNumber',['finalized',false],header(P.toBlock+100));}
 for(const v of ['v2','v3']){const address=P.factories[v],topic=TOPIC[v+'Created'];add('primary','eth_getLogs',[{address,fromBlock:tag(P.fromBlock),toBlock:tag(P.toBlock),topics:[topic]}],L.filter(l=>l.address===address));}
 for(const s of E.planShards(poolFixture,groupSize))add('primary','eth_getLogs',s.params,L.filter(l=>Object.hasOwn(s.starts,l.address)&&Number(BigInt(l.blockNumber))>=s.lo&&Number(BigInt(l.blockNumber))<=s.hi).reverse());
 for(const n of [b0,b1,b2,b3])add('primary','eth_getBlockByNumber',[tag(n),false],header(n));
 for(const n of [b0,b2,b3])add('independent','eth_getBlockReceipts',[tag(n)],receipts(n).reverse());
 add('primary','eth_getTransactionReceipt',[tx(b0,1)],receipts(b0)[1]);add('independent','eth_getBlockByNumber',[tag(b0),false],header(b0));
 add('primary','eth_getTransactionReceipt',[tx(b2,1)],receipts(b2)[1]);add('independent','eth_getBlockByNumber',[tag(b2),false],header(b2));
 return JSON.parse(JSON.stringify(r));
}
const pack=()=>E.sealFixture(records());
function bulk(r){return r.find(x=>x.method==='eth_getBlockReceipts'&&x.params[0]===tag(b0));}
function groupQuery(r){return r.find(x=>x.method==='eth_getLogs'&&Array.isArray(x.params[0].address)&&x.response.result.length>0);}
function mutation(fn,pattern){const r=records();fn(r);assert.throws(()=>E.verifyCapture(E.sealFixture(r)),pattern);}
test('capture fixture: pinned leading prefix, exact parent evidence hashes and distinct labels',()=>{
 assert.equal(P.fromBlock,20000000);assert.equal(P.toBlock,20000999);assert.equal(P.requestCeiling,2000);assert.equal(P.paidBudgetUsd,0);
 const v=E.verifyCapture(pack());assert.equal(v.rows.length,5);assert.equal(v.pools.length,3);assert.equal(v.cross.length,2);
 assert.equal(v.ledger.logicalRequests,v.acquisitionCounts.minimumLogicalCalls);
 assert.equal(v.acquisitionCounts.B,3);assert.equal(v.acquisitionCounts.H,4);
 const m=E.offlineReplay(pack(),'clean-1');assert.equal(m.liveCalls,0);assert.equal(m.originalFullProofAccepted,false);assert.equal(m.originalStageAccepted,false);assert.equal(m.liveCaptureAccepted,false);
 assert.equal(m.counts.v2,3);assert.equal(m.counts.v3,2);
});
test('differential single address versus grouped shards: exact canonical rows, pools, coverage and headers',()=>{
 const grouped=E.verifyCapture(pack()),single=E.verifyCapture(E.sealFixture(records(1)),{referenceGroupSize:1});
 for(const k of ['rows','pools','coverage','headers','cross'])assert.equal(E.digest(grouped[k]),E.digest(single[k]),k);
 assert.ok(grouped.acquisitionCounts.Q<single.acquisitionCounts.Q);
 assert.ok(grouped.ledger.logicalRequests<single.ledger.logicalRequests);
 const c=E.coverageFor(poolFixture,E.planShards(poolFixture));
 assert.equal(c.length,3);assert.ok(c.every(x=>x.to===P.toBlock));
 const missing=E.planShards(poolFixture).slice(1);assert.throws(()=>E.coverageFor(poolFixture,missing),/COVERAGE_GAP_OR_OVERLAP/);
});
test('capture digest tampering and unverified live label are refused',()=>{
 const p=pack();p.records[0].response.result='0x2';assert.throws(()=>E.verifyCapture(p),/CAPTURE_MANIFEST_MISMATCH/);
 const live={...pack(),fixtureOnly:false};assert.throws(()=>E.verifyCapture(live),/CAPTURE_MANIFEST_MISMATCH/);
});
for(const [name,change,pattern] of [
 ['wrong chain',r=>{r[0].response.result='0x2';},/CHAIN_ID_MISMATCH/],
 ['wrong RPC id',r=>{r[0].response.id=2;},/INVALID_RPC_EVIDENCE/],
 ['HTTP rate limit',r=>{r[0].httpStatus=429;},/INVALID_RPC_EVIDENCE/],
 ['unexpected capture field',r=>{r[0].endpoint='https://not-allowed.invalid';},/UNEXPECTED_CAPTURE_FIELD/],
 ['insufficient pacing',r=>{r[1].issuedAtMs=r[0].completedAtMs+1;r[1].completedAtMs=r[1].issuedAtMs+1;},/FIXTURE_PACING_VIOLATION/],
 ['missing group shard',r=>{const at=r.indexOf(groupQuery(r));r.splice(at,1);r.forEach((v,i)=>{v.seq=v.requestId=v.response.id=i+1;});},/MISSING_OR_REUSED_REQUEST_EVIDENCE/],
 ['wrong group scope',r=>{groupQuery(r).response.result[0].address=A(777);},/SWAP_OUT_OF_SCOPE/],
 ['duplicate swap',r=>{const g=groupQuery(r);g.response.result.push({...g.response.result[0]});},/DUPLICATE_EVENT_ID/],
 ['short receipt array',r=>{bulk(r).response.result.pop();},/INCOMPLETE_BLOCK_RECEIPTS/],
 ['extra receipt',r=>{bulk(r).response.result.push({...bulk(r).response.result[0]});},/INCOMPLETE_BLOCK_RECEIPTS/],
 ['null receipt array',r=>{bulk(r).response.result=null;},/INCOMPLETE_BLOCK_RECEIPTS/],
 ['receipt block mismatch',r=>{bulk(r).response.result[0].blockHash=H(1);},/RECEIPT_HEADER_MISMATCH/],
 ['receipt tx index mismatch',r=>{bulk(r).response.result[0].transactionIndex='0x1';},/RECEIPT_HEADER_MISMATCH/],
 ['receipt log identity mismatch',r=>{bulk(r).response.result.find(x=>x.logs.length).logs[0].transactionHash=H(1);},/LOG_HEADER_MISMATCH|RECEIPT_LOG_IDENTITY_MISMATCH/],
 ['failed receipt carries logs',r=>{bulk(r).response.result.find(x=>x.logs.length).status='0x0';},/FAILED_RECEIPT_HAS_LOGS/],
 ['receipt global log gap',r=>{bulk(r).response.result.find(x=>x.logs.length).logs[0].logIndex='0x9';},/BLOCK_LOG_INDEX_GAP_OR_DUPLICATE/],
 ['omitted event from captured log query',r=>{const g=r.find(x=>x.method==='eth_getLogs'&&Array.isArray(x.params[0].address)&&x.response.result.length>=2);g.response.result.pop();},/RECEIPT_SWAP_SET_MISMATCH|UNEXPECTED_REQUEST_EVIDENCE/],
 ['selected provider receipt mismatch',r=>{r.find(x=>x.method==='eth_getTransactionReceipt').response.result.logs[0].data='0x';},/INDEPENDENT_RECEIPT_MISMATCH/],
 ['independent header mismatch',r=>{r.find(x=>x.role==='independent'&&x.method==='eth_getBlockByNumber'&&x.params[0]===tag(b0)).response.result.parentHash=H(0);},/INDEPENDENT_HEADER_MISMATCH/]
])test('capture rejects '+name,()=>mutation(change,pattern));
test('logical budget and weighted costs: HTTP batch of 100 is not one logical request',()=>{
 let state=E.budget();state=E.debit(state,'primary',Array(100).fill('eth_getTransactionReceipt'),{httpBatch:true});
 assert.equal(state.logicalRequests,100);assert.equal(state.httpEnvelopes,1);assert.equal(state.primaryCredits,8000);assert.equal(state.batchEnvelopeCreditUnknown,true);
 state=E.debit(state,'independent',['eth_getBlockReceipts']);assert.equal(state.independentBillingCu,20);assert.equal(state.independentThroughputCu,500);
 assert.throws(()=>E.debit(state,'primary',['eth_getBlockReceipts']),/RPC_METHOD_NOT_ALLOWED/);
 let s=E.budget();for(let i=0;i<2000;i++)s=E.debit(s,'primary',['eth_getLogs']);
 assert.equal(s.logicalRequests,2000);assert.equal(s.primaryCredits,510000);
 assert.throws(()=>E.debit(s,'primary',['eth_chainId']),/BUDGET_EXHAUSTED/);
 assert.throws(()=>E.reserveKnown(s,[{role:'independent',method:'eth_getBlockReceipts'}]),/BUDGET_EXHAUSTED/);
});
test('real offline CLI clean1/2 interruption=10 resume/finalize using same sealed fixture bytes, no network',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bd07-capture-fixture-'));
 try{
  const file=path.join(dir,'capture.json'),results=path.join(dir,'results'),block=path.join(dir,'no-fetch.cjs');
  fs.writeFileSync(file,JSON.stringify(pack()));fs.writeFileSync(block,"global.fetch=()=>{throw Error('network forbidden')};");
  for(const mode of ['clean-1','clean-2','interrupted','resume','finalize']){
   const p=spawnSync(process.execPath,['--require',block,CLI,mode,file,results],{encoding:'utf8',timeout:10000});
   assert.equal(p.status,mode==='interrupted'?10:0,p.stderr||p.stdout);
  }
  const final=JSON.parse(fs.readFileSync(path.join(results,'fixture-replay-manifest.json')));
  assert.equal(final.fixtureReplayVerified,true);assert.equal(final.independentLiveMultiReplayVerified,false);
  assert.equal(final.originalFullProofAccepted,false);assert.equal(final.originalStageAccepted,false);assert.equal(final.liveCaptureAccepted,false);
  const ck=JSON.parse(fs.readFileSync(path.join(results,'fixture-checkpoint.json')));assert.ok(ck.rows.length>0);ck.cursor++;
  assert.throws(()=>E.offlineReplay(pack(),'resume',ck),/CHECKPOINT_BINDING_MISMATCH/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('archived partial benchmark reproduces exact receipt cost-density observations without live reads',()=>{
 // Use the exact independently verified raw ZIP; unzip is read-only.
 const zip=path.resolve(__dirname,'../../docs/bd-07-proof/stage-proof-evidence/run-52148439486/diagnostics.zip');
 const p=spawnSync('unzip',['-p',zip,'clean-1-checkpoint.json'],{encoding:'utf8',maxBuffer:2*1024*1024});assert.equal(p.status,0,p.stderr);
 const ck=JSON.parse(p.stdout),txByBlock=new Map();
 for(const r of ck.rows){if(!txByBlock.has(r.blockNumber))txByBlock.set(r.blockNumber,new Set());txByBlock.get(r.blockNumber).add(r.transactionHash);}
 const counts=[...txByBlock.values()].map(x=>x.size).sort((a,b)=>a-b);
 const n=counts.reduce((a,b)=>a+b,0);assert.equal(n,360);assert.equal(counts.length,146);assert.equal(counts[72],1);assert.equal(counts.at(-1),28);
 assert.equal(n*80,28800);assert.equal(counts.length*1000,146000);assert.equal(counts.reduce((s,c)=>s+Math.min(c*80,1000),0),26880);
 assert.equal(counts.reduce((s,c)=>s+(c>=13?1:c),0),290);
 assert.equal(n*20,7200);assert.equal(counts.length*20,2920);assert.equal(counts.length*500,73000);
 assert.ok(3*(593+counts.length)>P.requestCeiling);
});
test('strict decoded rows match existing original decoder on the exact same normalized fixture events',()=>{
 const v=E.verifyCapture(pack()),temp=fs.mkdtempSync(path.join(os.tmpdir(),'bd07-decode-reference-'));
 try{
  const source=path.resolve(__dirname,'../../scripts/bd-07-proof/run-proof.js');
  const input={pools:v.pools,logs:L.filter(x=>[P1,P2,P3].includes(x.address)).map(x=>({...x,blockNumber:Number(BigInt(x.blockNumber)),transactionIndex:Number(BigInt(x.transactionIndex)),logIndex:Number(BigInt(x.logIndex))}))};
  const script="const fs=require('fs'),ref=require(process.argv[1]);const {pools,logs}=JSON.parse(fs.readFileSync(0,'utf8'));console.log(JSON.stringify(logs.map(l=>ref.decodeSwap(l,pools.find(p=>p.poolAddress===l.address)))));";
  const out=spawnSync(process.execPath,['-e',script,source],{encoding:'utf8',input:JSON.stringify(input),env:{...process.env,BD07_RESULTS_ROOT:temp}});
  assert.equal(out.status,0,out.stderr);assert.deepEqual(JSON.parse(out.stdout),v.rows);
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
test('nonempty V2 and V3 are required; unknown capture fields cannot be used to relabel fixture',()=>{
 const r=records();for(const x of r)if(x.method==='eth_getLogs'&&Array.isArray(x.params[0].address)&&x.params[0].topics[0]===TOPIC.v3Swap)x.response.result=[];
 assert.throws(()=>E.verifyCapture(E.sealFixture(r)),/EMPTY_OR_MISSING_PROTOCOL_RESULTS/);
 assert.throws(()=>E.verifyCapture({...pack(),liveCaptureAccepted:true}),/CAPTURE_MANIFEST_MISMATCH/);
});
