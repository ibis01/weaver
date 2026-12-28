'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {test:nodeTest}=require('node:test');
const E=require('../../scripts/bd-07-proof/capture-replay-v1.js');
const A3=require('../../scripts/bd-07-proof/capture-framed-live-v1.js'),F=require('../../scripts/bd-07-proof/capture-frame-store-v1');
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
function header(n){return {number:tag(n),hash:H(n),parentHash:H(n-1),timestamp:tag(1700000000+n),receiptsRoot:H(n+77),transactions:Array.from({length:txCounts.get(n)||0},(_,i)=>tx(n,i))};}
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
const env={GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:A3.BRANCH,GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:'a'.repeat(40),BD07_FRAME_CAPTURE_APPROVED_SHA:'a'.repeat(40),
 BD07_FRAME_CAPTURE_FREE_TIER_CONFIRMED:'true',BD07_FRAME_CAPTURE_VERSION:'v1',BD07_PRIMARY_RPC_URL:'https://mainnet.infura.io/v3/fixture-only',BD07_ALCHEMY_RPC_URL:'https://eth-mainnet.g.alchemy.com/v2/fixture-only'};
async function temp(fn){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bd07-e4c-'));try{return await fn(dir);}finally{fs.rmSync(dir,{recursive:true,force:true});}}
async function run(dir,mutate=(req,r)=>r,options={}){
 let time=100,calls=[];
 const root=path.join(dir,'capture'),pack=await A3.mockCapture({env:{...env,...options.env},root,indexFile:path.join(dir,'capture.sqlite'),
  limits:options.limits,indexOptions:options.indexOptions,clock:()=>time,pause:async ms=>{time+=ms+(options.jitter??3);},
  fetcher:async(url,init)=>{
   const q=JSON.parse(init.body);q.role=new URL(url).hostname==='mainnet.infura.io'?'primary':'independent';assert.equal(q.id,calls.length+1);assert.equal(init.redirect,'error');calls.push(q);time+=5;
   const r=mutate(q,backend(q),calls);return new Response(typeof r.body==='string'?r.body:JSON.stringify(r.body),{status:r.httpStatus,headers:r.headers??{}});
  }});
 assert.equal(pack.issuedHttpEnvelopes,calls.length);assert.equal(pack.liveCalls,0);assert.equal(pack.fixtureOnly,true);
 assert(!JSON.stringify(pack).includes('fixture-only'));assert.equal(pack.originalFullProofAccepted,false);assert.equal(pack.originalStageAccepted,false);assert.equal(pack.liveCaptureAccepted,false);
 return {pack,calls,root};
}
test('E4c guarded mock full HTTP transport, durable journal, exact frame semantics and offline restart',async()=>temp(async dir=>{
 const {pack,root}=await run(dir,(q,r)=>{
  if(q.method==='eth_getBlockByNumber')r.body.result.untrusted='fixture-only';
  if(q.method==='eth_getBlockReceipts')r.body.result[0].untrusted='fixture-only';
  return r;
 });
 assert.equal(pack.captureComplete,true,pack.failure);assert.equal(pack.evidenceMode,'mock-guarded-transport');
 assert.equal(pack.logicalAttemptsReserved,pack.issuedHttpEnvelopes);assert.equal(pack.retainedFrames,pack.issuedHttpEnvelopes);
 const opened=A3.openCapture(root);assert.equal(opened.records.length,pack.issuedHttpEnvelopes*3);
 assert.equal(opened.reader.manifest.schema,'weaver-bd07-guarded-frame-store/v1');assert.equal(opened.reader.manifest.transportTranscriptOnly,true);
 assert.equal(pack.semantic.counts.v2,3);assert.equal(pack.semantic.counts.v3,2);assert.equal(pack.semantic.counts.selectedVerified,2);
 assert.throws(()=>F.openReader(path.join(root,'frame-store')),/FRAME_MANIFEST_INVALID/); // incompatible legacy schema
 const one=await A3.replayCapture(root,path.join(dir,'one.sqlite')),two=await A3.replayCapture(root,path.join(dir,'two.sqlite'));
 const ck=await A3.replayCapture(root,path.join(dir,'ck.sqlite'),{mode:'interrupted'}),res=await A3.replayCapture(root,path.join(dir,'res.sqlite'),{mode:'resume',checkpoint:ck});
 assert.deepEqual(one,two);assert.deepEqual(one,res);assert.equal(one.liveCalls,0);assert.equal(one.liveCaptureAccepted,false);
 const bad=structuredClone(ck);bad.partialSemanticDigest='b'.repeat(64);delete bad.checkpointDigest;bad.checkpointDigest=F.digest(bad);
 await assert.rejects(()=>A3.replayCapture(root,path.join(dir,'bad.sqlite'),{mode:'resume',checkpoint:bad}));
}));
for(const [label,change] of [['main',{GITHUB_REF:'refs/heads/main'}],['push',{GITHUB_EVENT_NAME:'push'}],['PR',{GITHUB_EVENT_NAME:'pull_request'}],
 ['rerun',{GITHUB_RUN_ATTEMPT:'2'}],['wrong SHA',{BD07_FRAME_CAPTURE_APPROVED_SHA:'b'.repeat(40)}],['no free attestation',{BD07_FRAME_CAPTURE_FREE_TIER_CONFIRMED:'false'}],
 ['wrong version',{BD07_FRAME_CAPTURE_VERSION:'v2'}],['not actions',{GITHUB_ACTIONS:'false'}]]){
 test('E4c refuses '+label+' before any capture file or fetch',async()=>temp(async dir=>{
  let calls=0;const root=path.join(dir,'capture');
  await assert.rejects(()=>A3.mockCapture({env:{...env,...change},root,indexFile:path.join(dir,'db'),fetcher:()=>{calls++;throw Error('forbidden');},clock:()=>0,pause:async()=>{}}),/MANUAL_FRAMED_CAPTURE_APPROVAL_REQUIRED/);
  assert.equal(calls,0);assert(!fs.existsSync(root));
 }));
}
for(const [label,limits,code,calls] of [
 ['raw aggregate worst-frame preflight',{maxRawTotalBytes:1024},'FRAME_RAW_TOTAL_EXHAUSTED',0],
 ['compressed disk worst-frame preflight',{maxCompressedDiskBytes:20*1024*1024},'FRAME_COMPRESSED_DISK_EXHAUSTED',0],
 ['logical frame count',{maxFrames:1},'FRAME_COUNT_EXHAUSTED',1],
 ['frame journal cap',{maxJournalBytes:100},'FRAME_JOURNAL_LIMIT',0]
])test('E4c refuses '+label+' before another HTTP issuance',async()=>temp(async dir=>{
 const {pack,calls:issued,root}=await run(dir,undefined,{limits});
 assert.equal(pack.captureComplete,false);assert.equal(pack.failure,code);assert.equal(issued.length,calls);
 assert.equal(pack.journal.issuedCount,calls);assert.equal(pack.issuedHttpEnvelopes,calls);
 assert.equal(F.openGuardedReader(path.join(root,'frame-store')).manifest.status,'blocked');assert.throws(()=>A3.openCapture(root),/FRAMED_CAPTURE_NOT_COMPLETE/);
}));
for(const [label,mutate,code] of [
 ['429',(q,r)=>q.id===5?{httpStatus:429,body:'fixture-only',headers:{'retry-after':'10'}}:r,'RATE_LIMITED'],
 ['402',(q,r)=>q.id===5?{httpStatus:402,body:'fixture-only'}:r,'PAYMENT_REQUIRED'],
 ['403',(q,r)=>q.id===5?{httpStatus:403,body:'fixture-only'}:r,'AUTH_REFUSED'],
 ['malformed JSON',(q,r)=>q.id===5?{httpStatus:200,body:'<html>fixture-only</html>'}:r,'NON_JSON_RESPONSE'],
 ['oversize stream',(q,r)=>q.id===5?{httpStatus:200,body:'x'.repeat(A3.P.maxResultRawBytes+1)}:r,'RESPONSE_TOO_LARGE'],
 ['invalid envelope',(q,r)=>q.id===5?{...r,body:{jsonrpc:'2.0',id:999,result:[]}}:r,'RPC_ENVELOPE_INVALID'],
 ['generic provider error',(q,r)=>q.id===5?{httpStatus:200,body:{jsonrpc:'2.0',id:q.id,error:{code:-32005,message:'too many requests fixture-only'}}}:r,'RPC_PROVIDER_ERROR'],
 ['partial receipts',(q,r)=>q.method==='eth_getBlockReceipts'?{...r,body:{...r.body,result:r.body.result.slice(1)}}:r,'INCOMPLETE_BLOCK_RECEIPTS'],
 ['selected independent root mismatch',(q,r)=>q.role==='independent'&&q.method==='eth_getBlockByNumber'&&q.params[0]!=='finalized'?{...r,body:{...r.body,result:{...r.body.result,receiptsRoot:H(999)}}}:r,'INDEPENDENT_HEADER_MISMATCH'],
 ['missing V3',(q,r)=>q.method==='eth_getLogs'&&q.params[0].topics[0]===TOPIC.v3Swap?{...r,body:{...r.body,result:[]}}:r,'EMPTY_OR_MISSING_PROTOCOL_RESULTS'],
 ['wrong scope',(q,r)=>q.method==='eth_getLogs'&&q.params[0].address===F2?{...r,body:{...r.body,result:[L[3]]}}:r,'LOG_OUTSIDE_SHARD']
])test('E4c transport refuses '+label+' and preserves safe blocked journal without retry',async()=>temp(async dir=>{
 const {pack,calls,root}=await run(dir,mutate);assert.equal(pack.captureComplete,false);assert.equal(pack.failure,code);
 assert.equal(pack.issuedHttpEnvelopes,calls.length);assert.equal(pack.journal.issuedCount,calls.length);
 assert.equal(F.openGuardedReader(path.join(root,'frame-store')).manifest.status,'blocked');
 assert(!fs.readFileSync(path.join(root,'transport-journal.jsonl'),'utf8').includes('fixture-only'));
 assert.throws(()=>A3.openCapture(root),/FRAMED_CAPTURE_NOT_COMPLETE/);
}));
test('E4c true provider range classification splits deterministically, retains failed parent, all attempts metered',async()=>temp(async dir=>{
 const {pack,root}=await run(dir,(q,r)=>q.method==='eth_getLogs'&&q.params[0].address===F2&&BigInt(q.params[0].toBlock)-BigInt(q.params[0].fromBlock)>249n?
  {httpStatus:200,body:{jsonrpc:'2.0',id:q.id,error:{code:-32005,message:'query timeout exceeded',details:'fixture-only'}}}:r);
 assert.equal(pack.captureComplete,true,pack.failure);assert(pack.semantic.partitions>0);
 const o=A3.openCapture(root);assert(o.reader.manifest.frames.some(f=>f.outcome==='QUERY_DURATION_LIMIT'));
 assert.equal((await A3.replayCapture(root,path.join(dir,'replay.sqlite'))).liveCaptureAccepted,false);
}));
test('E4c worst-case dense inventory refuses 2000 logical cap before header/receipt gathering',async()=>temp(async dir=>{
 const {pack,calls}=await run(dir,(q,r)=>{
  if(q.method==='eth_getLogs'&&q.params[0].topics[0]===TOPIC.v2Swap){const p=q.params[0],a=Number(BigInt(p.fromBlock)),b=Number(BigInt(p.toBlock));
   r.body.result=Array.from({length:b-a+1},(_,i)=>a+i).filter(n=>n>=b0).map(n=>log(P1,n,10,0,[TOPIC.v2Swap,H(300),H(301)],W(1)+W(0)+W(0)+W(2)));}
  return r;
 });
 assert.equal(pack.captureComplete,false);assert.equal(pack.failure,'BUDGET_EXHAUSTED');assert(calls.length<2000);
 assert(calls.every(q=>q.method==='eth_chainId'||q.method==='eth_getLogs'||q.params[0]==='finalized'));
}));
test('E4c explicit hard cost/role ceilings reject over-budget accounting',()=>{
 let s=E.budget();for(let i=0;i<2000;i++)s=E.debit(s,'primary',['eth_getLogs']);assert.equal(s.logicalRequests,2000);assert.equal(s.primaryCredits,510000);
 assert.throws(()=>E.debit(s,'primary',['eth_chainId']),/BUDGET_EXHAUSTED/);
 let a=E.budget();for(let i=0;i<2000;i++)a=E.debit(a,'independent',['eth_getBlockReceipts']);assert.equal(a.independentBillingCu,40000);assert.equal(a.independentThroughputCu,1000000);
 assert.throws(()=>E.debit(a,'independent',['eth_chainId']),/BUDGET_EXHAUSTED/);assert.throws(()=>E.debit(E.budget(),'primary',['eth_getBlockReceipts']),/RPC_METHOD_NOT_ALLOWED/);
});
test('E4c index cap, elapsed wall cap, and network error stop explicitly',async()=>temp(async dir=>{
 const a=await run(dir,undefined,{indexOptions:{maxEvents:1}});assert.equal(a.pack.failure,'INDEX_EVENT_LIMIT');
 const d2=path.join(dir,'second');fs.mkdirSync(d2);const b=await run(d2,undefined,{jitter:A3.P.captureWallMs+1});assert.equal(b.pack.failure,'WALL_TIME_EXHAUSTED');assert.equal(b.calls.length,1);
 const d3=path.join(dir,'third');fs.mkdirSync(d3);const c=await run(d3,()=>{throw Error('fixture-only');});assert.equal(c.pack.failure,'NETWORK_OR_REDIRECT_FAILURE');assert.equal(c.calls.length,1);
}));
test('E4c invalid or non-HTTPS provider endpoint never invokes HTTP',async()=>temp(async dir=>{
 const a=await run(dir,undefined,{env:{BD07_PRIMARY_RPC_URL:'http://mainnet.infura.io/v3/fixture-only'}});
 assert.equal(a.pack.failure,'ENDPOINT_INVALID');assert.equal(a.calls.length,0);
 const d=path.join(dir,'second');fs.mkdirSync(d);
 const b=await run(d,undefined,{env:{BD07_ALCHEMY_RPC_URL:'https://example.invalid/v2/fixture-only'}});
 assert.equal(b.pack.failure,'ENDPOINT_INVALID');assert.equal(b.calls.length,0);
}));
test('E4c refuses prototype frame store as guarded transport evidence',async()=>temp(async dir=>{
 const old=path.join(dir,'prototype');const writer=F.createWriter(old);
 writer.seal({sourceClass:'offline-fixture',status:'blocked'});
 assert.throws(()=>F.openGuardedReader(old),/FRAME_MANIFEST_INVALID/);
}));
test('E4c rejects tampered journal and E3 legacy monolithic capture format, no implicit conversion',async()=>temp(async dir=>{
 const {root}=await run(dir);const f=path.join(root,'transport-journal.jsonl');fs.appendFileSync(f,'{}\n');
 assert.throws(()=>A3.openCapture(root),/TRANSPORT_JOURNAL_HASH_MISMATCH/);
 const old=path.join(dir,'old');fs.mkdirSync(old);fs.writeFileSync(path.join(old,'capture-manifest.json'),F.canonical({schema:'weaver-bd07-guarded-capture/v1'}));
 assert.throws(()=>A3.openCapture(old),/FRAMED_CAPTURE_NOT_COMPLETE/);
}));
test('E4c unapproved actual CLI refuses; actual separate offline clean1/2 exit10/resume/finalize over mock artifact',async()=>temp(async dir=>{
 const cli=path.resolve(__dirname,'../../scripts/bd-07-proof/capture-framed-live-v1.js'),shim=path.join(dir,'no-fetch.cjs');
 fs.writeFileSync(shim,"global.fetch=()=>{throw Error('network forbidden')};");
 const refused=spawnSync(process.execPath,['--require',shim,cli,'capture'],{env:{...process.env,GITHUB_EVENT_NAME:'push'},encoding:'utf8'});assert.equal(refused.status,1);assert.match(refused.stderr,/MANUAL_FRAMED_CAPTURE_APPROVAL_REQUIRED/);
 const {root,pack}=await run(dir),out=path.join(dir,'out');assert(pack.captureComplete);
 for(const mode of ['clean-1','clean-2','interrupted','resume','finalize']){
  const p=spawnSync(process.execPath,['--require',shim,cli,mode,root,out],{encoding:'utf8',timeout:10000});assert.equal(p.status,mode==='interrupted'?10:0,p.stderr||p.stdout);
 }
 const f=JSON.parse(fs.readFileSync(path.join(out,'capture-replay-manifest.json')));assert.equal(f.offlineReplayVerified,true);assert.equal(f.fixtureOnly,true);assert.equal(f.liveCalls,0);assert.equal(f.liveCaptureAccepted,false);
}));
