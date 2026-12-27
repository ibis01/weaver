'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const CLI=path.resolve(__dirname,'../../scripts/bd-07-proof/run-proof.js');
const hex=n=>BigInt(n).toString(16).padStart(64,'0');
const signed=n=>hex(BigInt(n)<0n ? (1n<<256n)+BigInt(n) : BigInt(n));
const addrWord=a=>hex(BigInt(a));
const V2='0x1111111111111111111111111111111111111111';
const V3='0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const T0='0x2222222222222222222222222222222222222222';
const T1='0x3333333333333333333333333333333333333333';
const F2='0x5c69bee701ef814a2b6a3edd4b1652cb9cc5aa6f';
const F3='0x1f98431c8ad98523631ae4a59f267346ea31f984';
const TOPIC={
  c2:'0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9',
  c3:'0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118',
  s2:'0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822',
  s3:'0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67'
};
const BH='0x'+'b'.repeat(64);
function log(address,block,logIndex,topics,data) {
 return {address,blockNumber:'0x'+block.toString(16),blockHash:BH,transactionHash:'0x'+block.toString(16).padStart(64,'0'),
   transactionIndex:'0x0',logIndex:'0x'+logIndex.toString(16),topics,data:'0x'+data};
}
const C2=log(F2,20000001,0,[TOPIC.c2,'0x'+addrWord(T0),'0x'+addrWord(T1)],addrWord(V2)+hex(1));
const C3=log(F3,20000002,1,[TOPIC.c3,'0x'+addrWord(T0),'0x'+addrWord(T1),'0x'+hex(3000)],hex(60)+addrWord(V3));
const S2=log(V2,20000003,0,[TOPIC.s2,'0x'+addrWord(T0),'0x'+addrWord(T1)],hex(5)+hex(0)+hex(0)+hex(8));
const S3=log(V3,20000004,0,[TOPIC.s3,'0x'+addrWord(T0),'0x'+addrWord(T1)],signed(-7)+signed(11)+hex(12345678)+hex(987654)+signed(-60));
const EVENTS=[C2,C3,S2,S3];

function mockRpcScript() {
  return [
    "const EVENTS="+JSON.stringify(EVENTS)+";",
    "const F2="+JSON.stringify(F2)+", V3="+JSON.stringify(V3)+",V2="+JSON.stringify(V2)+";",
    "let logCalls=0;",
    "global.fetch=async(url,options)=>{",
    " const body=JSON.parse(options.body), method=body.method, params=body.params;",
    " let result;",
    " if(method==='eth_chainId'){ result=process.env.BD07_FIXTURE_WRONG_CHAIN==='1'?'0x2':'0x1';",
    " } else if(method==='eth_getBlockByNumber'){",
    "   const tag=params[0];",
    "   if(tag==='finalized'){ result={number:process.env.BD07_FIXTURE_OLD_FINALIZED==='1'?'0x12c0000':'0x131540f',hash:'0x'+'c'.repeat(64),parentHash:'0x'+'d'.repeat(64)};",
    "   } else { const n=Number(BigInt(tag)); result={number:tag,hash:'0x'+n.toString(16).padStart(64,'0'),parentHash:n>0?'0x'+(n-1).toString(16).padStart(64,'0'):'0x'+'0'.repeat(64)}; }",
    " } else if(method==='eth_getLogs'){",
    "   const q=params[0], address=String(q.address).toLowerCase();",
    "   const from=Number(BigInt(q.fromBlock)),to=Number(BigInt(q.toBlock));",
    "   logCalls++;",
    "   const fault=process.env.BD07_FIXTURE_RPC_FAULT;",
    "   const respond=(payload)=>({ok:true,status:200,text:async()=>JSON.stringify(payload)});",
    "   const error=(code,message)=>respond({jsonrpc:'2.0',id:body.id,error:{code,message}});",
    "   if(fault==='range-then-html' && [1,2,3,4,7,10].includes(logCalls)) return error(-32005,'maximum block range exceeded');",
    "   if(fault==='range-then-html' && logCalls>=11) return {ok:true,status:200,text:async()=>'<html>gateway outage</html>'};",
    "   if(fault==='range-only' && to-from>4999) return error(-32005,'query returned more than 10000 results');",
    "   if(fault==='html-429') return {ok:false,status:429,headers:{get:()=>null},text:async()=>{throw Error('non-200 body must not be read');}};",
    "   if(fault==='http-206') return {ok:true,status:206,text:async()=>JSON.stringify({jsonrpc:'2.0',id:body.id,result:[]})};",
    "   if(fault==='html-503' || (fault==='transient-recovery' && logCalls===1)) return {ok:false,status:503,text:async()=>'<html>temporarily unavailable</html>'};",
    "   if(fault==='long-retry-after') return {ok:false,status:429,headers:{get:()=> '120'},text:async()=>'<html>rate limit</html>'};",
    "   if(fault==='rpc-rate-limit') return error(-32005,'Too many requests; request rate limit');",
    "   if(fault==='generic-limit') return error(-32005,'Limit exceeded');",
    "   if(fault==='wrong-id') return respond({jsonrpc:'2.0',id:body.id+1,result:[]});",
    "   if(fault==='wrong-version') return respond({jsonrpc:'1.0',id:body.id,result:[]});",
    "   if(fault==='missing-result') return respond({jsonrpc:'2.0',id:body.id});",
    "   if(fault==='both-result-error') return respond({jsonrpc:'2.0',id:body.id,result:[],error:{code:-32005,message:'maximum block range exceeded'}});",
    "   if(fault==='malformed-error') return respond({jsonrpc:'2.0',id:body.id,error:{message:'maximum block range exceeded'}});",
    "   if(fault==='non-array-result') return respond({jsonrpc:'2.0',id:body.id,result:{logs:[]}});",
    "   if(fault==='wrong-scope') return respond({jsonrpc:'2.0',id:body.id,result:[{...EVENTS[0],address:V3}]});",
    "   if(fault==='pool-html' && address===V3) return {ok:true,status:200,text:async()=>'<html>outage</html>'};",
    "   if(fault==='network-failure') throw new Error('network unavailable');",
    "   if(process.env.BD07_FIXTURE_FAIL_COVERAGE==='1' && address===F2 && from<=20000001 && to>=20000001) return {ok:false,status:503,text:async()=>JSON.stringify({error:{message:'simulated provider failure'}})};",
    "   result=EVENTS.filter(e=>e.address.toLowerCase()===address && e.topics[0]===q.topics[0] && Number(BigInt(e.blockNumber))>=from && Number(BigInt(e.blockNumber))<=to);",
    "   if(process.env.BD07_FIXTURE_MALFORMED==='1' && address===V3) result=[{...EVENTS[3],data:'0x123'}];",
    " } else if(method==='eth_getTransactionReceipt'){",
    "   const e=EVENTS.find(e=>e.transactionHash===params[0] && [V2,V3].includes(e.address));",
    "   result=e?{transactionHash:e.transactionHash,blockHash:e.blockHash,logs:[e]}:null;",
    "   if(process.env.BD07_FIXTURE_CROSS_MISMATCH==='1' && String(url).includes('publicnode.com') && result) result={...result,blockHash:'0x'+'0'.repeat(64)};",
    " } else throw Error('Unexpected RPC: '+method);",
    " return {ok:true,status:200,text:async()=>JSON.stringify({jsonrpc:'2.0',id:body.id,result})};",
    "};"
  ].join('\n');
}
function invoke(mode,root,mock,env={}) {
 return spawnSync(process.execPath,['--require',mock,CLI,mode],{
   encoding:'utf8',timeout:20000,env:{...process.env,BD07_RESULTS_ROOT:root,...env}
 });
}
function run(mode,root,mock,env={},expected=0) {
 const result=invoke(mode,root,mock,env);
 assert.equal(result.status,expected,mode+' stderr: '+result.stderr+' stdout: '+result.stdout);
 return result;
}
function setup(t) {
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'weaver-bd07-offline-'));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const mock=path.join(home,'mock.cjs'),root=path.join(home,'results');
 fs.writeFileSync(mock,mockRpcScript()); fs.mkdirSync(root);
 return {root,mock};
}
function load(root,name){return JSON.parse(fs.readFileSync(path.join(root,name),'utf8'));}
test('real CLI: two clean replays, deterministic interruption=10, durable resume, nonempty event and coverage equality',t=>{
 const {root,mock}=setup(t);
 run('clean-1',root,mock);
 run('clean-2',root,mock);
 run('interrupted',root,mock,{},10);
 assert.equal(load(root,'recovery-checkpoint.json').cursor.poolIndex,1);
 run('resume',root,mock);
 run('finalize',root,mock);
 const a=load(root,'clean-1.json'),b=load(root,'clean-2.json'),c=load(root,'resumed.json');
 assert.ok(a.swapCounts.v2>0&&a.swapCounts.v3>0);
 assert.equal(a.canonicalEventDigest,b.canonicalEventDigest);
 assert.equal(a.canonicalEventDigest,c.canonicalEventDigest);
 assert.equal(a.canonicalCoverageDigest,b.canonicalCoverageDigest);
 assert.equal(a.canonicalCoverageDigest,c.canonicalCoverageDigest);
 assert.equal(c.crossChecks.length,2);
 const total=load(root,'budget-state-total.json');
 assert.ok(total.requests>0&&total.requests<=2000);
 assert.ok(c.requestCounts.requests>load(root,'interrupted.json').requestCounts.requests);
});
test('negative: wrong chain id fails closed',t=>{
 const {root,mock}=setup(t); const r=invoke('clean-1',root,mock,{BD07_FIXTURE_WRONG_CHAIN:'1'}); assert.equal(r.status,1); assert.match(r.stderr,/CHAIN_ID_MISMATCH/);
});
test('negative: persisted budget at 1999 refuses the next request at the hard ceiling',t=>{
 const {root,mock}=setup(t);
 fs.writeFileSync(path.join(root,'budget-state-clean-1.json'),JSON.stringify({requests:1999,failures:0}));
 fs.writeFileSync(path.join(root,'budget-state-total.json'),JSON.stringify({requests:1999,failures:0}));
 const r=invoke('clean-1',root,mock);
 assert.equal(r.status,1);assert.match(r.stderr,/BUDGET_EXHAUSTED/);
});

test('negative: failed range is not silently counted as zero',t=>{
 const {root,mock}=setup(t),r=invoke('clean-1',root,mock,{BD07_FIXTURE_FAIL_COVERAGE:'1'});
 assert.equal(r.status,1);assert.match(r.stderr,/UNKNOWN_COVERAGE_PRESENT/);
});
test('negative: coverage with an internal gap is rejected',()=>{
 const {root,mock}=setup({after(){}});
 // Directly exercise the exported coverage validator with a gap in the expected interval.
 const mod=require('../../scripts/bd-07-proof/run-proof.js');
 assert.throws(()=>mod.assertCompleteCoverage([
   {scopeType:'factory',scopeId:F2,topic:TOPIC.c2,from:20000000,to:20000010,status:'COMPLETE'},
   {scopeType:'factory',scopeId:F2,topic:TOPIC.c2,from:20000012,to:20009999,status:'COMPLETE'}
 ],[{scopeType:'factory',scopeId:F2,topic:TOPIC.c2,from:20000000,to:20009999}]),/COVERAGE_GAP/);
});

test('negative: malformed swap fails coverage gate',t=>{
 const {root,mock}=setup(t),r=invoke('clean-1',root,mock,{BD07_FIXTURE_MALFORMED:'1'});
 assert.equal(r.status,1);assert.match(r.stderr,/UNKNOWN_COVERAGE_PRESENT|POOL_COVERAGE_UNRESOLVED/);
 assert.equal(fs.existsSync(path.join(root,'clean-1.json')),false);
 assert.ok(load(root,'failure-clean-1.json').unknownCoverage.length>0);
});
test('negative: independent RPC contradiction fails closed',t=>{
 const {root,mock}=setup(t),r=invoke('clean-1',root,mock,{BD07_FIXTURE_CROSS_MISMATCH:'1'});
 assert.equal(r.status,1);assert.match(r.stderr,/SECOND_RPC_RECEIPT_MISMATCH/);
});
test('negative: finalized head cannot precede proof range',t=>{
 const {root,mock}=setup(t); const r=invoke('clean-1',root,mock,{BD07_FIXTURE_OLD_FINALIZED:'1'}); assert.equal(r.status,1); assert.match(r.stderr,/FINALIZED_HEAD_BEFORE_PROOF_RANGE/);
});
test('negative: altered persisted pool registry refuses recovery',t=>{
 const {root,mock}=setup(t);run('interrupted',root,mock,{},10);
 const p=path.join(root,'recovery-checkpoint.json'),data=load(root,'recovery-checkpoint.json');
 data.pools.reverse();fs.writeFileSync(p,JSON.stringify(data));
 const r=invoke('resume',root,mock);
 assert.equal(r.status,1);assert.match(r.stderr,/CHECKPOINT_INVALID/);
});
test('negative: incomplete persisted coverage refuses recovery',t=>{
 const {root,mock}=setup(t);run('interrupted',root,mock,{},10);
 const p=path.join(root,'recovery-checkpoint.json'),data=load(root,'recovery-checkpoint.json');
 data.coverage.push({scopeType:'pool',scopeId:V2,topic:TOPIC.s2,from:20000003,to:20000003,status:'UNKNOWN',reason:'TEST'});
 fs.writeFileSync(p,JSON.stringify(data));
 const r=invoke('resume',root,mock);
 assert.equal(r.status,1);assert.match(r.stderr,/CHECKPOINT_UNRESOLVED_COVERAGE/);
});
function telemetry(root,mode='clean-1'){
 return fs.readFileSync(path.join(root,'telemetry-'+mode+'.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
}
function assertFailedCoverage(root,expectedCode,expectedRequests){
 const failure=load(root,'failure-clean-1.json');
 assert.equal(failure.completed,false);
 assert.equal(failure.code,'UNKNOWN_COVERAGE_PRESENT');
 assert.ok(failure.unknownCoverage.some(c=>c.status==='UNKNOWN'&&c.reason===expectedCode));
 assert.equal(failure.cumulativeRequestCounts.requests,expectedRequests);
 assert.equal(fs.existsSync(path.join(root,'clean-1.json')),false);
 return failure;
}
test('live-shaped failure: genuine range splits then non-JSON outage trips the circuit, never exhausts 2000',t=>{
 const {root,mock}=setup(t);
 const result=invoke('clean-1',root,mock,{BD07_FIXTURE_RPC_FAULT:'range-then-html'});
 assert.equal(result.status,1);assert.match(result.stderr,/UNKNOWN_COVERAGE_PRESENT/);
 const f=assertFailedCoverage(root,'MALFORMED_RESPONSE',14);
 assert.equal(f.cumulativeRequestCounts.failures,8);
 const events=telemetry(root);
 assert.deepEqual(events.filter(e=>e.type==='rpc').map(e=>e.code),[
  ...Array(6).fill('RANGE_OVER_LIMIT'),'MALFORMED_RESPONSE','MALFORMED_RESPONSE']);
 assert.deepEqual(events.filter(e=>e.type==='rpc').map(e=>e.requestNumber),[3,4,5,6,9,12,13,14]);
 assert.equal(events.filter(e=>e.type==='circuit').length,1);
 assert.ok(f.unknownCoverage.some(c=>c.reason==='PROVIDER_CIRCUIT_OPEN'));
 assert.equal(fs.existsSync(path.join(root,'clean-1-checkpoint.json')),false);
});
for(const [fault,expectedCode,httpStatus,expectedRequests] of [
 ['html-429','RATE_LIMITED',429,4],['html-503','PROVIDER_FAILURE',503,4],
 ['http-206','PROVIDER_FAILURE',206,3],
 ['long-retry-after','RATE_LIMITED',429,3],['rpc-rate-limit','RATE_LIMITED',200,4],
 ['generic-limit','PROVIDER_FAILURE',200,3],['wrong-id','MALFORMED_RESPONSE',200,4],
 ['wrong-version','MALFORMED_RESPONSE',200,4],['missing-result','MALFORMED_RESPONSE',200,4],
 ['both-result-error','MALFORMED_RESPONSE',200,4],['malformed-error','MALFORMED_RESPONSE',200,4],
 ['non-array-result','MALFORMED_RESPONSE',200,4],['wrong-scope','MALFORMED_RESPONSE',200,4],
 ['network-failure','PROVIDER_FAILURE',null,4]
]){
 test('non-range fault '+fault+' stops with bounded requests and UNKNOWN coverage',t=>{
  const {root,mock}=setup(t);
  const result=invoke('clean-1',root,mock,{BD07_FIXTURE_RPC_FAULT:fault});
  assert.equal(result.status,1);assert.match(result.stderr,/UNKNOWN_COVERAGE_PRESENT/);
  assertFailedCoverage(root,expectedCode,expectedRequests);
  const events=telemetry(root), attempts=events.filter(e=>e.type==='rpc');
  assert.equal(attempts.length,expectedRequests-2);
  assert.ok(attempts.every(e=>e.code===expectedCode&&e.httpStatus===httpStatus));
  assert.equal(events.filter(e=>e.type==='circuit').length,1);
 });
}
test('successful genuine range bisection and one transient retry preserve canonical replay and coverage digests',t=>{
 const {root,mock}=setup(t);
 run('clean-1',root,mock,{BD07_FIXTURE_RPC_FAULT:'range-only'});
 run('clean-2',root,mock,{BD07_FIXTURE_RPC_FAULT:'transient-recovery'});
 run('interrupted',root,mock,{BD07_FIXTURE_RPC_FAULT:'range-only'},10);
 run('resume',root,mock,{BD07_FIXTURE_RPC_FAULT:'range-only'});
 run('finalize',root,mock);
 const a=load(root,'clean-1.json'), b=load(root,'clean-2.json'), c=load(root,'resumed.json');
 for(const field of ['canonicalEventDigest','canonicalCoverageDigest','canonicalPoolDiscoveryDigest','observedHeaderDigest']){
  assert.equal(a[field],b[field]);assert.equal(a[field],c[field]);
 }
 assert.ok(telemetry(root).some(e=>e.code==='RANGE_OVER_LIMIT'));
 assert.equal(telemetry(root,'clean-2').filter(e=>e.type==='rpc').length,1);
 assert.ok(load(root,'budget-state-total.json').requests<=2000);
});
test('outage during pool scan does not advance checkpoint or fabricate completion',t=>{
 const {root,mock}=setup(t);
 const result=invoke('clean-1',root,mock,{BD07_FIXTURE_RPC_FAULT:'pool-html'});
 assert.equal(result.status,1);assert.match(result.stderr,/UNKNOWN_COVERAGE_PRESENT/);
 const f=load(root,'failure-clean-1.json');
 assert.ok(f.unknownCoverage.some(c=>c.scopeType==='pool'&&c.scopeId===V3&&c.reason==='MALFORMED_RESPONSE'));
 assert.equal(load(root,'clean-1-checkpoint.json').cursor.poolIndex,1);
 assert.equal(fs.existsSync(path.join(root,'clean-1.json')),false);
});
test('retry consumes cumulative budget and never issues request 2001',t=>{
 const {root,mock}=setup(t);
 fs.writeFileSync(path.join(root,'budget-state-total.json'),JSON.stringify({requests:1996,failures:0}));
 const result=invoke('clean-1',root,mock,{BD07_FIXTURE_RPC_FAULT:'html-503'});
 assert.equal(result.status,1);assert.match(result.stderr,/UNKNOWN_COVERAGE_PRESENT/);
 const f=load(root,'failure-clean-1.json');
 assert.equal(f.cumulativeRequestCounts.requests,2000);
 assert.equal(f.cumulativeRequestCounts.failures,2);
 assert.equal(telemetry(root).filter(e=>e.type==='rpc').at(-1).cumulativeRequestNumber,2000);
 assert.equal(fs.existsSync(path.join(root,'clean-1.json')),false);
});
