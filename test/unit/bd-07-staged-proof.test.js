'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process'),{test:nodeTest}=require('node:test');
const policy=require('../../scripts/bd-07-proof/full-proof-amendment.js');
const config=require('../../docs/bd-07-proof/proof-config.json');
const CLI=path.resolve(__dirname,'../../scripts/bd-07-proof/run-proof-stage-leading-prefix-v1.js');
const SHA='a'.repeat(40),TOKEN=['stage','offline','fixture'].join('-');
const env={GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/docs/bd-00-reference-architecture',
 GITHUB_SHA:SHA,BD07_STAGE_APPROVED_SHA:SHA,BD07_STAGE_FREE_TIER_CONFIRMED:'true',BD07_STAGE_VERSION:'leading-prefix-v1',
 BD07_PRIMARY_RPC_URL:'https://mainnet.infura.io/v3/'+TOKEN,BD07_ALCHEMY_RPC_URL:'https://eth-mainnet.g.alchemy.com/v2/'+TOKEN};
function test(name,fn){if(typeof global.it==='function')global.it(name,function(){this.timeout(20000);return fn();});else nodeTest(name,fn);}
test('stage scope is the fixed first contiguous 1000 blocks, original config is unchanged and checkpoint digest is different',()=>{
 const stage=policy.authorizeStage(env,config);
 const full=policy.authorize({...env,BD07_STAGE_VERSION:undefined,BD07_FULL_APPROVED_SHA:SHA,BD07_FULL_FREE_TIER_CONFIRMED:'true',BD07_FULL_PROOF_VERSION:'v1'},config);
 assert.equal(stage.config.chainId,1);assert.equal(stage.config.fromBlock,20000000);assert.equal(stage.config.toBlock,20000999);
 assert.equal(stage.config.requestBudget,2000);assert.deepEqual(stage.config.factories,config.factories);
 assert.equal(config.toBlock,20009999);assert.equal(full.config.toBlock,20009999);
 assert.notEqual(stage.digest,full.digest);assert.equal(stage.stage.originalFullProofAccepted,false);
 assert.ok(!JSON.stringify(stage).includes(TOKEN));
 assert.throws(()=>policy.authorizeStage(env,{...config,toBlock:20000999}),/STAGE_PROOF_CONFIG_MISMATCH/);
});
for(const [name,overrides] of [
 ['push',{GITHUB_EVENT_NAME:'push'}],['main',{GITHUB_REF:'refs/heads/main'}],
 ['stale SHA',{BD07_STAGE_APPROVED_SHA:'b'.repeat(40)}],['not free',{BD07_STAGE_FREE_TIER_CONFIRMED:'false'}],
 ['wrong stage version',{BD07_STAGE_VERSION:'v2'}],['full version simultaneously',{BD07_FULL_PROOF_VERSION:'v1'}],
 ['missing Alchemy',{BD07_ALCHEMY_RPC_URL:null}]
])test('stage authorization rejects '+name,()=>assert.throws(()=>policy.authorizeStage({...env,...overrides},config),/MANUAL_STAGE_PROOF_APPROVAL_REQUIRED|PROVIDER_ENDPOINT_INVALID/));
test('full authorization cannot silently authorize a stage',()=>assert.throws(
 ()=>policy.authorize({...env,BD07_FULL_APPROVED_SHA:SHA,BD07_FULL_FREE_TIER_CONFIRMED:'true',BD07_FULL_PROOF_VERSION:'v1'},config),/MANUAL_FULL_PROOF_APPROVAL_REQUIRED/));
const W=n=>BigInt(n).toString(16).padStart(64,'0'),H=n=>'0x'+W(n);
const F2=config.factories.v2.toLowerCase(),F3=config.factories.v3.toLowerCase();
const V2='0x'+'1'.repeat(40),V3='0x'+'2'.repeat(40),T0='0x'+'3'.repeat(40),T1='0x'+'4'.repeat(40);
const TOPIC={c2:'0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9',c3:'0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118',s2:'0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822',s3:'0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67'};
function log(address,n,index,topics,data){return {address,blockNumber:'0x'+n.toString(16),blockHash:H(n),transactionHash:H(n+100000),transactionIndex:'0x0',logIndex:'0x'+index.toString(16),topics,data:'0x'+data,removed:false};}
const events=[
 log(F2,20000001,0,[TOPIC.c2,H(BigInt(T0)),H(BigInt(T1))],W(BigInt(V2))+W(1)),
 log(F3,20000002,1,[TOPIC.c3,H(BigInt(T0)),H(BigInt(T1)),H(3000)],W(60)+W(BigInt(V3))),
 log(V2,20000003,0,[TOPIC.s2,H(BigInt(T0)),H(BigInt(T1))],W(5)+W(0)+W(0)+W(8)),
 log(V3,20000999,0,[TOPIC.s3,H(BigInt(T0)),H(BigInt(T1))],W((1n<<256n)-7n)+W(11)+W(12345678)+W(987654)+W(0)),
 // Exact first out-of-stage block; valid-looking event must never enter stage.
 log(V2,20001000,0,[TOPIC.s2,H(BigInt(T0)),H(BigInt(T1))],W(100)+W(0)+W(0)+W(200))
];
function setup(){
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'bd07-stage-offline-')),root=path.join(home,'results'),mock=path.join(home,'mock.cjs');fs.mkdirSync(root);
 fs.writeFileSync(mock,`
 const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
 const events=${JSON.stringify(events)}, F2=${JSON.stringify(F2)}, F3=${JSON.stringify(F3)}, V2=${JSON.stringify(V2)}, V3=${JSON.stringify(V3)};
 let t=0,last=null;
 Object.defineProperty(globalThis,'performance',{value:{now:()=>t},configurable:true});
 global.setTimeout=(fn,ms)=>{t+=ms;queueMicrotask(fn);};
 global.fetch=async(url,options)=>{
   const host=new URL(url).hostname;assert.ok(['mainnet.infura.io','eth-mainnet.g.alchemy.com'].includes(host));
   assert.ok(last===null?t>=1500:t-last>=1500);last=t;
   const {id,method,params}=JSON.parse(options.body);
   fs.appendFileSync(path.join(process.env.BD07_RESULTS_ROOT,'fixture-requests.jsonl'),JSON.stringify({host,method,params})+'\\n');
   if(host==='eth-mainnet.g.alchemy.com')assert.equal(method,'eth_getTransactionReceipt');
   let result;
   if(method==='eth_chainId')result='0x1';
   else if(method==='eth_getBlockByNumber'){
     const n=params[0]==='finalized'?20010000:Number(BigInt(params[0]));
     if(params[0]!=='finalized')assert.ok(n>=20000000&&n<=20000999);
     result={number:'0x'+n.toString(16),hash:'0x'+n.toString(16).padStart(64,'0'),parentHash:'0x'+(n-1).toString(16).padStart(64,'0')};
   }else if(method==='eth_getLogs'){
     const q=params[0],lo=Number(BigInt(q.fromBlock)),hi=Number(BigInt(q.toBlock)),addr=q.address.toLowerCase();
     assert.ok(lo>=20000000&&hi<=20000999&&lo<=hi);
     if(addr===F2||addr===F3){assert.equal(lo,20000000);assert.equal(hi,20000999);}
     result=events.filter(e=>e.address===addr && Number(BigInt(e.blockNumber))>=lo && Number(BigInt(e.blockNumber))<=hi);
     if(process.env.STAGE_MISSING_V3==='1' && addr===V3)result=[];
     if(process.env.STAGE_OUT_OF_SCOPE==='1' && addr===V2)result=[events[4]];
     if(process.env.STAGE_MANY==='1' && addr===F2){
       const e=events[0];result=Array.from({length:661},(_,i)=>({...e,logIndex:'0x'+i.toString(16),data:'0x'+BigInt(i+1000).toString(16).padStart(64,'0')+'0'.repeat(63)+'1'}));
     }
   }else if(method==='eth_getTransactionReceipt'){
     const e=events.find(x=>x.transactionHash===params[0] && [V2,V3].includes(x.address));assert.ok(e&&Number(BigInt(e.blockNumber))<=20000999);
     result={transactionHash:e.transactionHash,blockHash:e.blockHash,logs:[e]};
     if(host==='eth-mainnet.g.alchemy.com' && process.env.STAGE_MISMATCH==='1')result=null;
   }else throw Error('unexpected method');
   return {ok:true,status:200,text:async()=>JSON.stringify({jsonrpc:'2.0',id,result})};
 };
 `);
 return {home,root,mock};
}
function run(h,mode,extra={},expected=0){
 const r=spawnSync(process.execPath,['--require',h.mock,CLI,mode],{env:{...process.env,...env,BD07_RESULTS_ROOT:h.root,...extra},encoding:'utf8',timeout:10000});
 assert.equal(r.status,expected,r.stderr||r.stdout);assert.ok(!r.stderr.includes(TOKEN));return r;
}
function read(h,f){return JSON.parse(fs.readFileSync(path.join(h.root,f),'utf8'));}
function cleanup(h){fs.rmSync(h.home,{recursive:true,force:true});}
test('actual stage CLI: fixed prefix clean1/2/exit10/resume, equal digests and six Alchemy receipts; original proof remains blocked',()=>{
 const h=setup();try{
  run(h,'clean-1');run(h,'clean-2');run(h,'interrupted',{},10);run(h,'resume');run(h,'finalize');
  const m=read(h,'dataset-manifest.json'),total=read(h,'budget-state-total.json');
  assert.equal(total.requests,44);assert.equal(total.crosscheck.requests,6);
  assert.equal(m.config.fromBlock,20000000);assert.equal(m.config.toBlock,20000999);
  assert.equal(m.stageProof.stageAssertionsPassed,true);assert.equal(m.stageProof.originalFullProofAccepted,false);
  assert.equal(m.providerAmendment.originalFullProofAccepted,false);
  assert.equal(m.providerAmendment.proofAssertionsPassed,undefined);
  assert.ok(m.assertions.clean1ResumedCoverageEqual);assert.equal(m.swapCounts.clean1.v2,1);assert.equal(m.swapCounts.clean1.v3,1);
  assert.ok(!JSON.stringify(m).includes(TOKEN));
  const rows=read(h,'recovery-checkpoint.json').rows;assert.equal(rows.length,2);assert.ok(rows.every(x=>x.blockNumber<=20000999));
 }finally{cleanup(h);}
});
for(const [name,extra,pattern] of [
 ['nonempty both protocols required',{STAGE_MISSING_V3:'1'},/EMPTY_OR_MISSING_PROTOCOL_RESULTS/],
 ['out-of-stage log rejected',{STAGE_OUT_OF_SCOPE:'1'},/UNKNOWN_COVERAGE_PRESENT/],
 ['crosscheck mismatch',{STAGE_MISMATCH:'1'},/SECOND_RPC_RECEIPT_MISMATCH/],
 ['admission >2000',{STAGE_MANY:'1'},/BUDGET_ADMISSION_BLOCKED/]
])test('stage remains blocked on '+name,()=>{
 const h=setup();try{
  const r=run(h,'clean-1',extra,1);assert.match(r.stderr,pattern);
  const f=read(h,'failure-clean-1.json');assert.equal(f.stageProof.originalFullProofAccepted,false);
  assert.equal(f.stageProof.stageAssertionsPassed,false);assert.equal(fs.existsSync(path.join(h.root,'clean-1.json')),false);
  if(extra.STAGE_MANY){assert.equal(read(h,'budget-state-total.json').requests,4);assert.equal(f.unknownCoverage[0].to,20000999);}
 }finally{cleanup(h);}
});
test('stage workflow separate, manual-only, no full-proof authorization or output path',()=>{
 const yaml=fs.readFileSync(path.resolve(__dirname,'../../.github/workflows/bd-07-stage-leading-prefix-v1.yml'),'utf8');
 assert.match(yaml,/^on:\s*\n  workflow_dispatch:/m);assert.doesNotMatch(yaml,/^  (push|pull_request|schedule):/m);
 assert.match(yaml,/contents: read/);assert.doesNotMatch(yaml,/contents: write|git push|BD07_FULL_PROOF_VERSION|results-infura-alchemy-v1|BD07_CROSSCHECK_RPC_URL/);
 assert.match(yaml,/BD07_STAGE_VERSION: leading-prefix-v1/);assert.match(yaml,/results-stage-leading-prefix-v1/);
 assert.match(yaml,/test "\$APPROVED_SHA" = "\$GITHUB_SHA"/);assert.match(yaml,/test "\$FREE_TIER_CONFIRMED" = true/);
});
test('stage rejects a budget/checkpoint lineage bound to the full scope before any next request',()=>{
 const h=setup();try{
  run(h,'clean-1');
  const total=read(h,'budget-state-total.json'),full=policy.authorize({...env,BD07_STAGE_VERSION:undefined,
    BD07_FULL_APPROVED_SHA:SHA,BD07_FULL_FREE_TIER_CONFIRMED:'true',BD07_FULL_PROOF_VERSION:'v1'},config);
  total.configDigest=full.digest;
  fs.writeFileSync(path.join(h.root,'budget-state-total.json'),JSON.stringify(total));
  const before=fs.readFileSync(path.join(h.root,'fixture-requests.jsonl'),'utf8');
  assert.match(run(h,'clean-2',{},1).stderr,/BUDGET_STATE_INVALID/);
  assert.equal(fs.readFileSync(path.join(h.root,'fixture-requests.jsonl'),'utf8'),before);
 }finally{cleanup(h);}
});
