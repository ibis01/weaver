'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {test:nodeTest}=require('node:test');
const E=require('../../scripts/bd-07-proof/capture-replay-v1.js');
const A3=require('../../scripts/bd-07-proof/capture-live-v1.js');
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
const env={GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:A3.BRANCH,GITHUB_SHA:'a'.repeat(40),BD07_CAPTURE_APPROVED_SHA:'a'.repeat(40),
 BD07_CAPTURE_FREE_TIER_CONFIRMED:'true',BD07_CAPTURE_VERSION:'v1',BD07_PRIMARY_RPC_URL:'https://mainnet.infura.io/v3/fixture-only',BD07_ALCHEMY_RPC_URL:'https://eth-mainnet.g.alchemy.com/v2/fixture-only'};
async function run(mutate=(req,r)=>r,options={}){
 let time=100,calls=[];
 const pack=await A3.mockCapture({env:{...env,...options.env},clock:()=>time,pause:async ms=>{time+=ms+(options.jitter??3);},
  fetcher:async(url,init)=>{
   const q=JSON.parse(init.body);q.role=new URL(url).hostname==='mainnet.infura.io'?'primary':'independent';
   assert.equal(q.id,calls.length+1);assert.equal(init.redirect,'error');assert(init.signal instanceof AbortSignal);
   calls.push(q);time+=5;
   const r=mutate(q,backend(q),calls);
   return new Response(typeof r.body==='string'?r.body:JSON.stringify(r.body),{status:r.httpStatus,headers:r.headers??{}});
  }});
 assert.equal(pack.issuedHttpEnvelopes,calls.length);assert.equal(pack.liveCalls,0);assert.equal(pack.fixtureOnly,true);
 assert(!JSON.stringify(pack).includes('fixture-only'));assert.equal(pack.originalFullProofAccepted,false);
 assert.equal(pack.originalStageAccepted,false);assert.equal(pack.liveCaptureAccepted,false);
 return {pack,calls};
}
test('E3: mock actual transport performs admitted capture, sanitizes extra fields, exact offline replay with scheduler jitter',async()=>{
 const {pack}=await run((q,r)=>{
  if(q.method==='eth_getBlockByNumber')r.body.result.untrusted='fixture-only';
  if(q.method==='eth_getBlockReceipts')r.body.result[0].untrusted='fixture-only';
  if(q.method==='eth_getLogs'&&r.body.result.length)r.body.result[0].untrusted='fixture-only';
  return r;
 });
 assert.equal(pack.captureComplete,true,pack.failure);assert.equal(pack.evidenceMode,'mock-transport-fixture');
 assert.equal(pack.logicalAttemptsReserved,pack.issuedHttpEnvelopes);
 assert(pack.transcript.attempts.some((a,i,l)=>i&&a.issuedAtMs-l[i-1].completedAtMs>(a.role==='primary'?1500:2000)));
 assert.equal(await A3.verifyCapture(pack),true);
 const c1=await A3.replayCapture(pack,'clean-1'),c2=await A3.replayCapture(pack,'clean-2'),ck=await A3.replayCapture(pack,'interrupted'),resume=await A3.replayCapture(pack,'resume',ck);
 assert.deepEqual(c1,c2);assert.deepEqual(c1,resume);assert.equal(c1.offlineReplayFromSingleCapture,true);assert.equal(c1.liveCalls,0);assert.equal(c1.independentLiveMultiReplayVerified,false);
 const changed=structuredClone(pack);changed.transportTelemetry[0].method='eth_getLogs';const {manifestDigest,...body}=changed;changed.manifestDigest=E.digest(body);
 await assert.rejects(()=>A3.verifyCapture(changed),/TRANSPORT_ATTEMPT_MISMATCH/);
});
for(const [label,change,code] of [
 ['main',{GITHUB_REF:'refs/heads/main'},'MANUAL_CAPTURE_APPROVAL_REQUIRED'],
 ['push',{GITHUB_EVENT_NAME:'push'},'MANUAL_CAPTURE_APPROVAL_REQUIRED'],
 ['wrong SHA',{BD07_CAPTURE_APPROVED_SHA:'b'.repeat(40)},'MANUAL_CAPTURE_APPROVAL_REQUIRED'],
 ['no free attestation',{BD07_CAPTURE_FREE_TIER_CONFIRMED:'false'},'MANUAL_CAPTURE_APPROVAL_REQUIRED'],
 ['wrong version',{BD07_CAPTURE_VERSION:'v2'},'MANUAL_CAPTURE_APPROVAL_REQUIRED'],
 ['not GitHub Actions',{GITHUB_ACTIONS:'false'},'MANUAL_CAPTURE_APPROVAL_REQUIRED'],
 ['bad primary endpoint',{BD07_PRIMARY_RPC_URL:'https://example.com/v3/fixture-only'},'ENDPOINT_INVALID'],
 ['bad independent endpoint',{BD07_ALCHEMY_RPC_URL:'https://eth-mainnet.g.alchemy.com/v2/docs-demo'},'ENDPOINT_INVALID']
])test('E3 refuses '+label+' before any fetch',async()=>{
 let calls=0;
 await assert.rejects(()=>A3.mockCapture({env:{...env,...change},fetcher:()=>{calls++;throw Error('forbidden');},clock:()=>0,pause:async()=>{}}),new RegExp(code));
 assert.equal(calls,0);
});
for(const [label,mutate,code] of [
 ['429',(q,r)=>q.id===5?{httpStatus:429,body:'fixture-only',headers:{'retry-after':'10'}}:r,'RATE_LIMITED'],
 ['402',(q,r)=>q.id===5?{httpStatus:402,body:'fixture-only'}:r,'PAYMENT_REQUIRED'],
 ['403',(q,r)=>q.id===5?{httpStatus:403,body:'fixture-only'}:r,'AUTH_REFUSED'],
 ['malformed JSON',(q,r)=>q.id===5?{httpStatus:200,body:'<html>fixture-only</html>'}:r,'NON_JSON_RESPONSE'],
 ['malformed envelope',(q,r)=>q.id===5?{...r,body:{jsonrpc:'2.0',id:999,result:[]}}:r,'RPC_ENVELOPE_INVALID'],
 ['null receipts',(q,r)=>q.method==='eth_getBlockReceipts'?{...r,body:{...r.body,result:null}}:r,'RPC_RESULT_INVALID'],
 ['generic rate-like RPC error',(q,r)=>q.id===5?{httpStatus:200,body:{jsonrpc:'2.0',id:q.id,error:{code:-32005,message:'too many requests fixture-only'}}}:r,'RPC_PROVIDER_ERROR'],
 ['selected header root mismatch',(q,r)=>q.role==='independent'&&q.method==='eth_getBlockByNumber'&&q.params[0]!=='finalized'?{...r,body:{...r.body,result:{...r.body.result,receiptsRoot:H(999)}}}:r,'FULL_SELECTED_HEADER_MISMATCH'],
 ['partial block receipts',(q,r)=>q.method==='eth_getBlockReceipts'?{...r,body:{...r.body,result:r.body.result.slice(1)}}:r,'INCOMPLETE_BLOCK_RECEIPTS'],
 ['oversize stream',(q,r)=>q.id===5?{httpStatus:200,body:'x'.repeat(A3.P.maxResponseBytes+1)}:r,'RESPONSE_TOO_LARGE']
])test('E3 transport refuses '+label+' without retry or secret exposure',async()=>{
 const {pack}=await run(mutate);assert.equal(pack.captureComplete,false);assert.equal(pack.failure,code);assert.equal(pack.liveCalls,0);
 if(label==='429')assert.equal(pack.transportTelemetry.at(-1).retryAfterPresent,true);
});
test('E3: known Infura duration limit is sanitized and deterministically split, both attempts charged',async()=>{
 const {pack}=await run((q,r)=>{
  if(q.method==='eth_getLogs'&&q.params[0].address===F2&&BigInt(q.params[0].toBlock)-BigInt(q.params[0].fromBlock)>249n)
   return {httpStatus:200,body:{jsonrpc:'2.0',id:q.id,error:{code:-32005,message:'query timeout exceeded',details:'fixture-only'}}};
  return r;
 });
 assert.equal(pack.captureComplete,true,pack.failure);assert(pack.transcript.partitions.length>0);
 assert(pack.transportTelemetry.some(a=>a.status==='rpc-error-envelope'));assert.equal(await A3.verifyCapture(pack),true);
});
test('E3: actual transport independently rejects unknown method or expanded window',()=>{
 assert.throws(()=>A3.requestAllowed({id:1,jsonrpc:'2.0',role:'primary',method:'eth_sendRawTransaction',params:[]}),/RPC_REQUEST_NOT_ALLOWED/);
 assert.throws(()=>A3.requestAllowed({id:1,jsonrpc:'2.0',role:'primary',method:'eth_getLogs',params:[{address:[P1],fromBlock:tag(P.fromBlock),toBlock:tag(P.toBlock),topics:[TOPIC.v2Swap]}]}),/RPC_REQUEST_NOT_ALLOWED/);
});
test('E3: CLI refuses unapproved capture without network; durable offline process replays mock artifact',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bd07-e3-'));
 try{
  const cli=path.resolve(__dirname,'../../scripts/bd-07-proof/capture-live-v1.js'),block=path.join(dir,'no-fetch.cjs');
  fs.writeFileSync(block,"global.fetch=()=>{throw Error('network forbidden')};");
  const blocked=spawnSync(process.execPath,['--require',block,cli,'capture'],{env:{...process.env,GITHUB_EVENT_NAME:'push'},encoding:'utf8'});
  assert.equal(blocked.status,1);assert.match(blocked.stderr,/MANUAL_CAPTURE_APPROVAL_REQUIRED/);
  const {pack}=await run(),file=path.join(dir,'capture.json'),output=path.join(dir,'out');assert(pack.captureComplete);
  fs.writeFileSync(file,JSON.stringify(pack));
  for(const mode of ['clean-1','clean-2','interrupted','resume','finalize']){
   const r=spawnSync(process.execPath,['--require',block,cli,mode,file,output],{encoding:'utf8',timeout:10000});
   assert.equal(r.status,mode==='interrupted'?10:0,r.stderr||r.stdout);
  }
  const final=JSON.parse(fs.readFileSync(path.join(output,'capture-replay-manifest.json')));
  assert.equal(final.offlineReplayVerified,true);assert.equal(final.fixtureOnly,true);assert.equal(final.liveCalls,0);assert.equal(final.liveCaptureAccepted,false);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('E3 prior registry digest is exactly derived from archived 48-pool stage evidence, no new reads',()=>{
 const zip=path.resolve(__dirname,'../../docs/bd-07-proof/stage-proof-evidence/run-52148439486/diagnostics.zip');
 const r=spawnSync('unzip',['-p',zip,'clean-1-checkpoint.json'],{encoding:'utf8',maxBuffer:2*1024*1024});assert.equal(r.status,0);
 const saved=JSON.parse(r.stdout);assert.doesNotThrow(()=>A3.priorRegistryCheck(saved.pools));
 assert.throws(()=>A3.priorRegistryCheck(saved.pools.slice(0,47)),/PRIOR_POOL_REGISTRY_MISMATCH/);
 assert.throws(()=>A3.priorInventoryCheck([],{blocks:Array(411),swapBlocks:Array(384)}),/PRIOR_GROUP_QUERY_MISSING/);
 assert.throws(()=>A3.priorInventoryCheck([],{blocks:Array(410),swapBlocks:Array(384)}),/PRIOR_OBSERVED_BLOCK_INVENTORY_MISMATCH/);
});
test('E3 known 411/384 prior block floors reserve 813 requests before first fixture request',async()=>{
 const A=require('../../scripts/bd-07-proof/capture-acquisition-v1');
 let time=0,calls=0;
 const t=await A.acquireGuardedTranscript({knownMinimum:A3.P.priorKnownMinimum,clock:()=>time,pause:async ms=>{time+=ms;},
  transport:async q=>{calls++;time++;return backend(q);}});
 assert.equal(t.completed,false);assert.equal(t.failure,'PRIOR_OBSERVED_BLOCK_INVENTORY_MISMATCH');
 assert.equal(t.admissions[0].projected.logicalRequests,813);
 assert(calls<813);assert(t.attempts.every(a=>a.method==='eth_chainId'||a.method==='eth_getLogs'||a.params[0]==='finalized'));
});
test('E3 100-minute wall cap rejects timer overshoot before another HTTP attempt',async()=>{
 const {pack,calls}=await run((q,r)=>r,{jitter:A3.P.maxCaptureWallMs+1});
 assert.equal(calls.length,1);assert.equal(pack.failure,'WALL_TIME_EXHAUSTED');assert.equal(pack.captureComplete,false);
});
test('E3 network failure is sanitized, no retry',async()=>{
 const {pack,calls}=await run(q=>{if(q.id===1)throw Error('fixture-only');});
 assert.equal(calls.length,1);assert.equal(pack.failure,'NETWORK_OR_REDIRECT_FAILURE');assert.equal(pack.captureComplete,false);
});
