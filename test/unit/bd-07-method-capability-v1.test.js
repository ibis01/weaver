'use strict';
const test=typeof global.it==='function'?global.it:require('node:test');
const assert=require('node:assert/strict');
const P=require('../../scripts/bd-07-method-probe/probe-v1');
const H=n=>'0x'+n.toString(16).padStart(64,'0');
const A=n=>'0x'+n.toString(16).padStart(40,'0');
const env={GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:P.BRANCH,GITHUB_SHA:'a'.repeat(40),BD07_METHOD_APPROVED_SHA:'a'.repeat(40),
  BD07_METHOD_FREE_TIER_CONFIRMED:'true',BD07_PRIMARY_RPC_URL:'https://mainnet.infura.io/v3/fixture-only',
  BD07_ALCHEMY_RPC_URL:'https://eth-mainnet.g.alchemy.com/v2/fixture-only'};
function fixture(){
  const h={number:P.TAG,hash:P.BASELINE.blockHash,parentHash:P.BASELINE.parentHash,timestamp:'0x'+P.BASELINE.timestamp.toString(16),receiptsRoot:H(4),transactions:[H(1),H(2),H(3)]};
  const log=(index,tx,address,topic=P.TOPIC)=>({blockNumber:P.TAG,blockHash:h.hash,transactionHash:h.transactions[tx],transactionIndex:'0x'+tx.toString(16),logIndex:'0x'+index.toString(16),
    address,topics:[topic,H(11),H(12)],data:H(13),removed:false});
  const one=log(0,0,P.ADDRESSES[0]),other=log(1,0,A(9),H(10)),two=log(2,1,P.ADDRESSES[1]);
  const receipts=h.transactions.map((transactionHash,i)=>({blockNumber:P.TAG,blockHash:h.hash,transactionHash,transactionIndex:'0x'+i.toString(16),status:i===2?'0x0':'0x1',logs:[[one,other],[two],[]][i]}));
  const baseline={...P.BASELINE,wethCount:1,wethDigest:P.hash([P.normalizeLog(one,P.header(h,P.BASELINE))])};
  const results=['0x1','0x1',h,structuredClone(h),[one],[two],[two,one],receipts.reverse()];
  return {baseline,results};
}
async function run(mutate=()=>{},options={}){
  const {baseline,results}=fixture();let time=0,issues=[];
  const receipt=await P.probe({env:{...env,...options.env},baseline,clock:()=>time,sleep:async n=>{time+=options.stall?0:n;},
    fetcher:async (url,req)=>{
      const request=JSON.parse(req.body),[role,method,params]=P.SCHEDULE[issues.length];
      assert.equal(request.jsonrpc,'2.0');assert.equal(request.id,issues.length+1);assert.equal(request.method,method);assert.deepEqual(request.params,params);
      assert.equal(new URL(url).hostname,role==='primary'?'mainnet.infura.io':'eth-mainnet.g.alchemy.com');
      assert.equal(req.redirect,'error');issues.push(request);
      const response={status:200,body:{jsonrpc:'2.0',id:request.id,result:structuredClone(results[request.id-1])}};
      mutate(response,request.id);
      return new Response(typeof response.body==='string'?response.body:JSON.stringify(response.body),{status:response.status});
    }});
  assert.equal(receipt.requests,issues.length);assert.equal(receipt.httpEnvelopes,issues.length);
  assert(!JSON.stringify(receipt).includes('fixture-only'));assert.equal(receipt.originalFullProofAccepted,false);assert.equal(receipt.originalStageAccepted,false);assert.equal(receipt.captureReplayAccepted,false);
  return receipt;
}
test('method-only: exact eight-call single/grouped/complete receipt crosscheck and costs',async()=>{
  const r=await run();assert.equal(r.completed,true);assert.equal(r.requests,8);assert.equal(r.estimatedInfuraCredits,850);
  assert.equal(r.estimatedAlchemyBillingCu,40);assert.equal(r.estimatedAlchemyThroughputCu,525);
  assert.deepEqual(r.observations.singleCounts,[1,1]);assert.equal(r.observations.receiptCount,3);assert.equal(r.observations.receiptTotalLogs,3);
  assert.equal(r.observations.groupedDigest,r.observations.receiptMatchedDigest);
  assert(r.calls.slice(1).every(c=>c.spacingMs>=2500));assert(r.calls.every(c=>c.status==='verified'));
});
for(const [label,options] of [['push',{env:{GITHUB_EVENT_NAME:'push'}}],['main',{env:{GITHUB_REF:'refs/heads/main'}}],['wrong SHA',{env:{BD07_METHOD_APPROVED_SHA:'b'.repeat(40)}}],['no free attestation',{env:{BD07_METHOD_FREE_TIER_CONFIRMED:'false'}}],['other endpoint',{env:{BD07_PRIMARY_RPC_URL:'https://example.com/v3/fixture-only'}}]]){
  test('method-only: refuse '+label+' before requests',async()=>{const r=await run(()=>{},options);assert.equal(r.completed,false);assert.equal(r.requests,0);});
}
for(const [label,id,mutation,code] of [
  ['429',5,r=>{r.status=429;r.body='fixture-only'},'RATE_LIMITED'],
  ['402',8,r=>{r.status=402;r.body='fixture-only'},'PAYMENT_REQUIRED'],
  ['unsupported',8,r=>{r.body={jsonrpc:'2.0',id:8,error:{code:-32601,message:'fixture-only'}}},'METHOD_UNSUPPORTED'],
  ['HTTP200 HTML',5,r=>{r.body='<html>fixture-only</html>'},'NON_JSON_RESPONSE'],
  ['wrong ID',7,r=>{r.body.id=1},'RPC_ENVELOPE_INVALID'],
  ['wrong chain',2,r=>{r.body.result='0x2'},'WRONG_CHAIN'],
  ['wrong historical hash',3,r=>{r.body.result.hash=H(55)},'BLOCK_HEADER_MISMATCH'],
  ['header disagreement',4,r=>{r.body.result.receiptsRoot=H(55)},'HEADER_CROSSCHECK_MISMATCH'],
  ['prior WETH digest mismatch',5,r=>{r.body.result[0].data=H(55)},'WETH_PRIOR_EVIDENCE_MISMATCH'],
  ['empty single',6,r=>{r.body.result=[]},'NONEMPTY_UNCAPPED_LOGS_REQUIRED'],
  ['out of scope grouped log',7,r=>{r.body.result[0].address=A(99)},'LOG_OUTSIDE_FILTER'],
  ['grouped omission',7,r=>{r.body.result.pop()},'GROUPED_SINGLE_LOG_MISMATCH'],
  ['grouped duplicate',7,r=>{r.body.result.push(r.body.result[0])},'DUPLICATE_LOG_INDEX'],
  ['null receipt',8,r=>{r.body.result=null},'RECEIPT_COUNT_MISMATCH'],
  ['missing receipt',8,r=>{r.body.result.pop()},'RECEIPT_COUNT_MISMATCH'],
  ['duplicate receipt',8,r=>{r.body.result[0]=r.body.result[1]},'RECEIPT_TRANSACTION_MISMATCH'],
  ['wrong receipt block',8,r=>{r.body.result[0].blockHash=H(88)},'RECEIPT_IDENTITY_MISMATCH'],
  ['receipt failed but logs',8,r=>{r.body.result[1].status='0x0'},'FAILED_RECEIPT_WITH_LOGS'],
  ['missing unrelated receipt log',8,r=>{r.body.result[2].logs.pop()},'RECEIPT_LOG_SEQUENCE_MISMATCH'],
  ['receipt target mismatch',8,r=>{r.body.result[1].logs[0].data=H(88)},'BULK_RECEIPT_LOG_MISMATCH'],
]){
  test('method-only: '+label+' fails closed without retry',async()=>{const r=await run((response,n)=>{if(n===id)mutation(response);});assert.equal(r.completed,false);assert.equal(r.failure,code);assert.equal(r.requests,id);});
}
test('method-only: stalled monotonic clock refuses next call',async()=>{const r=await run(()=>{},{stall:true});assert.equal(r.failure,'PACING_FAILED');assert.equal(r.requests,1);});
