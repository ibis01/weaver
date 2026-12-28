'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const D=require('../../scripts/bd-07-proof/buyer-holdout-e7-v1'),G=require('../../scripts/bd-07-proof/buyer-holdout-e7-guarded-v1');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),q=x=>'0x'+BigInt(x).toString(16),word=x=>BigInt.asUintN(256,BigInt(x)).toString(16).padStart(64,'0');
const proof=()=>({schema:'weaver-bd07-e7-offline-prerequisites/v1',planSha256:D.PLAN_SHA,archivedFramesVerified:1756,eligibleUniverse:259,holdoutRows:10,rootReceiptAnchorsVerified:10,traceRows:104533,traceRootsVerified:10,traceSourceSha256:D.P.sourceBulkTraceSha256,actualLiveCalls:0,liveEvidenceAccepted:false,economicBuyerAccepted:false,populationAcceptance:false});
function harness(){
 const commit='a'.repeat(40),env={GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REPOSITORY:'ibis01/weaver',GITHUB_REF:G.BRANCH,GITHUB_WORKFLOW_REF:'ibis01/weaver/.github/workflows/'+G.WORKFLOW+'@'+G.BRANCH,GITHUB_WORKFLOW_SHA:commit,GITHUB_SHA:commit,GITHUB_RUN_ATTEMPT:'1',BD07_E7_APPROVED_SHA:commit,BD07_E7_FREE_TIER_CONFIRMED:'true',BD07_E7_VERSION:'v1',BD07_E7_PLAN_SHA:D.PLAN_SHA,BD07_E7_SINGLE_DISPATCH_GUARD_CONFIRMED:'true',BD07_E7_PRIVATE_RETENTION_CONFIRMED:'true',BD07_PRIMARY_RPC_URL:'https://mainnet.infura.io/v3/fixture-only-not-secret',BD07_ALCHEMY_RPC_URL:'https://eth-mainnet.g.alchemy.com/v2/fixture-only-not-secret'};
 const rows=D.P.rows.map((r,i)=>{const input='0x12345678'+word(i);return {...r,testInput:input,traceInputSha256:sha(Buffer.from(input.slice(2),'hex')),traceSelector:'0x12345678'}});
 const records=D.requests(rows),journal=[],raw=[],calls=[];let now=1000;
 function response(x){
  const a=rows[x.rank-1];let result;
  if(x.kind==='envelope')result={hash:a.transactionHash,blockHash:a.blockHash,blockNumber:q(a.blockNumber),transactionIndex:q(a.transactionIndex),from:a.traceRootFrom,to:a.traceRootTo,type:'0x2',nonce:'0x0',value:q(a.grossReportedWei),input:a.testInput,chainId:'0x1'};
  else if(x.kind==='slot0')result='0x'+[a.priorSwapDiagnostic.sqrtPriceX96,-100,0,1,1,0,1].map(word).join('');
  else if(x.kind==='originCode')result='0x';else result='0x'+word(18);
  return {jsonrpc:'2.0',id:x.request.id,result};
 }
 const opts={env,proof:proof(),rows,clock:()=>now,pause:ms=>{now+=ms;return Promise.resolve()},onJournal:r=>{journal.push(r)},onCapture:(f,b)=>{assert.equal(sha(b),f.bodySha256);raw.push({f,b})},fetcher:async(url,arg)=>{const i=calls.length,x=records[i];assert.equal(url,x.role==='primary'?env.BD07_PRIMARY_RPC_URL:env.BD07_ALCHEMY_RPC_URL);assert.deepEqual(JSON.parse(arg.body),x.request);assert.equal(arg.redirect,'error');assert.equal(arg.method,'POST');assert.ok(arg.signal instanceof AbortSignal);calls.push(x);now+=10;return new Response(JSON.stringify(response(x)),{status:200})}};
 return {opts,records,calls,journal,raw,response,advance:ms=>{now+=ms}};
}
test('guarded mock 100 calls, fixed paired budgets, raw hashes and redacted public output',async()=>{
 const h=harness(),r=await G.mockGuarded(h.opts);assert.equal(r.status,'mock-complete');assert.equal(r.actualLiveCalls,0);assert.equal(r.logicalAttemptsReserved,100);assert.equal(r.issuedHttpEnvelopes,100);assert.equal(h.calls.length,100);assert.equal(r.pairs.length,50);assert.equal(r.diagnostics.length,10);assert.equal(r.ledger.estimatedInfuraCredits,4000);assert.equal(r.ledger.estimatedAlchemyBillingCu,1180);assert.equal(r.ledger.estimatedAlchemyThroughputCu,1180);assert.equal(h.raw.length,100);assert.equal(h.journal.length,200);assert.equal(r.frames.at(-1).frameDigest,r.frameChainDigest);assert.equal(r.ledger.responseBytes,h.raw.reduce((n,x)=>n+x.b.length,0));assert.equal(r.economicBuyerAccepted,false);assert.equal(r.acceptedNewBuyerCount,0);assert.equal(r.liveEvidenceAccepted,false);assert.ok(!JSON.stringify(r).includes('fixture-only-not-secret'));
});
test('manual + exact SHA/branch/plan/attempt/free-only gates refuse before fetch',async()=>{
 for(const [k,v] of [['GITHUB_EVENT_NAME','push'],['GITHUB_REF','refs/heads/main'],['GITHUB_RUN_ATTEMPT','2'],['GITHUB_WORKFLOW_SHA','b'.repeat(40)],['BD07_E7_APPROVED_SHA','b'.repeat(40)],['BD07_E7_FREE_TIER_CONFIRMED','false'],['BD07_E7_PLAN_SHA','a'.repeat(64)],['GITHUB_WORKFLOW_REF','wrong'],['BD07_E7_SINGLE_DISPATCH_GUARD_CONFIRMED','false'],['BD07_E7_PRIVATE_RETENTION_CONFIRMED','false']]){const h=harness();h.opts.env[k]=v;await assert.rejects(()=>G.mockGuarded(h.opts),/E7_MANUAL_APPROVAL_REQUIRED/);assert.equal(h.calls.length,0)}
});
test('source proof mismatch and invalid endpoint refuse before calls',async()=>{
 let h=harness();h.opts.proof.traceRootsVerified=9;await assert.rejects(()=>G.mockGuarded(h.opts),/E7_ARCHIVE_PREREQUISITE_REFUSED/);assert.equal(h.calls.length,0);
 for(const v of ['http://mainnet.infura.io/v3/fixture','https://evil.example/v3/fixture','https://mainnet.infura.io/v3/fixture?secret=example','https://mainnet.infura.io/v3/demo']){h=harness();h.opts.env.BD07_PRIMARY_RPC_URL=v;const r=await G.mockGuarded(h.opts);assert.equal(r.failure,'E7_ENDPOINT_INVALID');assert.equal(r.issuedHttpEnvelopes,0)}
});
test('strict JSON accepts formatting but rejects duplicate/escaped-equivalent key and invalid UTF8',()=>{
 assert.deepEqual(G.strictJson(Buffer.from(' { "a" : [1, true, null] } ')),{a:[1,true,null]});
 for(const s of ['{"a":1,"a":2}','{"a":1,"\\u0061":2}','{"a":1,}','{} {}','[1,]','{"a": "\\q"}'])assert.throws(()=>G.strictJson(Buffer.from(s)));
 assert.throws(()=>G.strictJson(Buffer.from([0xc0,0xaf])),/E7_INVALID_UTF8/);
 assert.throws(()=>G.strictJson(Buffer.from('['.repeat(66)+'0'+']'.repeat(66))),/E7_JSON_DEPTH/);
});
test('HTTP 429/402/403/500 refuse once; arbitrary response text never exposed',async()=>{
 for(const [status,code] of [[429,'E7_RATE_LIMITED'],[402,'E7_PAYMENT_REQUIRED'],[403,'E7_AUTH_REFUSED'],[500,'E7_HTTP_FAILURE']]){
  const h=harness(),marker='untrusted-fixture-body-secret-marker';h.opts.fetcher=async()=>new Response(marker,{status,headers:{'retry-after':'123'}});
  const r=await G.mockGuarded(h.opts);assert.equal(r.failure,code);assert.equal(r.issuedHttpEnvelopes,1);assert.equal(r.frames[0].bodySha256,sha(marker));assert.equal(r.attempts[0].retryAfterPresent,true);assert.ok(!JSON.stringify(r).includes(marker));assert.equal(h.raw.length,1)
 }
});
test('redirect/network errors redacted and never retried',async()=>{const h=harness();h.opts.fetcher=async()=>{throw Error('https://credential.example/fixture-only-not-secret')};const r=await G.mockGuarded(h.opts);assert.equal(r.failure,'E7_NETWORK_OR_REDIRECT');assert.equal(r.issuedHttpEnvelopes,1);assert.ok(!JSON.stringify(r).includes('credential.example'))});
test('stream oversize and malformed body stop, no partial accepted response frame',async()=>{
 let h=harness();h.opts.fetcher=async()=>new Response('x'.repeat(524289));let r=await G.mockGuarded(h.opts);assert.equal(r.failure,'E7_RESPONSE_BUDGET');assert.equal(r.issuedHttpEnvelopes,1);assert.equal(r.frames.length,0);assert.equal(r.attempts[0].bodyComplete,false);assert.equal(r.responseBytesObserved,524289);
 h=harness();h.opts.fetcher=async()=>new Response('{"id":1,"jsonrpc":"2.0","id":1,"result":null}');r=await G.mockGuarded(h.opts);assert.equal(r.failure,'E7_DUPLICATE_JSON_KEY');assert.equal(r.frames.length,1);
});
test('RPC envelope and provider error refuse',async()=>{let h=harness();h.opts.fetcher=async()=>new Response(JSON.stringify({jsonrpc:'2.0',id:2,result:null}));let r=await G.mockGuarded(h.opts);assert.equal(r.failure,'E7_RPC_ENVELOPE');h=harness();h.opts.fetcher=async()=>new Response(JSON.stringify({jsonrpc:'2.0',id:1,error:{code:-32601,message:'arbitrary private provider error'}}));r=await G.mockGuarded(h.opts);assert.equal(r.failure,'E7_RPC_REFUSAL');assert.ok(!JSON.stringify(r).includes('arbitrary private'))});
test('differing normalized envelopes or state refuse without fallback',async()=>{for(const idx of [1,3,5,7,9]){const h=harness(),f=h.opts.fetcher;let i=0;h.opts.fetcher=async(url,arg)=>{const n=i++,r=await f(url,arg);if(n!==idx)return r;const b=await r.json();if(idx===1)b.result.nonce='0x1';else if(idx===3)b.result='0x'+[100000,-100,0,1,1,0,1].map(word).join('');else if(idx===9)b.result='0xab';else b.result='0x'+word(19);return new Response(JSON.stringify(b))};const r=await G.mockGuarded(h.opts);assert.equal(r.failure,'E7_INDEPENDENT_MISMATCH');assert.equal(r.issuedHttpEnvelopes,idx+1)}});
test('timer early wake heals without reducing minimum spacing; stalled/backward and wall fail closed',async()=>{
 let h=harness(),original=h.opts.pause;h.opts.pause=ms=>original(Math.max(1,ms-1));let r=await G.mockGuarded(h.opts);assert.equal(r.status,'mock-complete');assert.ok(r.attempts.slice(1).every((a,i)=>a.issuedAtMs-r.attempts[i].completedAtMs>=(a.role==='primary'?1500:2000)));
 h=harness();h.opts.pause=()=>Promise.resolve();r=await G.mockGuarded(h.opts);assert.equal(r.failure,'E7_PACING_FAILED');assert.equal(r.issuedHttpEnvelopes,1);
 h=harness();h.opts.pause=()=>{h.advance(-1);return Promise.resolve()};r=await G.mockGuarded(h.opts);assert.equal(r.failure,'E7_CLOCK_INVALID');
 h=harness();h.opts.pause=()=>{h.advance(3300001);return Promise.resolve()};r=await G.mockGuarded(h.opts);assert.equal(r.failure,'E7_WALL_REFUSAL');
});
test('timeout and journal/capture failures stop exact request count',async()=>{
 let h=harness();h.opts.fetcher=async()=>{h.advance(30001);return new Response('{}')};let r=await G.mockGuarded(h.opts);assert.equal(r.failure,'E7_TIMEOUT');assert.equal(r.issuedHttpEnvelopes,1);
 h=harness();h.opts.onJournal=()=>{throw Error('private failure')};r=await G.mockGuarded(h.opts);assert.equal(r.failure,'E7_JOURNAL_FAILED');assert.equal(r.issuedHttpEnvelopes,0);
 h=harness();h.opts.onCapture=()=>{throw Error('private path')};r=await G.mockGuarded(h.opts);assert.equal(r.failure,'E7_CAPTURE_FAILED');assert.equal(r.issuedHttpEnvelopes,1);assert.equal(r.frames.length,0);assert.equal(r.attempts[0].rawCaptureCommitted,false);assert.ok(!JSON.stringify(r).includes('private path'));
});
test('actual entry refuses current non-workflow environment before source or endpoint access',async()=>{await assert.rejects(()=>G.actual(),/E7_MANUAL_APPROVAL_REQUIRED/)});

test('offline private frame seal verifies bytes and rejects tamper, extra file and truncated frame',async()=>{
 const h=harness(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'e7-private-fixture-'));
 try{
  h.opts.onCapture=(f,b)=>{fs.writeFileSync(path.join(dir,String(f.id).padStart(3,'0')+'.bin'),b,{mode:0o600,flag:'wx'})};
  const r=await G.mockGuarded(h.opts),seal=G.verifyPrivateCapture(dir,r);
  assert.equal(seal.framesVerified,100);assert.equal(seal.rawBytesVerified,r.ledger.responseBytes);
  const first=path.join(dir,'001.bin'),original=fs.readFileSync(first);
  fs.writeFileSync(first,Buffer.alloc(original.length));assert.throws(()=>G.verifyPrivateCapture(dir,r),/E7_PRIVATE_CAPTURE_REFUSED/);
  fs.writeFileSync(first,original);fs.writeFileSync(path.join(dir,'extra.bin'),'x');assert.throws(()=>G.verifyPrivateCapture(dir,r),/E7_PRIVATE_CAPTURE_REFUSED/);
  fs.unlinkSync(path.join(dir,'extra.bin'));fs.truncateSync(first,1);assert.throws(()=>G.verifyPrivateCapture(dir,r),/E7_PRIVATE_CAPTURE_REFUSED/);
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
