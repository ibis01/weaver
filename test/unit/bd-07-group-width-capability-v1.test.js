'use strict';
const test=typeof global.it==='function'?global.it:require('node:test');
const assert=require('node:assert/strict');
const P=require('../../scripts/bd-07-method-probe/group-width-v1');
const H=n=>'0x'+n.toString(16).padStart(64,'0'),tag=n=>'0x'+n.toString(16);
const env={GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:P.BRANCH,GITHUB_SHA:'a'.repeat(40),BD07_GROUP_APPROVED_SHA:'a'.repeat(40),
 BD07_GROUP_FREE_TIER_CONFIRMED:'true',BD07_PRIMARY_RPC_URL:'https://mainnet.infura.io/v3/fixture-only'};
const log=(address,i)=>({address,transactionHash:H(i+1),blockHash:H(77),blockNumber:tag(P.PLAN.toBlock),transactionIndex:tag(i),logIndex:tag(i),removed:false,
 topics:[P.PLAN.topic,H(4),H(5)],data:'0x'+'0'.repeat(256)});
function fixtures(){const rows=[log(P.ALL[0],0),log(P.ALL[21],1),log(P.ALL[22],2),log(P.ALL[43],3)];return ['0x1',[...rows].reverse(),rows.slice(0,2),rows.slice(2)];}
async function run(mutate=()=>{},options={}){
 const results=fixtures();let time=0,calls=[];
 const receipt=await P.probe({env:{...env,...options.env},clock:()=>time,pause:async n=>{time+=options.stall?0:n;},fetcher:async(url,req)=>{
  const request=JSON.parse(req.body),[method,params]=P.schedule[calls.length];assert.equal(request.id,calls.length+1);assert.equal(request.method,method);
  assert.deepEqual(request.params,params);assert.equal(request.jsonrpc,'2.0');assert.equal(new URL(url).hostname,'mainnet.infura.io');assert.equal(req.redirect,'error');calls.push(request);
  const response={status:200,body:{jsonrpc:'2.0',id:request.id,result:structuredClone(results[request.id-1])}};
  mutate(response,request.id);return new Response(typeof response.body==='string'?response.body:JSON.stringify(response.body),{status:response.status});
 }});
 assert.equal(receipt.requests,calls.length);assert.equal(receipt.httpEnvelopes,calls.length);
 assert(!JSON.stringify(receipt).includes('fixture-only'));assert.equal(receipt.originalFullProofAccepted,false);
 assert.equal(receipt.originalStageAccepted,false);assert.equal(receipt.captureReplayAccepted,false);return receipt;
}
test('group-width: exact archived manifest and 44 addresses deterministic 22/22 partition',()=>{
 assert.equal(P.PLAN.fromBlock,20000750);assert.equal(P.PLAN.toBlock,20000999);assert.equal(P.ALL.length,44);
 assert.equal(new Set(P.ALL).size,44);assert.deepEqual(P.ALL,[...P.ALL].sort());assert.deepEqual([...P.HALVES[0],...P.HALVES[1]],P.ALL);
 assert.equal(P.PLAN_SHA,'0e32027c2f6bc0597a03a6b3ce49b40eff116bb312c075847561855754938cb8');
});
test('group-width: exact four requests, grouped order independent union, 770 estimated credits',async()=>{
 const r=await run();assert.equal(r.completed,true,r.failure);assert.equal(r.requests,4);assert.equal(r.estimatedInfuraCredits,770);
 assert.deepEqual(r.calls.map(q=>q.filterAddressCount),[null,44,22,22]);assert(r.calls.slice(1).every(c=>c.spacingMs>=2500));
 assert.equal(r.observations.groupedCount,4);assert.deepEqual(r.observations.halfCounts,[2,2]);assert.equal(r.observations.unionDigest,r.observations.groupedDigest);
});
for(const [label,options] of [['push',{env:{GITHUB_EVENT_NAME:'push'}}],['main',{env:{GITHUB_REF:'refs/heads/main'}}],['wrong SHA',{env:{BD07_GROUP_APPROVED_SHA:'b'.repeat(40)}}],
 ['no free attestation',{env:{BD07_GROUP_FREE_TIER_CONFIRMED:'false'}}],['other endpoint',{env:{BD07_PRIMARY_RPC_URL:'https://example.com/v3/fixture-only'}}]]){
 test('group-width: refuses '+label+' before requests',async()=>{const r=await run(()=>{},options);assert.equal(r.completed,false);assert.equal(r.requests,0);});
}
for(const [label,id,mutation,code] of [
 ['429',2,r=>{r.status=429;r.body='fixture-only'},'RATE_LIMITED'],
 ['402',3,r=>{r.status=402;r.body='fixture-only'},'PAYMENT_REQUIRED'],
 ['unsupported',2,r=>{r.body={jsonrpc:'2.0',id:2,error:{code:-32601,message:'fixture-only'}}},'METHOD_UNSUPPORTED'],
 ['actual range limit',2,r=>{r.body={jsonrpc:'2.0',id:2,error:{code:-32005,message:'query timeout exceeded'}}},'RPC_PROVIDER_ERROR'],
 ['HTTP200 HTML',2,r=>{r.body='<html>fixture-only</html>'},'NON_JSON_RESPONSE'],
 ['wrong ID',2,r=>{r.body.id=1},'RPC_ENVELOPE_INVALID'],
 ['wrong chain',1,r=>{r.body.result='0x2'},'WRONG_CHAIN'],
 ['empty full',2,r=>{r.body.result=[]},'NONEMPTY_UNCAPPED_LOGS_REQUIRED'],
 ['empty half',3,r=>{r.body.result=[]},'NONEMPTY_UNCAPPED_LOGS_REQUIRED'],
 ['capped result',2,r=>{r.body.result=Array(10000).fill(r.body.result[0])},'NONEMPTY_UNCAPPED_LOGS_REQUIRED'],
 ['out of scope address',2,r=>{r.body.result[0].address='0x'+'a'.repeat(40)},'LOG_OUTSIDE_FIXED_SAMPLE'],
 ['incorrect half',3,r=>{r.body.result[0].address=P.HALVES[1][0]},'LOG_OUTSIDE_FIXED_SAMPLE'],
 ['outside block range',2,r=>{r.body.result[0].blockNumber=tag(P.PLAN.fromBlock-1)},'LOG_OUTSIDE_FIXED_SAMPLE'],
 ['removed log',2,r=>{r.body.result[0].removed=true},'INVALID_V2_SWAP_LOG'],
 ['invalid swap data',2,r=>{r.body.result[0].data='0x'},'INVALID_V2_SWAP_LOG'],
 ['duplicate event',2,r=>{r.body.result.push(r.body.result[0])},'DUPLICATE_LOG_IDENTITY'],
 ['block hash disagreement',2,r=>{r.body.result[0].blockHash=H(8)},'BLOCK_HASH_DISAGREEMENT'],
 ['transaction slot disagreement',2,r=>{r.body.result[0].transactionIndex=r.body.result[1].transactionIndex},'TRANSACTION_SLOT_DISAGREEMENT'],
 ['group omission',2,r=>{r.body.result.pop()},'GROUPED_HALVES_LOG_MISMATCH'],
 ['half differing data',4,r=>{r.body.result[0].data='0x'+'1'.repeat(256)},'GROUPED_HALVES_LOG_MISMATCH']
])test('group-width: '+label+' fails closed, no retry',async()=>{const r=await run((response,n)=>{if(n===id)mutation(response);});
 assert.equal(r.completed,false);assert.equal(r.failure,code);assert.equal(r.requests,label==='group omission'?4:id);});
test('group-width: stalled response clock refuses next call',async()=>{const r=await run(()=>{},{stall:true});assert.equal(r.failure,'PACING_FAILED');assert.equal(r.requests,1);});
