'use strict';
const assert=require('node:assert/strict');
const {test:nodeTest}=require('node:test');
// The repository root uses Mocha BDD; the capability workflow invokes this
// file with node --test. Register with the active runner rather than launching
// a parallel node:test suite inside Mocha and interfering with unrelated
// integration fixtures that share process-global mocks and timers.
function test(name,fn){
  if(typeof global.it==='function'){
    global.it(name,function(){
      if(name.startsWith('pacing: real monotonic timer'))this.timeout(10000);
      return fn();
    });
  }else nodeTest(name,fn);
}
const fs=require('node:fs');
const path=require('node:path');
const {performance}=require('node:perf_hooks');
const {runProbe,runProbeV2}=require('../../scripts/bd-07-proof/provider-capability-probe.js');

const SHA='a'.repeat(40), TOKEN=['fixture','only','not','credential'].join('-');
const env={
  GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/docs/bd-00-reference-architecture',
  GITHUB_SHA:SHA,BD07_PROBE_APPROVED_SHA:SHA,BD07_PROBE_FREE_TIER_CONFIRMED:'true',
  BD07_PRIMARY_RPC_URL:'https://mainnet.infura.io/v3/'+TOKEN,
  BD07_CROSSCHECK_RPC_URL:'https://ethereum-rpc.publicnode.com/?token='+TOKEN
};
const BLOCK=20000000,TAG='0x'+BLOCK.toString(16);
const HASH='0x'+'1'.repeat(64), PARENT='0x'+'2'.repeat(64), TX='0x'+'3'.repeat(64);
const TOPIC='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const WETH='0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2';
const event=(index)=>({blockNumber:TAG,blockHash:HASH,transactionHash:TX,transactionIndex:'0x1',
  logIndex:'0x'+index.toString(16),address:WETH,removed:false,
  topics:[TOPIC,'0x'+'0'.repeat(24)+'4'.repeat(40),'0x'+'0'.repeat(24)+'5'.repeat(40)],
  data:'0x'+'6'.repeat(64)});
const E=[event(3),event(6)];
function harness(fault,advance=ms=>ms){
  let time=0,waits=0; const calls=[];
  const fetcher=async(url,opts)=>{
    assert.equal(opts.redirect,'error');
    assert.ok(opts.signal instanceof AbortSignal);
    const role=new URL(url).hostname==='mainnet.infura.io'?'primary':'crosscheck';
    const req=JSON.parse(opts.body);assert.equal(req.id,calls.length+1);
    calls.push({role,method:req.method,params:req.params,time});
    const ok=result=>({ok:true,status:200,text:async()=>JSON.stringify({jsonrpc:'2.0',id:req.id,result})});
    if(fault==='network')throw new Error(url+' '+TOKEN);
    if(fault==='html-429'||fault==='payment'){
      return {ok:false,status:fault==='html-429'?429:402,headers:new Headers({'retry-after':'90'}),text:async()=>{assert.fail('HTTP body must not be read');}};
    }
    if(fault==='partial-http')return {ok:true,status:206,text:async()=>{assert.fail('partial body must not be read');}};
    if(fault==='html-200')return {ok:true,status:200,text:async()=>'<html>'+TOKEN+'</html>'};
    if(fault==='rpc-error')return {ok:true,status:200,text:async()=>JSON.stringify({jsonrpc:'2.0',id:req.id,error:{code:-32005,message:url+TOKEN}})};
    if(fault==='wrong-id')return {ok:true,status:200,text:async()=>JSON.stringify({jsonrpc:'2.0',id:req.id+1,result:'0x1'})};
    if(fault==='ambiguous-envelope')return {ok:true,status:200,text:async()=>JSON.stringify({jsonrpc:'2.0',id:req.id,result:'0x1',error:{code:-32000,message:TOKEN}})};
    if(req.method==='eth_chainId')return ok(fault==='wrong-chain'&&role==='crosscheck'?'0x5':'0x1');
    if(req.method==='eth_getBlockByNumber'){
      const tag=req.params[0];
      const num=tag==='finalized'?(fault==='old-finality'?BLOCK-1:BLOCK+100+(role==='primary'?1:0)):BLOCK;
      return ok({number:'0x'+num.toString(16),hash:fault==='header-mismatch'&&tag===TAG&&role==='crosscheck'?'0x'+'9'.repeat(64):HASH,parentHash:PARENT,timestamp:'0x123'});
    }
    if(req.method==='eth_getLogs'){
      assert.deepEqual(req.params,[{fromBlock:TAG,toBlock:TAG,address:WETH,topics:[TOPIC]}]);
      if(fault==='empty')return ok([]);
      if(fault==='wrong-scope')return ok([{...E[0],blockNumber:'0x1'}]);
      if(fault==='wrong-log-hash')return ok([{...E[0],blockHash:PARENT}]);
      if(fault==='duplicate')return ok([E[0],E[0]]);
      if(fault==='digest-mismatch'&&role==='crosscheck')return ok([E[0]]);
      return ok(role==='primary'?E:[...E].reverse());
    }
    if(req.method==='eth_getTransactionReceipt'){
      assert.deepEqual(req.params,[TX]);
      const value={transactionHash:TX,blockHash:HASH,blockNumber:TAG,transactionIndex:'0x1',status:'0x1',
        logs:fault==='receipt-mismatch'&&role==='crosscheck'?[{...E[0],data:'0x'+'9'.repeat(64)}]:E};
      if(typeof fault==='function'&&role==='crosscheck')return ok(fault(value));
      return ok(value);
    }
    assert.fail('unexpected method');
  };
  const clock=()=>time,pause=async ms=>{time+=advance(ms,++waits);};
  return {calls,fetcher,clock,pause,waitCount:()=>waits};
}
function privateReceipt(r){
  assert.ok(!JSON.stringify(r).includes(TOKEN));
  assert.ok(!JSON.stringify(r).includes('https://'));
  assert.equal(r.fullProofAccepted,false);
  assert.equal(r.paidBudgetUsd,0);
  assert.equal(r.billingIndependentlyVerified,false);
}
test('capability only: both independent chain/header/log/receipt observations, exactly 10 serial paced requests',async()=>{
  const h=harness();
  const r=await runProbe({env,...h});
  assert.equal(r.status,'capability-passed');assert.equal(r.completed,true);
  assert.equal(r.requests,10);assert.deepEqual(r.providerCounts,{primary:5,crosscheck:5});
  assert.equal(r.estimatedInfuraCredits,500);
  assert.equal(r.freeTierOwnerConfirmed,true);
  assert.equal(h.calls.length,10);
  for(let i=1;i<h.calls.length;i++)assert.ok(h.calls[i].time-h.calls[i-1].time>=1500);
  assert.equal(r.calls[0].monotonicSpacingMs,null);
  assert.ok(r.calls.slice(1).every(x=>x.monotonicSpacingMs>=1500));
  assert.deepEqual(r.observations.primary.historical,r.observations.crosscheck.historical);
  assert.equal(r.observations.primary.logDigest,r.observations.crosscheck.logDigest);
  assert.equal(r.observations.primary.logCount,2);
  assert.equal(r.selectedLog.logIndex,3);
  assert.equal(r.observations.primary.receiptVerified,true);
  assert.equal(r.observations.crosscheck.receiptVerified,true);
  privateReceipt(r);
});
for(const [name,overrides,code] of [
  ['push',{GITHUB_EVENT_NAME:'push'},'MANUAL_PROBE_APPROVAL_REQUIRED'],
  ['main ref',{GITHUB_REF:'refs/heads/main'},'MANUAL_PROBE_APPROVAL_REQUIRED'],
  ['wrong SHA',{BD07_PROBE_APPROVED_SHA:'b'.repeat(40)},'MANUAL_PROBE_APPROVAL_REQUIRED'],
  ['free-plan approval absent',{BD07_PROBE_FREE_TIER_CONFIRMED:'false'},'MANUAL_PROBE_APPROVAL_REQUIRED'],
  ['missing endpoint',{BD07_CROSSCHECK_RPC_URL:''},'PROVIDER_SECRET_MISSING'],
  ['host suffix spoof',{BD07_PRIMARY_RPC_URL:'https://mainnet.infura.io.invalid/v3/'+TOKEN},'PROVIDER_ENDPOINT_INVALID'],
  ['same provider both roles',{BD07_CROSSCHECK_RPC_URL:env.BD07_PRIMARY_RPC_URL},'PROVIDER_ENDPOINT_INVALID'],
  ['HTTP',{BD07_PRIMARY_RPC_URL:'http://mainnet.infura.io/v3/'+TOKEN},'PROVIDER_ENDPOINT_INVALID'],
  ['nonstandard port',{BD07_PRIMARY_RPC_URL:'https://mainnet.infura.io:8443/v3/'+TOKEN},'PROVIDER_ENDPOINT_INVALID'],
  ['userinfo',{BD07_PRIMARY_RPC_URL:'https://'+TOKEN+'@mainnet.infura.io/v3/'+TOKEN},'PROVIDER_ENDPOINT_INVALID'],
  ['fragment',{BD07_CROSSCHECK_RPC_URL:env.BD07_CROSSCHECK_RPC_URL+'#'+TOKEN},'PROVIDER_ENDPOINT_INVALID'],
  ['unauthenticated PublicNode',{BD07_CROSSCHECK_RPC_URL:'https://ethereum-rpc.publicnode.com/'},'PROVIDER_AUTHENTICATED_URL_REQUIRED'],
  ['missing Infura key',{BD07_PRIMARY_RPC_URL:'https://mainnet.infura.io/v3/'},'PROVIDER_ENDPOINT_INVALID']
]){
  test('before network: '+name+' rejected',async()=>{
    const h=harness(),r=await runProbe({env:{...env,...overrides},...h});
    assert.equal(r.status,'blocked');assert.equal(r.requests,0);assert.equal(h.calls.length,0);
    assert.equal(r.failure.code,code);privateReceipt(r);
  });
}
for(const [fault,code,max] of [
  ['network','NETWORK_OR_REDIRECT_FAILURE',1],['html-429','RATE_LIMITED',1],
  ['payment','FREE_QUOTA_OR_PAYMENT_REQUIRED',1],['partial-http','HTTP_PROVIDER_FAILURE',1],['html-200','NON_JSON_OR_BODY_FAILURE',1],
  ['rpc-error','RPC_PROVIDER_ERROR',1],['wrong-id','INVALID_RPC_ENVELOPE',1],
  ['ambiguous-envelope','INVALID_RPC_ENVELOPE',1],['wrong-chain','CHAIN_ID_MISMATCH',2],
  ['old-finality','HISTORICAL_BLOCK_OR_FINALITY_MISMATCH',3],['header-mismatch','INDEPENDENT_HISTORICAL_HEADER_MISMATCH',6],
  ['empty','NONEMPTY_BOUNDED_LOGS_REQUIRED',7],['wrong-scope','INVALID_OR_OUT_OF_SCOPE_LOG',7],
  ['wrong-log-hash','INVALID_OR_OUT_OF_SCOPE_LOG',7],['duplicate','DUPLICATE_LOG_INDEX',7],
  ['digest-mismatch','INDEPENDENT_LOG_DIGEST_MISMATCH',8],['receipt-mismatch','RECEIPT_LOG_MISMATCH',10]
]){
  test('no retry/fallback: '+fault+' blocks capability with bounded requests',async()=>{
    const h=harness(fault),r=await runProbe({env,...h});
    assert.equal(r.status,'blocked');assert.equal(r.completed,false);assert.equal(r.requests,max);
    assert.equal(h.calls.length,max);assert.equal(r.failure.code,code);
    if(fault==='html-429')assert.equal(r.failure.retryAfterPresent,true);
    privateReceipt(r);
  });
}
test('capability workflow is separate manual-only, read-only and invokes no full proof',()=>{
  const yaml=fs.readFileSync(path.resolve(__dirname,'../../.github/workflows/bd-07-capability.yml'),'utf8');
  assert.match(yaml,/^on:\s*\n  workflow_dispatch:/m);
  assert.doesNotMatch(yaml,/^  (push|pull_request|schedule):/m);
  assert.match(yaml,/contents: read/);
  assert.match(yaml,/persist-credentials: false/);
  assert.doesNotMatch(yaml,/run-proof\.js|git push|contents: write/);
  assert.ok(yaml.indexOf('Offline capability fixtures')<yaml.indexOf('secrets.BD07_PRIMARY_RPC_URL'));
  assert.match(yaml,/test "\$APPROVED_SHA" = "\$GITHUB_SHA"/);
  assert.match(yaml,/test "\$FREE_TIER_CONFIRMED" = 'true'/);
});

test('pacing: one millisecond early wake before request 6 waits again without reducing the minimum',async()=>{
  // The old live failure was at the pacing check between calls 5 and 6.
  // The synthetic timer advances to deadline minus 1 ms on its fifth wait.
  const h=harness(undefined,(ms,n)=>n===5?ms-2:ms);
  const r=await runProbe({env,...h});
  assert.equal(r.completed,true);assert.equal(r.requests,10);assert.equal(h.waitCount(),10);
  for(let i=1;i<h.calls.length;i++)assert.ok(h.calls[i].time-h.calls[i-1].time>=1500);
  assert.ok(r.calls.slice(1).every(x=>x.monotonicSpacingMs>=1500));
});
test('pacing: fractional early-wake jitter and delayed timers preserve ten-call minimum spacing',async()=>{
  for(const advance of [(ms,n)=>n%2?ms-1.6:ms+0.4,ms=>ms+17]){
    const h=harness(undefined,advance),r=await runProbe({env,...h});
    assert.equal(r.completed,true);assert.equal(r.requests,10);
    for(let i=1;i<h.calls.length;i++)assert.ok(h.calls[i].time-h.calls[i-1].time>=1500);
  }
});
for(const [name,advance,waits] of [['stalled clock',()=>0,1],['backwards clock',()=>-1,1],['repeated early timer',()=>0.1,8]]){
  test('pacing: '+name+' fails closed without issuing a second RPC',async()=>{
    const h=harness(undefined,advance),r=await runProbe({env,...h});
    assert.equal(r.completed,false);assert.equal(r.failure.code,'PACING_FAILED');
    assert.equal(r.requests,1);assert.equal(h.calls.length,1);assert.equal(h.waitCount(),waits);
    assert.equal(r.failure.requestNumber,2);assert.equal(r.failure.issued,false);assert.equal(r.failure.httpStatus,null);
    privateReceipt(r);
  });
}
test('pacing: invalid monotonic time refuses every network call',async()=>{
  const h=harness(),r=await runProbe({env,...h,clock:()=>NaN});
  assert.equal(r.failure.code,'PACING_FAILED');assert.equal(r.requests,0);assert.equal(h.calls.length,0);
  assert.equal(r.failure.issued,false);
});
test('pacing: real monotonic timer with deliberately short sleep keeps mocked starts at least 1.5s apart',async()=>{
  const starts=[];
  const fetcher=async(_url,opts)=>{
    starts.push(performance.now());
    const {id}=JSON.parse(opts.body);
    if(id===1)return {ok:true,status:200,text:async()=>JSON.stringify({jsonrpc:'2.0',id,result:'0x1'})};
    return {ok:false,status:429,headers:new Headers({'retry-after':'90'})};
  };
  const r=await runProbe({env,fetcher,clock:()=>performance.now(),pause:ms=>new Promise(resolve=>setTimeout(resolve,Math.max(1,ms-2)))});
  assert.equal(r.failure.code,'RATE_LIMITED');assert.equal(r.requests,2);
  assert.ok(starts[1]-starts[0]>=1500, 'real mocked request starts must retain the minimum');
  assert.ok(r.calls[1].monotonicSpacingMs>=1500);
  privateReceipt(r);
});

test('pacing: response-anchored deadline cannot shrink the next start gap after delayed dispatch/response',async()=>{
  let time=0;const starts=[];
  const fetcher=async(_url,opts)=>{
    starts.push(time);
    const {id}=JSON.parse(opts.body);
    time+=300; // includes scheduling/transport delay; next starts only after response + 1500.
    if(id===1)return {ok:true,status:200,text:async()=>JSON.stringify({jsonrpc:'2.0',id,result:'0x1'})};
    return {ok:false,status:429,headers:new Headers({'retry-after':'60'})};
  };
  const r=await runProbe({env,fetcher,clock:()=>time,pause:async ms=>{time+=ms;}});
  assert.equal(r.failure.code,'RATE_LIMITED');assert.equal(r.requests,2);
  assert.ok(starts[1]-starts[0]>=1800);assert.ok(r.calls[1].monotonicSpacingMs>=1500);
});

// Field-level diagnostics cannot turn a mismatch into a pass. Every original
// predicate is tested independently, including malformed and missing fields.
const identityFields=['object','transactionHash','blockHash','blockNumber','transactionIndex','successStatus','logsArray'];
for(const [name,field,mutate] of [
  ['wrong transaction hash','transactionHash',v=>({...v,transactionHash:PARENT})],
  ['malformed transaction hash','transactionHash',v=>({...v,transactionHash:TOKEN})],
  ['wrong block hash','blockHash',v=>({...v,blockHash:PARENT})],
  ['missing block hash','blockHash',v=>({...v,blockHash:undefined})],
  ['wrong block number','blockNumber',v=>({...v,blockNumber:'0x1'})],
  ['noncanonical block quantity','blockNumber',v=>({...v,blockNumber:'0x0'+TAG.slice(2)})],
  ['wrong transaction index','transactionIndex',v=>({...v,transactionIndex:'0x2'})],
  ['noncanonical transaction index','transactionIndex',v=>({...v,transactionIndex:'0x01'})],
  ['failed transaction','successStatus',v=>({...v,status:'0x0'})],
  ['missing status','successStatus',v=>({...v,status:undefined})],
  ['noncanonical success status','successStatus',v=>({...v,status:'0x01'})],
  ['wrong logs shape','logsArray',v=>({...v,logs:TOKEN})]
]){
  test('receipt identity diagnostic: '+name+' identifies only failed predicate',async()=>{
    const h=harness(mutate),r=await runProbe({env,...h});
    assert.equal(r.completed,false);assert.equal(r.requests,10);
    assert.equal(r.failure.code,'RECEIPT_IDENTITY_MISMATCH');
    assert.deepEqual(r.failure.receiptIdentityChecks,Object.fromEntries(identityFields.map(k=>[k,k!==field])));
    assert.equal(r.observations.primary.receiptVerified,true);
    assert.equal(r.observations.crosscheck.receiptVerified,undefined);
    privateReceipt(r);
  });
}
test('receipt identity diagnostic: null receipt identifies invalid object without exposing body',async()=>{
  const h=harness(()=>null),r=await runProbe({env,...h});
  assert.equal(r.completed,false);assert.equal(r.requests,10);
  assert.equal(r.failure.code,'RECEIPT_IDENTITY_MISMATCH');
  assert.deepEqual(r.failure.receiptIdentityChecks,Object.fromEntries(identityFields.map(k=>[k,false])));
  privateReceipt(r);
});
test('receipt identity diagnostic: unchanged valid receipt still passes exactly ten requests',async()=>{
  const h=harness(v=>({...v,untrustedExtra:TOKEN})),r=await runProbe({env,...h});
  assert.equal(r.completed,true);assert.equal(r.requests,10);
  assert.equal(r.failure,undefined);privateReceipt(r);
});

const ALCHEMY_TOKEN=['alchemy','fixture','not','credential'].join('-');
const v2env={...env,BD07_PROBE_VERSION:'v2',
  BD07_ALCHEMY_RPC_URL:'https://eth-mainnet.g.alchemy.com/v2/'+ALCHEMY_TOKEN};
function v2Harness(fault){
  const h=harness(fault),fetcher=h.fetcher;
  h.fetcher=async(url,opts)=>{
    assert.ok(['mainnet.infura.io','eth-mainnet.g.alchemy.com'].includes(new URL(url).hostname),
      'v2 must never call PublicNode or an alternate endpoint');
    return fetcher(url,opts);
  };
  return h;
}
test('v2 alternate capability: fixed same 10 requests with independent Alchemy and separate billing telemetry',async()=>{
  const h=v2Harness(),r=await runProbeV2({env:v2env,...h});
  assert.equal(r.completed,true);assert.equal(r.schema,'weaver-bd07-capability-receipt/v2');
  assert.equal(r.requests,10);assert.deepEqual(r.providerCounts,{primary:5,crosscheck:5});
  assert.equal(r.observations.crosscheck.provider,'Alchemy');
  assert.equal(r.estimatedInfuraCredits,500);
  assert.equal(r.estimatedAlchemyBillingCu,120);
  assert.equal(r.estimatedAlchemyThroughputCu,125);
  assert.equal(r.observations.primary.logDigest,r.observations.crosscheck.logDigest);
  assert.equal(r.observations.crosscheck.receiptVerified,true);
  assert.ok(r.calls.slice(1).every(x=>x.monotonicSpacingMs>=1500));
  assert.ok(!JSON.stringify(r).includes(ALCHEMY_TOKEN));
  privateReceipt(r);
});
for(const [name,overrides,code] of [
  ['missing explicit version',{BD07_PROBE_VERSION:undefined},'MANUAL_PROBE_APPROVAL_REQUIRED'],
  ['wrong version',{BD07_PROBE_VERSION:'v1'},'MANUAL_PROBE_APPROVAL_REQUIRED'],
  ['wrong SHA',{BD07_PROBE_APPROVED_SHA:'b'.repeat(40)},'MANUAL_PROBE_APPROVAL_REQUIRED'],
  ['main ref',{GITHUB_REF:'refs/heads/main'},'MANUAL_PROBE_APPROVAL_REQUIRED'],
  ['unconfirmed free tier',{BD07_PROBE_FREE_TIER_CONFIRMED:'false'},'MANUAL_PROBE_APPROVAL_REQUIRED'],
  ['push',{GITHUB_EVENT_NAME:'push'},'MANUAL_PROBE_APPROVAL_REQUIRED'],
  ['missing new secret',{BD07_ALCHEMY_RPC_URL:''},'PROVIDER_SECRET_MISSING'],
  ['PublicNode substitution',{BD07_ALCHEMY_RPC_URL:env.BD07_CROSSCHECK_RPC_URL},'PROVIDER_ENDPOINT_INVALID'],
  ['Infura substitution',{BD07_ALCHEMY_RPC_URL:env.BD07_PRIMARY_RPC_URL},'PROVIDER_ENDPOINT_INVALID'],
  ['host suffix',{BD07_ALCHEMY_RPC_URL:'https://eth-mainnet.g.alchemy.com.invalid/v2/'+ALCHEMY_TOKEN},'PROVIDER_ENDPOINT_INVALID'],
  ['wrong chain endpoint',{BD07_ALCHEMY_RPC_URL:'https://eth-sepolia.g.alchemy.com/v2/'+ALCHEMY_TOKEN},'PROVIDER_ENDPOINT_INVALID'],
  ['plain HTTP',{BD07_ALCHEMY_RPC_URL:'http://eth-mainnet.g.alchemy.com/v2/'+ALCHEMY_TOKEN},'PROVIDER_ENDPOINT_INVALID'],
  ['demo key',{BD07_ALCHEMY_RPC_URL:'https://eth-mainnet.g.alchemy.com/v2/demo'},'PROVIDER_ENDPOINT_INVALID'],
  ['docs-demo key',{BD07_ALCHEMY_RPC_URL:'https://eth-mainnet.g.alchemy.com/v2/docs-demo'},'PROVIDER_ENDPOINT_INVALID'],
  ['query token',{BD07_ALCHEMY_RPC_URL:v2env.BD07_ALCHEMY_RPC_URL+'?key='+ALCHEMY_TOKEN},'PROVIDER_ENDPOINT_INVALID'],
  ['fragment',{BD07_ALCHEMY_RPC_URL:v2env.BD07_ALCHEMY_RPC_URL+'#'+ALCHEMY_TOKEN},'PROVIDER_ENDPOINT_INVALID'],
  ['wrong port',{BD07_ALCHEMY_RPC_URL:'https://eth-mainnet.g.alchemy.com:8443/v2/'+ALCHEMY_TOKEN},'PROVIDER_ENDPOINT_INVALID'],
  ['userinfo',{BD07_ALCHEMY_RPC_URL:'https://'+ALCHEMY_TOKEN+'@eth-mainnet.g.alchemy.com/v2/'+ALCHEMY_TOKEN},'PROVIDER_ENDPOINT_INVALID'],
  ['wrong path',{BD07_ALCHEMY_RPC_URL:'https://eth-mainnet.g.alchemy.com/v3/'+ALCHEMY_TOKEN},'PROVIDER_ENDPOINT_INVALID'],
]){
  test('v2 before network: '+name+' refused with no fallback',async()=>{
    const h=v2Harness(),r=await runProbeV2({env:{...v2env,...overrides},...h});
    assert.equal(r.completed,false);assert.equal(r.requests,0);assert.equal(h.calls.length,0);
    assert.equal(r.failure.code,code);assert.ok(!JSON.stringify(r).includes(ALCHEMY_TOKEN));
    privateReceipt(r);
  });
}
test('v1 cannot silently select v2 through environment',async()=>{
  const h=harness(),r=await runProbe({env:v2env,...h});
  assert.equal(r.failure.code,'MANUAL_PROBE_APPROVAL_REQUIRED');assert.equal(h.calls.length,0);privateReceipt(r);
});
for(const [name,fault,code,max] of [
  ['wrong chain','wrong-chain','CHAIN_ID_MISMATCH',2],
  ['different historical header','header-mismatch','INDEPENDENT_HISTORICAL_HEADER_MISMATCH',6],
  ['different log digest','digest-mismatch','INDEPENDENT_LOG_DIGEST_MISMATCH',8],
  ['non-object receipt',()=>null,'RECEIPT_IDENTITY_MISMATCH',10],
  ['wrong identity',v=>({...v,transactionHash:PARENT}),'RECEIPT_IDENTITY_MISMATCH',10],
  ['wrong receipt log','receipt-mismatch','RECEIPT_LOG_MISMATCH',10]
]){
  test('v2 preserves original identity requirements: '+name,async()=>{
    const h=v2Harness(fault),r=await runProbeV2({env:v2env,...h});
    assert.equal(r.completed,false);assert.equal(r.requests,max);assert.equal(r.failure.code,code);
    assert.equal(h.calls.length,max);privateReceipt(r);
  });
}
test('v2 crosscheck HTTP 429 fails without retry, records issued-call estimates and never calls PublicNode',async()=>{
  const h=v2Harness(),fetcher=h.fetcher;
  const r=await runProbeV2({env:v2env,...h,fetcher:async(url,opts)=>{
    if(new URL(url).hostname==='eth-mainnet.g.alchemy.com'){
      return {ok:false,status:429,headers:new Headers({'retry-after':'90'})};
    }
    return fetcher(url,opts);
  }});
  assert.equal(r.failure.code,'RATE_LIMITED');assert.equal(r.requests,2);
  assert.deepEqual(r.providerCounts,{primary:1,crosscheck:1});
  assert.equal(r.estimatedInfuraCredits,5);assert.equal(r.estimatedAlchemyBillingCu,0);
  assert.equal(r.estimatedAlchemyThroughputCu,5);privateReceipt(r);
});
test('v2 workflow is manually authorized and uses only new Alchemy secret and isolated evidence path',()=>{
  const yaml=fs.readFileSync(path.resolve(__dirname,'../../.github/workflows/bd-07-capability-v2.yml'),'utf8');
  assert.match(yaml,/^on:\s*\n  workflow_dispatch:/m);
  assert.doesNotMatch(yaml,/^  (push|pull_request|schedule):/m);
  assert.match(yaml,/contents: read/);assert.match(yaml,/persist-credentials: false/);
  assert.doesNotMatch(yaml,/run-proof\.js|git push|contents: write|BD07_CROSSCHECK_RPC_URL/);
  assert.match(yaml,/group: bd07-provider-capability-v1/);
  assert.match(yaml,/BD07_PROBE_VERSION: v2/);assert.match(yaml,/provider-capability-probe-v2\.js/);
  assert.match(yaml,/provider-capability-v2\.json/);
  assert.ok(yaml.indexOf('Offline capability fixtures')<yaml.indexOf('secrets.BD07_ALCHEMY_RPC_URL'));
  assert.match(yaml,/test "\$APPROVED_SHA" = "\$GITHUB_SHA"/);
  assert.match(yaml,/test "\$FREE_TIER_CONFIRMED" = 'true'/);
});
