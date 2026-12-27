'use strict';
const assert=require('node:assert/strict');
const {test:nodeTest}=require('node:test');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const policy=require('../../scripts/bd-07-proof/full-proof-amendment.js');
const config=require('../../docs/bd-07-proof/proof-config.json');
const CLI=path.resolve(__dirname,'../../scripts/bd-07-proof/run-proof-infura-alchemy-v1.js');
const SHA='a'.repeat(40),TOKEN=['offline','fixture','only'].join('-');
const env={GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/docs/bd-00-reference-architecture',
 GITHUB_SHA:SHA,BD07_FULL_APPROVED_SHA:SHA,BD07_FULL_FREE_TIER_CONFIRMED:'true',BD07_FULL_PROOF_VERSION:'v1',
 BD07_PRIMARY_RPC_URL:'https://mainnet.infura.io/v3/'+TOKEN,BD07_ALCHEMY_RPC_URL:'https://eth-mainnet.g.alchemy.com/v2/'+TOKEN};
function test(name,fn){
 if(typeof global.it==='function')global.it(name,function(){this.timeout(20000);return fn();});
 else nodeTest(name,fn);
}
test('amended policy: immutable original scope and public config cannot serialize credentials',()=>{
 const a=policy.authorize(env,config);
 assert.equal(a.config.fromBlock,config.fromBlock);assert.equal(a.config.toBlock,config.toBlock);
 assert.deepEqual(a.config.factories,config.factories);assert.equal(a.config.requestBudget,2000);
 assert.equal(a.resolveEndpoint(a.config.rpc.url),env.BD07_PRIMARY_RPC_URL);
 assert.equal(a.resolveEndpoint(a.config.crossCheckRpcUrl),env.BD07_ALCHEMY_RPC_URL);
 assert.ok(!JSON.stringify(a).includes(TOKEN));assert.equal(a.config.rpc.url,'https://mainnet.infura.io');
});
for(const [name,overrides] of [
 ['push',{GITHUB_EVENT_NAME:'push'}],['main',{GITHUB_REF:'refs/heads/main'}],
 ['wrong SHA',{BD07_FULL_APPROVED_SHA:'b'.repeat(40)}],['free not confirmed',{BD07_FULL_FREE_TIER_CONFIRMED:'false'}],
 ['no full version',{BD07_FULL_PROOF_VERSION:undefined}],['missing Alchemy',{BD07_ALCHEMY_RPC_URL:''}],
 ['wrong host',{BD07_ALCHEMY_RPC_URL:'https://ethereum-rpc.publicnode.com/'+TOKEN}],
 ['demo',{BD07_ALCHEMY_RPC_URL:'https://eth-mainnet.g.alchemy.com/v2/demo'}],
 ['wrong chain',{BD07_ALCHEMY_RPC_URL:'https://eth-sepolia.g.alchemy.com/v2/'+TOKEN}],
 ['query',{BD07_ALCHEMY_RPC_URL:env.BD07_ALCHEMY_RPC_URL+'?key='+TOKEN}],
 ['host spoof',{BD07_ALCHEMY_RPC_URL:'https://eth-mainnet.g.alchemy.com.invalid/v2/'+TOKEN}],
 ['redirect scheme',{BD07_ALCHEMY_RPC_URL:'http://eth-mainnet.g.alchemy.com/v2/'+TOKEN}]
])test('amended policy refuses '+name,()=>assert.throws(()=>policy.authorize({...env,...overrides},config),/PROVIDER_ENDPOINT_INVALID|MANUAL_FULL_PROOF_APPROVAL_REQUIRED/));
test('amended cumulative budget: 2000 attempts maximum including failures, no alternate RPC',()=>{
 const d='digest';let s=policy.initialTotal(d);
 for(let i=0;i<2000;i++)s=policy.consume(s,d,'eth_getLogs','primary');
 assert.equal(s.requests,2000);assert.equal(s.estimatedInfuraCredits,510000);
 assert.throws(()=>policy.consume(s,d,'eth_chainId','primary'),/BUDGET_EXHAUSTED/);
 assert.equal(s.requests,2000);
 const t=policy.initialTotal(d);assert.throws(()=>policy.consume(t,d,'eth_getLogs','crosscheck'),/RPC_METHOD_NOT_ALLOWED/);
 assert.throws(()=>policy.validateTotal({...s,requests:1999},d),/BUDGET_STATE_INVALID/);
 assert.throws(()=>policy.validateTotal(s,'other'),/BUDGET_STATE_INVALID/);
});
test('amended crosscheck receipt credit ceiling permits original 6 plus at most 6 retries',()=>{
 let s=policy.initialTotal('d');for(let i=0;i<12;i++)s=policy.consume(s,'d','eth_getTransactionReceipt','crosscheck');
 assert.equal(s.estimatedAlchemyBillingCu,240);assert.equal(s.estimatedAlchemyThroughputCu,240);
 assert.throws(()=>policy.consume(s,'d','eth_getTransactionReceipt','crosscheck'),/BUDGET_EXHAUSTED/);
});
test('admission computes exact optimistic lower bound with distinct pools, txs and union headers',()=>{
 const pools=[{poolAddress:'a',creationBlock:1},{poolAddress:'b',creationBlock:2}];
 const rows=[{transactionHash:'x',blockNumber:2},{transactionHash:'x',blockNumber:2},{transactionHash:'y',blockNumber:3}];
 assert.deepEqual(policy.lowerBound(pools,rows),{discoveredPools:2,knownDistinctSwapTransactions:2,knownDistinctObservedBlocks:3,minimumCumulativeRequests:41,requestCeiling:2000,actualVolumeKnown:false,feasibleLowerBound:true});
 const big=Array.from({length:660},(_,i)=>({poolAddress:String(i),creationBlock:1}));
 assert.equal(policy.lowerBound(big).feasibleLowerBound,false);
});
test('amended pacing tolerates early jitter without lowering 1.5s minimum, rejects stall/backward',async()=>{
 let t=0,n=0;await policy.pace({clock:()=>t,pause:async ms=>{t+=n++===0?ms-2:ms;}});
 assert.ok(t>=1500);assert.equal(n,2);
 await assert.rejects(policy.pace({clock:()=>0,pause:async()=>{}}),/PACING_FAILED/);
 let b=0;await assert.rejects(policy.pace({clock:()=>b,pause:async()=>{b--;}}),/PACING_FAILED/);
});
const W=n=>BigInt(n).toString(16).padStart(64,'0'),H=n=>'0x'+W(n);
const F2=config.factories.v2.toLowerCase(),F3=config.factories.v3.toLowerCase();
const V2='0x'+'1'.repeat(40),V3='0x'+'2'.repeat(40),T0='0x'+'3'.repeat(40),T1='0x'+'4'.repeat(40);
const TOPIC={c2:'0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9',c3:'0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118',s2:'0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822',s3:'0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67'};
function log(address,n,index,topics,data){return {address,blockNumber:'0x'+n.toString(16),blockHash:H(n),transactionHash:H(n+100000),transactionIndex:'0x0',logIndex:'0x'+index.toString(16),topics,data:'0x'+data,removed:false};}
const events=[
 log(F2,20000001,0,[TOPIC.c2,H(BigInt(T0)),H(BigInt(T1))],W(BigInt(V2))+W(1)),
 log(F3,20000002,1,[TOPIC.c3,H(BigInt(T0)),H(BigInt(T1)),H(3000)],W(60)+W(BigInt(V3))),
 log(V2,20000003,0,[TOPIC.s2,H(BigInt(T0)),H(BigInt(T1))],W(5)+W(0)+W(0)+W(8)),
 log(V3,20000004,0,[TOPIC.s3,H(BigInt(T0)),H(BigInt(T1))],W((1n<<256n)-7n)+W(11)+W(12345678)+W(987654)+W(0))
];
function setup(){
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'bd07-amended-offline-')),root=path.join(home,'results'),mock=path.join(home,'mock.cjs');
 fs.mkdirSync(root);
 fs.writeFileSync(mock,`
 const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
 const events=${JSON.stringify(events)}, F2=${JSON.stringify(F2)}, V2=${JSON.stringify(V2)}, V3=${JSON.stringify(V3)};
 let t=0,last=null;
 Object.defineProperty(globalThis,'performance',{value:{now:()=>t},configurable:true});
 global.setTimeout=(fn,ms)=>{t+=ms;queueMicrotask(fn);};
 global.fetch=async(url,options)=>{
   const host=new URL(url).hostname;assert.ok(['mainnet.infura.io','eth-mainnet.g.alchemy.com'].includes(host));
   assert.ok(last===null?t>=1500:t-last>=1500);last=t;
   const {id,method,params}=JSON.parse(options.body);
   fs.appendFileSync(path.join(process.env.BD07_RESULTS_ROOT,'fixture-requests.jsonl'),JSON.stringify({host,method})+'\\n');
   if(host==='eth-mainnet.g.alchemy.com')assert.equal(method,'eth_getTransactionReceipt');
   let result;
   if(method==='eth_chainId')result='0x1';
   else if(method==='eth_getBlockByNumber'){
     const n=params[0]==='finalized'?20010000:Number(BigInt(params[0]));
     result={number:'0x'+n.toString(16),hash:'0x'+n.toString(16).padStart(64,'0'),parentHash:'0x'+(n-1).toString(16).padStart(64,'0')};
   }else if(method==='eth_getLogs'){
     const q=params[0],lo=Number(BigInt(q.fromBlock)),hi=Number(BigInt(q.toBlock)),addr=q.address.toLowerCase();
     result=events.filter(e=>e.address===addr && Number(BigInt(e.blockNumber))>=lo && Number(BigInt(e.blockNumber))<=hi);
     if(process.env.FIXTURE_MANY==='1' && addr===F2){
       const e=events[0];result=Array.from({length:661},(_,i)=>({...e,logIndex:'0x'+i.toString(16),data:'0x'+BigInt(i+1000).toString(16).padStart(64,'0')+'0'.repeat(63)+'1'}));
     }
     if(process.env.FIXTURE_INFURA_DURATION==='1' && hi-lo>4999)
       return {ok:true,status:200,text:async()=>JSON.stringify({jsonrpc:'2.0',id,error:{code:-32005,message:'query timeout exceeded'}})};
     if(process.env.FIXTURE_GAP==='1')return {ok:false,status:429,headers:{get:()=> '120'}};
   }else if(method==='eth_getTransactionReceipt'){
     const e=events.find(x=>x.transactionHash===params[0] && [V2,V3].includes(x.address));
     result=e?{transactionHash:e.transactionHash,blockHash:e.blockHash,logs:[e]}:null;
     if(host==='eth-mainnet.g.alchemy.com' && process.env.FIXTURE_MISMATCH==='1')result=null;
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
test('amended real entrypoint: independent clean1/2, exit 10, durable resume, equal digests, six independent receipts',()=>{
 const h=setup();try{
  run(h,'clean-1');run(h,'clean-2');run(h,'interrupted',{},10);run(h,'resume');run(h,'finalize');
  const m=read(h,'dataset-manifest.json'),total=read(h,'budget-state-total.json');
  assert.equal(total.requests,44);assert.equal(total.crosscheck.requests,6);assert.equal(total.estimatedAlchemyBillingCu,120);
  assert.ok(m.assertions.clean1ResumedCoverageEqual);assert.equal(m.providerAmendment.crosscheckScope,policy.EXPECTED.crosscheckScope);
  assert.equal(m.billingIndependentlyVerified,false);assert.equal(m.paidBudgetUsd,0);
  assert.ok(!JSON.stringify(m).includes(TOKEN));assert.equal(m.config.toBlock,20009999);
  assert.equal(m.swapCounts.clean1.v2,1);assert.equal(m.swapCounts.clean1.v3,1);
  const calls=fs.readFileSync(path.join(h.root,'fixture-requests.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(calls.length,44);assert.equal(calls.filter(x=>x.host==='eth-mainnet.g.alchemy.com').length,6);
 }finally{cleanup(h);}
});
test('amended entrypoint refuses admission when observed factory inventory proves >2000 lower bound',()=>{
 const h=setup();try{
  const r=run(h,'clean-1',{FIXTURE_MANY:'1'},1);assert.match(r.stderr,/BUDGET_ADMISSION_BLOCKED/);
  assert.equal(read(h,'budget-state-total.json').requests,4);
  assert.equal(read(h,'budget-admission-latest.json').feasibleLowerBound,false);
  assert.equal(fs.existsSync(path.join(h.root,'clean-1.json')),false);
 }finally{cleanup(h);}
});
test('amended entrypoint refuses independent non-object receipt and provider coverage error',()=>{
 for(const extra of [{FIXTURE_MISMATCH:'1'},{FIXTURE_GAP:'1'}]){
  const h=setup();try{
   const r=run(h,'clean-1',extra,1);
   assert.match(r.stderr,/SECOND_RPC_RECEIPT_MISMATCH|UNKNOWN_COVERAGE_PRESENT/);
   assert.equal(fs.existsSync(path.join(h.root,'clean-1.json')),false);
  }finally{cleanup(h);}
 }
});
test('amended entrypoint refuses missing cumulative budget on resume, and unauthorized SHA before transport',()=>{
 let h=setup();try{
  const r=run(h,'resume',{},1);assert.match(r.stderr,/BUDGET_STATE_INVALID/);
  assert.equal(fs.existsSync(path.join(h.root,'fixture-requests.jsonl')),false);
 }finally{cleanup(h);}
 h=setup();try{
  const r=run(h,'clean-1',{BD07_FULL_APPROVED_SHA:'b'.repeat(40)},1);assert.match(r.stderr,/MANUAL_FULL_PROOF_APPROVAL_REQUIRED/);
  assert.equal(fs.existsSync(path.join(h.root,'fixture-requests.jsonl')),false);
 }finally{cleanup(h);}
});

test('amended exact Infura documented duration constraint splits range without treating HTTP failures as empty',()=>{
 const h=setup();try{
  run(h,'clean-1',{FIXTURE_INFURA_DURATION:'1'});
  const total=read(h,'budget-state-total.json');
  assert.ok(total.failures>0);
  assert.ok(fs.readFileSync(path.join(h.root,'telemetry-clean-1.jsonl'),'utf8').includes('RANGE_OVER_LIMIT'));
  assert.equal(read(h,'clean-1.json').completed,true);
 }finally{cleanup(h);}
});
test('amended cumulative ceiling across modes and receipt cost counters refuse restart, deletion or request 2001',()=>{
 const h=setup();try{
  run(h,'clean-1');run(h,'clean-2');run(h,'interrupted',{},10);
  const p=path.join(h.root,'budget-state-total.json');
  let total=read(h,'budget-state-total.json');
  while(total.requests<2000)total=policy.consume(total,total.configDigest,'eth_getLogs','primary');
  fs.writeFileSync(p,JSON.stringify(total));
  const before=fs.readFileSync(path.join(h.root,'fixture-requests.jsonl'),'utf8');
  const r=run(h,'resume',{},1);assert.match(r.stderr,/BUDGET_EXHAUSTED/);
  assert.equal(read(h,'budget-state-total.json').requests,2000);
  assert.equal(fs.readFileSync(path.join(h.root,'fixture-requests.jsonl'),'utf8'),before);
  fs.unlinkSync(p);
  const retry=run(h,'resume',{},1);assert.match(retry.stderr,/BUDGET_STATE_INVALID/);
 }finally{cleanup(h);}
});

test('amended workflow is separate manual-only, exact SHA and free-tier gated, read-only, versioned result paths',()=>{
 const yaml=fs.readFileSync(path.resolve(__dirname,'../../.github/workflows/bd-07-full-proof-infura-alchemy-v1.yml'),'utf8');
 assert.match(yaml,/^on:\s*\n  workflow_dispatch:/m);assert.doesNotMatch(yaml,/^  (push|pull_request|schedule):/m);
 assert.match(yaml,/contents: read/);assert.doesNotMatch(yaml,/contents: write|git push|BD07_CROSSCHECK_RPC_URL/);
 assert.match(yaml,/group: bd07-provider-capability-v1/);
 assert.match(yaml,/test "\$APPROVED_SHA" = "\$GITHUB_SHA"/);assert.match(yaml,/test "\$FREE_TIER_CONFIRMED" = true/);
 assert.match(yaml,/BD07_FULL_PROOF_VERSION: v1/);assert.match(yaml,/results-infura-alchemy-v1/);
 assert.ok(yaml.indexOf('Run offline fixtures')<yaml.indexOf('secrets.BD07_PRIMARY_RPC_URL'));
});
