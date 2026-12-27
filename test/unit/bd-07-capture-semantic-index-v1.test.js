'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {test:nodeTest}=require('node:test');
const E=require('../../scripts/bd-07-proof/capture-replay-v1.js');
const A2=require('../../scripts/bd-07-proof/capture-acquisition-v1.js');
const F=require('../../scripts/bd-07-proof/capture-frame-store-v1'),S=require('../../scripts/bd-07-proof/capture-semantic-index-v1'),R=require('../../scripts/bd-07-proof/capture-semantic-replay-v1');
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
async function temp(fn){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bd07-e4b-'));try{return await fn(dir);}finally{fs.rmSync(dir,{recursive:true,force:true});}}
const transport=(mutate=(q,r)=>r)=>{let time=0,requests=[];return {requests,clock:()=>time,pause:async n=>{time+=n;},transport:async q=>{requests.push(q);time++;return mutate(q,backend(q));}};};
const split=(q,r)=>q.method==='eth_getLogs'&&q.params[0].address===F2&&BigInt(q.params[0].toBlock)-BigInt(q.params[0].fromBlock)>249n?
 {httpStatus:200,body:{jsonrpc:'2.0',id:q.id,error:{code:-32005,message:'query timeout exceeded'}}}:r;
async function acquire(dir,mutate,options={}){
 const f=transport(mutate),r=await R.acquireFixtureFramed({root:path.join(dir,'store'),indexFile:path.join(dir,'acquire.sqlite'),...f,...options});
 return {r,requests:f.requests,root:path.join(dir,'store')};
}
test('E4b disk-indexed streamed acquisition exactly matches E0/E2 canonical event/pool/coverage/header digests and split ledger',async()=>temp(async dir=>{
 const legacyTransport=transport(split),old=await A2.acquireFixture(legacyTransport);assert.equal(old.completed,true,old.failure);
 const {r,requests,root}=await acquire(dir,split);assert.equal(r.semantic.status,'semantic-fixture-complete',r.semantic.failure);
 assert.deepEqual(requests,legacyTransport.requests);
 for(const k of ['canonicalEventDigest','canonicalPoolDigest','canonicalCoverageDigest'])assert.equal(r.semantic[k],old[k],k);
 const oldReplay=await A2.replayFixture(old,'clean-1');assert.equal(r.semantic.observedHeaderDigest,oldReplay.observedHeaderDigest);
 assert.deepEqual(r.semantic.estimatedAttemptLedger,old.estimatedFixtureLedger);
 assert.equal(r.semantic.counts.v2,3);assert.equal(r.semantic.counts.v3,2);assert.equal(r.semantic.counts.matchedSwaps,5);
 assert.equal(r.semantic.counts.selectedVerified,2);assert.equal(r.semantic.coverageComplete,true);
 assert.equal(r.manifest.estimatedCommittedFrameLedger.logicalRequests,r.semantic.estimatedAttemptLedger.logicalRequests);
 const one=await R.replayFrames(root,path.join(dir,'one.sqlite')),two=await R.replayFrames(root,path.join(dir,'two.sqlite'));
 const ck=await R.replayFrames(root,path.join(dir,'ck.sqlite'),{mode:'interrupted'}),res=await R.replayFrames(root,path.join(dir,'res.sqlite'),{mode:'resume',checkpoint:ck});
 assert.deepEqual(one,two);assert.deepEqual(one,res);assert.equal(res.liveCaptureAccepted,false);
 const bad=structuredClone(ck);bad.partialSemanticDigest='f'.repeat(64);delete bad.checkpointDigest;bad.checkpointDigest=F.digest(bad);
 await assert.rejects(()=>R.replayFrames(root,path.join(dir,'bad.sqlite'),{mode:'resume',checkpoint:bad}));
}));
for(const [label,mutate,code] of [
 ['429',(q,r)=>q.id===5?{httpStatus:429,body:'ignored'}:r,'RATE_LIMITED'],
 ['wrong response ID',(q,r)=>q.id===5?{...r,body:{...r.body,id:999}}:r,'RPC_ENVELOPE_INVALID'],
 ['missing protocol',(q,r)=>q.method==='eth_getLogs'&&q.params[0].topics[0]===TOPIC.v3Swap?{...r,body:{...r.body,result:[]}}:r,'EMPTY_OR_MISSING_PROTOCOL_RESULTS'],
 ['duplicate factory',(q,r)=>q.method==='eth_getLogs'&&q.params[0].address===F2?{...r,body:{...r.body,result:[L[0],L[0]]}}:r,'DUPLICATE_EVENT_ID'],
 ['omitted independent receipt',(q,r)=>q.method==='eth_getBlockReceipts'?{...r,body:{...r.body,result:r.body.result.slice(1)}}:r,'INCOMPLETE_BLOCK_RECEIPTS'],
 ['receipt wrong tx hash',(q,r)=>q.method==='eth_getBlockReceipts'?{...r,body:{...r.body,result:r.body.result.map((x,i)=>i?x:{...x,transactionHash:H(998)})}}:r,'RECEIPT_HEADER_MISMATCH'],
 ['receipt omits target',(q,r)=>q.method==='eth_getBlockReceipts'?{...r,body:{...r.body,result:r.body.result.map(x=>({...x,logs:x.logs.filter(l=>l.address!==P1)}))}}:r,'RECEIPT_TARGET_SET_MISMATCH'],
 ['selected independent header mismatch',(q,r)=>q.role==='independent'&&q.method==='eth_getBlockByNumber'&&q.params[0]!=='finalized'?{...r,body:{...r.body,result:{...r.body.result,parentHash:H(88)}}}:r,'INDEPENDENT_HEADER_MISMATCH']
])test('E4b rejects '+label+' and seals blocked store',async()=>temp(async dir=>{
 const {r,root}=await acquire(dir,mutate);assert.equal(r.semantic.status,'blocked');assert.equal(r.semantic.failure,code);assert.equal(r.semantic.coverageComplete,false);
 assert.equal(r.manifest.status,'blocked');assert.equal((await F.verifyStore(root)).integrityVerified,true);
 await assert.rejects(()=>R.replayFrames(root,path.join(dir,'replay.sqlite')));
}));
test('E4b index event cap refuses insertion; frame store remains blocked',async()=>temp(async dir=>{
 const {r}=await acquire(dir,undefined,{indexOptions:{maxEvents:1}});assert.equal(r.semantic.failure,'INDEX_EVENT_LIMIT');assert.equal(r.manifest.status,'blocked');
}));
test('E4b SQLite page cap refuses disk growth and no full evidence claim',async()=>temp(async dir=>{
 const padding='ab'.repeat(20000);
 const {r}=await acquire(dir,(q,x)=>q.method==='eth_getBlockByNumber'&&q.params[0]!=='finalized'?{...x,body:{...x.body,result:{...x.body.result,fixturePadding:padding}}}:x,{indexOptions:{maxPages:16}});
 assert.equal(r.semantic.status,'blocked');assert.equal(r.semantic.failure,'INDEX_DISK_EXHAUSTED');assert.equal(r.manifest.status,'blocked');
}));
test('E4b real separate process restart reads durable prefix checkpoint, clean1/clean2/resume exact summaries, no network',async()=>temp(async dir=>{
 const {r,root}=await acquire(dir,split);assert.equal(r.semantic.status,'semantic-fixture-complete');
 const cli=path.resolve(__dirname,'../../scripts/bd-07-proof/capture-semantic-replay-v1.js'),out=path.join(dir,'out'),shim=path.join(dir,'no-fetch.cjs');
 fs.writeFileSync(shim,"global.fetch=()=>{throw Error('network forbidden')};");
 for(const mode of ['clean-1','clean-2','interrupted','resume','finalize']){
  const p=spawnSync(process.execPath,['--require',shim,cli,mode,root,out],{encoding:'utf8',timeout:10000});assert.equal(p.status,mode==='interrupted'?10:0,p.stderr||p.stdout);
 }
 const m=JSON.parse(fs.readFileSync(path.join(out,'semantic-replay-manifest.json')));assert.equal(m.offlineFixtureReplayVerified,true);assert.equal(m.liveCaptureAccepted,false);
 assert.equal(m.canonicalEventDigest,r.semantic.canonicalEventDigest);
}));
test('E4b valid freshly resealed frames with altered method params still fail independent semantic schedule',async()=>temp(async dir=>{
 const {r,root}=await acquire(dir);assert.equal(r.semantic.status,'semantic-fixture-complete');
 const read=F.openReader(root),other=path.join(dir,'tampered'),writer=F.createWriter(other);
 for await(const a of read.frames()){if(a.seq===5)a.params[0].fromBlock=tag(P.fromBlock+1);await writer.append(a);}
 writer.seal({sourceClass:'offline-fixture',status:'fixture-complete',metadata:read.manifest.metadata});
 assert.equal((await F.verifyStore(other)).integrityVerified,true);
 await assert.rejects(()=>R.replayFrames(other,path.join(dir,'tampered.sqlite')));
}));
test('E4b extra unrelated-receipt log relabeled as target fails exact bidirectional swap comparison',async()=>temp(async dir=>{
 const {r}=await acquire(dir,(q,x)=>{
  if(q.method==='eth_getBlockReceipts'&&q.params[0]===tag(b2)){
   const row=x.body.result.find(v=>v.logs.some(l=>l.address===A(999)));
   const extra=row.logs.find(l=>l.address===A(999));extra.address=P1;extra.topics=[TOPIC.v2Swap,H(300),H(301)];extra.data='0x'+W(1)+W(0)+W(0)+W(2);
  }return x;
 });
 assert.equal(r.semantic.failure,'RECEIPT_SWAP_SET_MISMATCH');assert.equal(r.semantic.coverageComplete,false);
}));
test('E4b exact legacy importer rejects arbitrary input and cannot seal a replayable store',async()=>temp(async dir=>{
 const wrong=path.join(dir,'wrong.zip'),out=path.join(dir,'store');fs.writeFileSync(wrong,'not the pinned archive');
 const cli=path.resolve(__dirname,'../../scripts/bd-07-proof/import-blocked-e3-frames-v1.js');
 const r=spawnSync(process.execPath,[cli,wrong,out],{encoding:'utf8',timeout:10000});
 assert.equal(r.status,1);assert.match(r.stderr,/LEGACY_FRAME_IMPORT_REFUSED/);
 assert.throws(()=>F.openReader(out));
}));
