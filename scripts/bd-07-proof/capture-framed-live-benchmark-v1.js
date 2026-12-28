'use strict';
// Storage + semantic stress fixture, no provider access. Generate unrelated
// large valid-metadata logs lazily per block, never all receipt bytes at once.
const fs=require('node:fs'),path=require('node:path'),E=require('./capture-replay-v1'),R=require('./capture-framed-live-v1');
const {mode,dir}=(()=>{const [mode,dir]=process.argv.slice(2);return {mode,dir};})();
const P=E.PLAN,T=E.TOPIC,W=n=>BigInt(n).toString(16).padStart(64,'0'),H=n=>'0x'+W(n),A=n=>'0x'+BigInt(n).toString(16).padStart(40,'0'),tag=n=>'0x'+n.toString(16);
const F2=P.factories.v2,F3=P.factories.v3,P1=A(100),P2=A(101),T0=A(200),T1=A(201),b0=P.fromBlock+1,b1=P.fromBlock+249;
const N=mode?.endsWith('-near-cap')?240:40;
const blocks=Array.from({length:N},(_,i)=>P.fromBlock+251+i),tx=(n,i)=>H(BigInt(n)*100n+BigInt(i));
const log=(address,n,i,txi,topics,data)=>({address,blockNumber:tag(n),blockHash:H(n),transactionHash:tx(n,txi),transactionIndex:tag(txi),logIndex:tag(i),topics,data:'0x'+data,removed:false});
const factory=[log(F2,b0,0,0,[T.v2Created,H(BigInt(T0)),H(BigInt(T1))],W(BigInt(P1))+W(1)),log(F3,b1,0,0,[T.v3Created,H(BigInt(T0)),H(BigInt(T1)),H(3000)],W(60)+W(BigInt(P2)))];
const swaps=blocks.flatMap(n=>[
 log(P1,n,0,0,[T.v2Swap,H(300),H(301)],W(1)+W(0)+W(0)+W(2)),
 log(P2,n,1,1,[T.v3Swap,H(300),H(301)],W(7)+W((1n<<256n)-5n)+W(42)+W(33)+W(2))
]);
function header(n){return {number:tag(n),hash:H(n),parentHash:H(n-1),timestamp:tag(1700000000+n),receiptsRoot:H(n+77),transactions:Array.from({length:blocks.includes(n)?2:(n===b0||n===b1?1:0)},(_,i)=>tx(n,i))};}
function receipts(n){
 const h=header(n),rows=swaps.filter(x=>x.blockNumber===tag(n));
 if(blocks.includes(n))rows.push(log(A(999),n,2,1,[],'ab'.repeat(2*1024*1024))); // 4MiB unrelated data preserved, never promoted
 return h.transactions.map((t,i)=>({transactionHash:t,transactionIndex:tag(i),blockNumber:tag(n),blockHash:H(n),status:'0x1',logs:rows.filter(l=>l.transactionIndex===tag(i))}));
}
function backend(q){
 let result;
 if(q.method==='eth_chainId')result='0x1';
 else if(q.method==='eth_getBlockByNumber')result=header(q.params[0]==='finalized'?P.toBlock+100:Number(BigInt(q.params[0])));
 else if(q.method==='eth_getLogs'){
  const f=q.params[0],addresses=Array.isArray(f.address)?f.address:[f.address];
  result=[...factory,...swaps].filter(l=>addresses.includes(l.address)&&l.topics[0]===f.topics[0]&&BigInt(l.blockNumber)>=BigInt(f.fromBlock)&&BigInt(l.blockNumber)<=BigInt(f.toBlock));
 }else if(q.method==='eth_getBlockReceipts')result=receipts(Number(BigInt(q.params[0])));
 else if(q.method==='eth_getTransactionReceipt')result=receipts(blocks[0]).find(x=>x.transactionHash===q.params[0]);
 else throw Error('synthetic method unsupported');
 return {httpStatus:200,body:{jsonrpc:'2.0',id:q.id,result}};
}
function expected(s){
 const pools=factory.map((x,i)=>E.poolFrom(E.normalizedLog(x),['v2','v3'][i])),by=new Map(pools.map(x=>[x.poolAddress,x]));
 const rows=swaps.map(x=>E.swapFrom(E.normalizedLog(x),by.get(x.address)));
 const coverage=[...['v2','v3'].map(v=>({scopeType:'factory',scopeId:P.factories[v],topic:T[v+'Created'],from:P.fromBlock,to:P.toBlock,status:'COMPLETE'})),
  ...E.coverageFor(pools,E.planShards(pools))].sort((a,b)=>a.scopeType.localeCompare(b.scopeType)||a.scopeId.localeCompare(b.scopeId));
 if(s.canonicalEventDigest!==E.digest(rows)||s.canonicalPoolDigest!==E.digest(pools)||s.canonicalCoverageDigest!==E.digest(coverage)||
  s.counts.v2!==N||s.counts.v3!==N||s.counts.matchedSwaps!==2*N||s.counts.bulkBlocks!==N||s.counts.selectedVerified!==2)throw Error('semantic benchmark mismatch');
}
async function main(){
 if(!dir||!['write','read','write-near-cap','read-near-cap'].includes(mode))throw Error('usage write|read benchmark-dir');
 const start=Date.now();let s,manifest,indexPeak,receipt;
 if(mode.startsWith('write')){
  fs.mkdirSync(dir,{recursive:false});let time=0;
  const env={GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:R.BRANCH,GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:'a'.repeat(40),BD07_FRAME_CAPTURE_APPROVED_SHA:'a'.repeat(40),
   BD07_FRAME_CAPTURE_FREE_TIER_CONFIRMED:'true',BD07_FRAME_CAPTURE_VERSION:'v1',BD07_PRIMARY_RPC_URL:'https://mainnet.infura.io/v3/fixture-only',BD07_ALCHEMY_RPC_URL:'https://eth-mainnet.g.alchemy.com/v2/fixture-only'};
  receipt=await R.mockCapture({env,root:path.join(dir,'store'),indexFile:path.join(dir,'acquire.sqlite'),clock:()=>time,pause:async ms=>{time+=ms;},
   fetcher:async(url,init)=>{time++;if(global.gc)global.gc();const q=JSON.parse(init.body),r=backend(q);return new Response(JSON.stringify(r.body),{status:r.httpStatus});}});
  if(!receipt.captureComplete)throw Error(receipt.failure||'capture incomplete');
  s=receipt.semantic;manifest=R.openCapture(path.join(dir,'store')).reader.manifest;indexPeak=receipt.peakIndexScratchBytes;expected(s);
 }else{
  const opened=R.openCapture(path.join(dir,'store'));manifest=opened.reader.manifest;receipt=opened.p;
  s=await R.replayCapture(path.join(dir,'store'),path.join(dir,'replay.sqlite'));expected(s);
 }
 console.log(JSON.stringify({mode,syntheticGuardedTransportFixture:true,counts:s.counts,ledger:receipt.estimatedIssuedLedger,canonicalEventDigest:s.canonicalEventDigest,
  canonicalPoolDigest:s.canonicalPoolDigest,canonicalCoverageDigest:s.canonicalCoverageDigest,frameBytes:manifest.counts,journalBytes:receipt.journal.journalBytes,
  peakRssKiB:process.resourceUsage().maxRSS,peakIndexScratchBytes:indexPeak,
  elapsedMs:Date.now()-start,explicitGc:typeof global.gc==='function',mockHttpCalls:receipt.issuedHttpEnvelopes,liveCalls:0,liveCaptureAccepted:false}));
}
main().catch(e=>{console.error(e.code||e.message);process.exitCode=1;});
