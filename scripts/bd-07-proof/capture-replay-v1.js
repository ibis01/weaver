'use strict';
// Offline E0 only: no fetch, endpoint, credentials, or live workflow.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const BASE=path.resolve(__dirname,'../../docs/bd-07-proof');
const PLAN_SHA='5bad111a2e5b0f77a0cb77ed95d42af13845fd687d0f8a1523d0d23ee7c64720';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const planBytes=fs.readFileSync(path.join(BASE,'capture-replay-plan-v1.json'));
function demand(ok,code){if(!ok)throw Object.assign(new Error(code),{code});}
demand(sha(planBytes)===PLAN_SHA,'CAPTURE_PLAN_MISMATCH');
const PLAN=JSON.parse(planBytes);
for(const [name,hash] of [
 ['proof-config.json',PLAN.originalProofConfigSha256],
 ['staged-proof-leading-prefix-v1.json',PLAN.stageConfigSha256],
 ['full-proof-evidence/run-52144713072/diagnostics.zip',PLAN.blockedFullArtifactSha256],
 ['stage-proof-evidence/run-52148439486/diagnostics.zip',PLAN.blockedStageArtifactSha256]
])demand(sha(fs.readFileSync(path.join(BASE,name)))===hash,'CAPTURE_LINEAGE_MISMATCH');
const TOPIC=Object.freeze({
 v2Created:'0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9',
 v3Created:'0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118',
 v2Swap:'0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822',
 v3Swap:'0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67'
});
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const int=v=>Number.isSafeInteger(v)&&v>=0;
const address=v=>typeof v==='string'&&/^0x[0-9a-f]{40}$/i.test(v);
const hash=v=>typeof v==='string'&&/^0x[0-9a-f]{64}$/i.test(v);
const qty=v=>typeof v==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(v)&&BigInt(v)<=BigInt(Number.MAX_SAFE_INTEGER);
const num=v=>{demand(qty(v),'INVALID_QUANTITY');return Number(BigInt(v));};
const tag=n=>'0x'+n.toString(16);
const eq=(a,b)=>canonical(a)===canonical(b);
function canonical(v){
 if(v===null||typeof v==='boolean'||typeof v==='string'||Number.isSafeInteger(v))return JSON.stringify(v);
 if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
 demand(obj(v),'NON_CANONICAL_JSON');
 return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
}
const digest=v=>sha(Buffer.from(canonical(v),'utf8'));
const key=(role,method,params)=>canonical([role,method,params]);
const sortLogs=(a,b)=>a.blockNumber-b.blockNumber||a.transactionIndex-b.transactionIndex||a.logIndex-b.logIndex||a.transactionHash.localeCompare(b.transactionHash);
const eventId=x=>[PLAN.chainId,x.transactionHash,x.logIndex].join(':');
const method=(role,m)=>{const table=PLAN[role]?.methods;demand(table&&Object.hasOwn(table,m),'RPC_METHOD_NOT_ALLOWED');return table[m];};
function budget(){
 return {logicalRequests:0,httpEnvelopes:0,primaryCredits:0,independentBillingCu:0,independentThroughputCu:0};
}
// Pure pre-issue accounting. The initial capture format forbids HTTP
// batching; this helper still counts every inner request, separately
// flags undocumented Infura batch overhead, and cannot disguise the cap.
function debit(state,role,methods,{httpBatch=false}={}){
 demand(Array.isArray(methods)&&methods.length>0&&methods.every(m=>typeof m==='string'),'INVALID_REQUEST_PLAN');
 demand(httpBatch||methods.length===1,'HTTP_BATCH_NOT_DECLARED');
 const next={...state,logicalRequests:state.logicalRequests+methods.length,httpEnvelopes:state.httpEnvelopes+1};
 demand(Object.keys(budget()).every(k=>int(state[k]))&&next.logicalRequests<=PLAN.requestCeiling,'BUDGET_EXHAUSTED');
 for(const m of methods){
  const w=method(role,m);
  if(role==='primary')next.primaryCredits+=w;
  else {next.independentBillingCu+=w[0];next.independentThroughputCu+=w[1];}
 }
 demand(next.primaryCredits<=PLAN.primary.estimatedCreditCeiling&&next.independentBillingCu<=PLAN.independent.estimatedBillingCuCeiling&&
  next.independentThroughputCu<=PLAN.independent.estimatedThroughputCuCeiling,'ESTIMATED_COST_CAP_EXCEEDED');
 return {...next,...(httpBatch&&role==='primary'?{batchEnvelopeCreditUnknown:true}:{})};
}
function reserveKnown(state,remaining){
 let projected={...state};
 for(const r of remaining)projected=debit(projected,r.role,[r.method]);
 return projected;
}
function normalizedLog(v){
 demand(obj(v)&&address(v.address)&&hash(v.blockHash)&&hash(v.transactionHash)&&qty(v.blockNumber)&&qty(v.transactionIndex)&&qty(v.logIndex)&&
  v.removed===false&&Array.isArray(v.topics)&&v.topics.length<=4&&v.topics.every(hash)&&
  typeof v.data==='string'&&/^0x(?:[0-9a-f]{2})*$/i.test(v.data),'INVALID_LOG');
 return {address:v.address.toLowerCase(),blockHash:v.blockHash.toLowerCase(),transactionHash:v.transactionHash.toLowerCase(),
  blockNumber:num(v.blockNumber),transactionIndex:num(v.transactionIndex),logIndex:num(v.logIndex),topics:v.topics.map(x=>x.toLowerCase()),data:v.data.toLowerCase()};
}
function word(data,i){const s=data.slice(2+i*64,2+(i+1)*64);demand(/^[0-9a-f]{64}$/.test(s),'INVALID_ABI');return s;}
function paddedAddress(w){demand(/^0{24}[0-9a-f]{40}$/.test(w),'INVALID_ABI_ADDRESS');return '0x'+w.slice(24);}
function signed(w){const n=BigInt('0x'+w);return (n>=1n<<255n?n-(1n<<256n):n).toString();}
function poolFrom(log,version){
 const f=PLAN.factories[version];
 demand(log.address===f&&log.topics[0]===TOPIC[version+'Created']&&log.topics.length===(version==='v2'?3:4)&&log.data.length===130,'INVALID_FACTORY_LOG');
 const poolAddress=paddedAddress(word(log.data,version==='v2'?0:1));
 demand(poolAddress!=='0x'+'0'.repeat(40),'INVALID_POOL');
 const fee=version==='v3'?BigInt(log.topics[3]):null;
 demand(fee===null||fee<=0xffffffn,'INVALID_FEE');
 return {chainId:PLAN.chainId,factoryAddress:f,creationBlock:log.blockNumber,creationBlockHash:log.blockHash,transactionHash:log.transactionHash,logIndex:log.logIndex,
  poolAddress,token0:paddedAddress(log.topics[1].slice(2)),token1:paddedAddress(log.topics[2].slice(2)),feeTierOrNull:fee===null?null:Number(fee),protocolVersion:version};
}
function swapFrom(log,pool){
 demand(log.address===pool.poolAddress&&log.topics[0]===TOPIC[pool.protocolVersion+'Swap']&&log.topics.length===3&&log.blockNumber>=pool.creationBlock&&
  log.data.length===2+64*(pool.protocolVersion==='v2'?4:5),'INVALID_SWAP_ABI');
 const row={chainId:PLAN.chainId,blockNumber:log.blockNumber,blockHash:log.blockHash,transactionHash:log.transactionHash,transactionIndex:log.transactionIndex,
  logIndex:log.logIndex,poolAddress:pool.poolAddress,token0:pool.token0,token1:pool.token1,sender:paddedAddress(log.topics[1].slice(2)),
  recipient:paddedAddress(log.topics[2].slice(2)),sourceFactory:pool.factoryAddress,protocolVersion:pool.protocolVersion,rawTopics:log.topics,rawData:log.data};
 const u=i=>BigInt('0x'+word(log.data,i)).toString();
 if(pool.protocolVersion==='v2')return {...row,amount0In:u(0),amount1In:u(1),amount0Out:u(2),amount1Out:u(3)};
 const tick=BigInt.asIntN(24,BigInt('0x'+word(log.data,4)));
 demand(tick===BigInt(signed(word(log.data,4))),'INVALID_TICK_PADDING');
 return {...row,amount0:signed(word(log.data,0)),amount1:signed(word(log.data,1)),sqrtPriceX96:u(2),liquidity:u(3),tick:tick.toString()};
}
function poolOrder(a,b){return a.creationBlock-b.creationBlock||a.logIndex-b.logIndex||a.poolAddress.localeCompare(b.poolAddress);}
function planShards(pools,groupSize=PLAN.addressGroupSize){
 demand(int(groupSize)&&groupSize>0&&groupSize<=PLAN.addressGroupSize,'INVALID_GROUP_SIZE');
 const unique=new Set();for(const p of pools){
  demand(address(p.poolAddress)&&p.poolAddress===p.poolAddress.toLowerCase()&&!unique.has(p.poolAddress)&&['v2','v3'].includes(p.protocolVersion)&&
   int(p.creationBlock)&&p.creationBlock>=PLAN.fromBlock&&p.creationBlock<=PLAN.toBlock,'INVALID_POOL_REGISTRY');
  unique.add(p.poolAddress);
 }
 const shards=[];
 for(const version of ['v2','v3']){
  const sorted=pools.filter(p=>p.protocolVersion===version).sort((a,b)=>a.poolAddress.localeCompare(b.poolAddress));
  for(let i=0;i<sorted.length;i+=groupSize){
   const group=sorted.slice(i,i+groupSize);
   for(let lo=PLAN.fromBlock;lo<=PLAN.toBlock;lo+=PLAN.windowBlocks){
    const hi=Math.min(PLAN.toBlock,lo+PLAN.windowBlocks-1),eligible=group.filter(p=>p.creationBlock<=hi);
    if(!eligible.length)continue;
    const starts=Object.fromEntries(eligible.map(p=>[p.poolAddress,Math.max(lo,p.creationBlock)]));
    shards.push({version,lo,hi,starts,params:[{address:eligible.map(p=>p.poolAddress),fromBlock:tag(lo),toBlock:tag(hi),topics:[TOPIC[version+'Swap']]}]});
   }
  }
 }
 return shards;
}
function coverageFor(pools,shards){
 const rows=[];
 for(const p of pools){
  const spans=shards.flatMap(s=>Object.hasOwn(s.starts,p.poolAddress)?[{from:s.starts[p.poolAddress],to:s.hi}]:[]).sort((a,b)=>a.from-b.from||a.to-b.to);
  let n=p.creationBlock;
  for(const s of spans){demand(s.from===n&&s.to>=s.from,'COVERAGE_GAP_OR_OVERLAP');n=s.to+1;}
  demand(n===PLAN.toBlock+1,'COVERAGE_GAP_OR_OVERLAP');
  rows.push({scopeType:'pool',scopeId:p.poolAddress,topic:TOPIC[p.protocolVersion+'Swap'],from:p.creationBlock,to:PLAN.toBlock,status:'COMPLETE'});
 }
 return rows.sort((a,b)=>a.scopeId.localeCompare(b.scopeId));
}
function header(v,n=null){
 demand(obj(v)&&qty(v.number)&&hash(v.hash)&&hash(v.parentHash)&&Array.isArray(v.transactions)&&v.transactions.every(hash),'INVALID_HEADER');
 const number=num(v.number),transactions=v.transactions.map(x=>x.toLowerCase());
 demand((n===null?number>=PLAN.toBlock:number===n)&&new Set(transactions).size===transactions.length,'HEADER_IDENTITY_MISMATCH');
 return {number,hash:v.hash.toLowerCase(),parentHash:v.parentHash.toLowerCase(),transactions};
}
function assertLogHeader(log,h){
 demand(h&&log.blockNumber===h.number&&log.blockHash===h.hash&&h.transactions[log.transactionIndex]===log.transactionHash,'LOG_HEADER_MISMATCH');
}
function normalizedReceipt(r,h){
 demand(obj(r)&&qty(r.blockNumber)&&hash(r.blockHash)&&hash(r.transactionHash)&&qty(r.transactionIndex)&&
  (r.status==='0x0'||r.status==='0x1')&&Array.isArray(r.logs),'INVALID_RECEIPT');
 const transactionIndex=num(r.transactionIndex),transactionHash=r.transactionHash.toLowerCase();
 demand(num(r.blockNumber)===h.number&&r.blockHash.toLowerCase()===h.hash&&h.transactions[transactionIndex]===transactionHash,'RECEIPT_HEADER_MISMATCH');
 const logs=r.logs.map(normalizedLog);
 demand(r.status==='0x1'||logs.length===0,'FAILED_RECEIPT_HAS_LOGS');
 for(const l of logs){assertLogHeader(l,h);demand(l.transactionIndex===transactionIndex&&l.transactionHash===transactionHash,'RECEIPT_LOG_IDENTITY_MISMATCH');}
 demand(new Set(logs.map(l=>l.logIndex)).size===logs.length,'DUPLICATE_RECEIPT_LOG');
 return {transactionHash,transactionIndex,blockNumber:h.number,blockHash:h.hash,status:r.status,logs:logs.sort(sortLogs)};
}
function blockReceipts(v,h){
 demand(Array.isArray(v)&&v.length===h.transactions.length,'INCOMPLETE_BLOCK_RECEIPTS');
 const rows=v.map(r=>normalizedReceipt(r,h)).sort((a,b)=>a.transactionIndex-b.transactionIndex);
 for(let i=0;i<rows.length;i++)demand(rows[i].transactionIndex===i&&rows[i].transactionHash===h.transactions[i],'INCOMPLETE_BLOCK_RECEIPTS');
 const logs=rows.flatMap(r=>r.logs).sort((a,b)=>a.logIndex-b.logIndex);
 for(let i=0;i<logs.length;i++)demand(logs[i].logIndex===i,'BLOCK_LOG_INDEX_GAP_OR_DUPLICATE');
 return rows;
}
function sealFixture(records){
 demand(Array.isArray(records),'INVALID_CAPTURE_RECORDS');
 return {schema:'weaver-bd07-sealed-fixture-capture/v1',fixtureOnly:true,planSha256:PLAN_SHA,recordsDigest:digest(records),records};
}
function verifyCapture(pack,{referenceGroupSize,validatedLeafProjection=false}={}){
 demand(obj(pack)&&pack.schema==='weaver-bd07-sealed-fixture-capture/v1'&&pack.fixtureOnly===true&&pack.planSha256===PLAN_SHA&&
  Array.isArray(pack.records)&&pack.recordsDigest===digest(pack.records)&&
  Object.keys(pack).sort().join()===['fixtureOnly','planSha256','records','recordsDigest','schema'].sort().join(),'CAPTURE_MANIFEST_MISMATCH');
 const groupSize=referenceGroupSize??PLAN.addressGroupSize; // differential fixtures only
 let ledger=budget(),usedLedger=budget(),lastCompleted=null;const byKey=new Map(),used=new Set(),weightWindows={primary:[],independent:[]};
 for(let i=0;i<pack.records.length;i++){
  const r=pack.records[i];
  demand(obj(r)&&r.seq===i+1&&r.requestId===i+1&&Array.isArray(r.params)&&r.httpStatus===200&&obj(r.response)&&
   int(r.issuedAtMs)&&int(r.completedAtMs)&&r.completedAtMs>=r.issuedAtMs&&r.response.jsonrpc==='2.0'&&r.response.id===r.requestId&&Object.hasOwn(r.response,'result')&&!Object.hasOwn(r.response,'error')&&
   Object.keys(r.response).sort().join()===['id','jsonrpc','result'].join(),'INVALID_RPC_EVIDENCE');
  demand(Object.keys(r).sort().join()===['completedAtMs','httpStatus','issuedAtMs','method','params','requestId','response','role','seq'].sort().join(),'UNEXPECTED_CAPTURE_FIELD');
  const spacing=r.role==='primary'?PLAN.proposedMinPrimarySpacingMs:PLAN.proposedMinIndependentSpacingMs;
  demand(lastCompleted===null||r.issuedAtMs-lastCompleted>=spacing,'FIXTURE_PACING_VIOLATION');
  lastCompleted=r.completedAtMs;
  const weight=method(r.role,r.method),windowMs=r.role==='primary'?1000:10000,limit=r.role==='primary'?500:3000;
  const window=weightWindows[r.role].filter(x=>r.issuedAtMs-x.at<windowMs);
  window.push({at:r.issuedAtMs,weight:r.role==='primary'?weight:weight[1]});
  demand(window.reduce((sum,x)=>sum+x.weight,0)<=limit,'FIXTURE_THROUGHPUT_VIOLATION');weightWindows[r.role]=window;
  ledger=debit(ledger,r.role,[r.method]);
  const k=key(r.role,r.method,r.params);demand(!byKey.has(k),'DUPLICATE_REQUEST_EVIDENCE');byKey.set(k,r.response.result);
 }
 function get(role,m,params){const k=key(role,m,params);demand(byKey.has(k)&&!used.has(k),'MISSING_OR_REUSED_REQUEST_EVIDENCE');used.add(k);usedLedger=debit(usedLedger,role,[m]);return byKey.get(k);}
 for(const role of ['primary','independent']){
  demand(num(get(role,'eth_chainId',[]))===PLAN.chainId,'CHAIN_ID_MISMATCH');
  header(get(role,'eth_getBlockByNumber',['finalized',false]));
 }
 const factories=[],pools=[];
 for(const v of ['v2','v3']){
  const f=PLAN.factories[v];
  const result=get('primary','eth_getLogs',[{address:f,fromBlock:tag(PLAN.fromBlock),toBlock:tag(PLAN.toBlock),topics:[TOPIC[v+'Created']]}]);
  demand(Array.isArray(result)&&(validatedLeafProjection||result.length<PLAN.maxLogResultsExclusive),'FACTORY_COVERAGE_UNKNOWN');
  for(const raw of result){const l=normalizedLog(raw);demand(l.blockNumber>=PLAN.fromBlock&&l.blockNumber<=PLAN.toBlock,'FACTORY_OUT_OF_SCOPE');factories.push(l);pools.push(poolFrom(l,v));}
 }
 pools.sort(poolOrder);
 demand(pools.length>0&&new Set(pools.map(p=>p.poolAddress)).size===pools.length&&new Set(factories.map(eventId)).size===factories.length,'DUPLICATE_OR_EMPTY_POOL_REGISTRY');
 const shards=planShards(pools,groupSize),poolBy=new Map(pools.map(p=>[p.poolAddress,p])),swaps=[],ids=new Set();
 // All known log shards and primary creation headers are already reserved
 // in the sealed fixture; any missing shard fails, never implied empty.
 for(const shard of shards){
  const result=get('primary','eth_getLogs',shard.params);
  demand(Array.isArray(result)&&(validatedLeafProjection||result.length<PLAN.maxLogResultsExclusive),'POOL_COVERAGE_UNKNOWN');
  for(const raw of result){
   const l=normalizedLog(raw),p=poolBy.get(l.address);
   demand(p&&Object.hasOwn(shard.starts,l.address)&&l.blockNumber>=shard.starts[l.address]&&l.blockNumber<=shard.hi&&l.topics[0]===TOPIC[shard.version+'Swap'],'SWAP_OUT_OF_SCOPE');
   demand(!ids.has(eventId(l)),'DUPLICATE_EVENT_ID');ids.add(eventId(l));swaps.push(l);
  }
 }
 swaps.sort(sortLogs);const rows=swaps.map(l=>swapFrom(l,poolBy.get(l.address)));
 demand(rows.some(r=>r.protocolVersion==='v2')&&rows.some(r=>r.protocolVersion==='v3'),'EMPTY_OR_MISSING_PROTOCOL_RESULTS');
 const coverage=[
 ...['v2','v3'].map(v=>({scopeType:'factory',scopeId:PLAN.factories[v],topic:TOPIC[v+'Created'],from:PLAN.fromBlock,to:PLAN.toBlock,status:'COMPLETE'})),
 ...coverageFor(pools,shards)
 ].sort((a,b)=>a.scopeType.localeCompare(b.scopeType)||a.scopeId.localeCompare(b.scopeId));
 const headers=new Map(),blocks=[...new Set([...factories,...swaps].map(l=>l.blockNumber))].sort((a,b)=>a-b);
 const swapBlocks=[...new Set(swaps.map(l=>l.blockNumber))].sort((a,b)=>a-b);
 const selectedBlocks=new Set(['v2','v3'].map(v=>rows.find(r=>r.protocolVersion===v).blockNumber));
 // Exact prospective logical/weighted reservation once validated log
 // inventory is known, before undertaking any remaining fixture checks.
 // Future live driver must reserve before issue and retain failed attempts;
 // this pure verifier never sends a request.
 const predicted=reserveKnown(usedLedger,[
  ...blocks.map(()=>({role:'primary',method:'eth_getBlockByNumber'})),
  ...swapBlocks.map(()=>({role:'independent',method:'eth_getBlockReceipts'})),
  ...['v2','v3'].map(()=>({role:'primary',method:'eth_getTransactionReceipt'})),
  ...[...selectedBlocks].map(()=>({role:'independent',method:'eth_getBlockByNumber'}))
 ]);
 for(const n of blocks){const h=header(get('primary','eth_getBlockByNumber',[tag(n),false]),n);const prior=headers.get(n-1);demand(!prior||h.parentHash===prior.hash,'HEADER_CONTINUITY_MISMATCH');headers.set(n,h);}
 for(const l of [...factories,...swaps])assertLogHeader(l,headers.get(l.blockNumber));
 const receiptByTx=new Map(),matched=[];
 for(const n of swapBlocks){
  const h=headers.get(n),rs=blockReceipts(get('independent','eth_getBlockReceipts',[tag(n)]),h);
  for(const r of rs){demand(!receiptByTx.has(r.transactionHash),'DUPLICATE_TRANSACTION_RECEIPT');receiptByTx.set(r.transactionHash,r);
   for(const l of r.logs){
    const p=poolBy.get(l.address);
    if(p&&l.topics[0]===TOPIC[p.protocolVersion+'Swap']){
     demand(l.blockNumber>=p.creationBlock&&r.status==='0x1','RECEIPT_SWAP_SCOPE_OR_STATUS');matched.push(l);
    }
    for(const v of ['v2','v3'])if(l.address===PLAN.factories[v]&&l.topics[0]===TOPIC[v+'Created'])
     demand(r.status==='0x1'&&factories.some(x=>eq(x,l)),'FACTORY_RECEIPT_LOG_MISMATCH');
   }
  }
  for(const l of factories.filter(x=>x.blockNumber===n))demand(rs.some(r=>r.status==='0x1'&&r.logs.some(x=>eq(x,l))),'FACTORY_RECEIPT_LOG_MISMATCH');
 }
 demand(eq(matched.sort(sortLogs),swaps),'RECEIPT_SWAP_SET_MISMATCH');
 const checkedHeaders=new Set(),cross=[];
 for(const v of ['v2','v3']){
  const row=rows.find(r=>r.protocolVersion===v),h=headers.get(row.blockNumber),selected=receiptByTx.get(row.transactionHash);
  demand(selected&&selected.status==='0x1','MISSING_SELECTED_RECEIPT');
  const primaryReceipt=normalizedReceipt(get('primary','eth_getTransactionReceipt',[row.transactionHash]),h);
  demand(eq(primaryReceipt,selected),'INDEPENDENT_RECEIPT_MISMATCH');
  if(!checkedHeaders.has(h.number)){demand(eq(header(get('independent','eth_getBlockByNumber',[tag(h.number),false]),h.number),h),'INDEPENDENT_HEADER_MISMATCH');checkedHeaders.add(h.number);}
  cross.push({protocolVersion:v,transactionHash:row.transactionHash,blockHash:row.blockHash,logIndex:row.logIndex,independentReceiptVerifiedInFixture:true});
 }
 demand(used.size===byKey.size,'UNEXPECTED_REQUEST_EVIDENCE');
 demand(eq(predicted,usedLedger)&&eq(usedLedger,ledger),'CAPTURE_ADMISSION_ACCOUNTING_MISMATCH');
 const acquisitionCounts={Q:shards.length,H:headers.size,B:swapBlocks.length,k:checkedHeaders.size,minimumLogicalCalls:8+shards.length+headers.size+swapBlocks.length+checkedHeaders.size};
 demand(ledger.logicalRequests===acquisitionCounts.minimumLogicalCalls,'CAPTURE_REQUEST_ACCOUNTING_MISMATCH');
 return {captureDigest:digest(pack),rows:rows.sort(sortLogs),pools,coverage,headers:[...headers.values()],cross,ledger,acquisitionCounts};
}
function proofSummary(v,rows=v.rows){
 return {fixtureOnly:true,liveCalls:0,scope:{chainId:PLAN.chainId,fromBlock:PLAN.fromBlock,toBlock:PLAN.toBlock},captureDigest:v.captureDigest,planSha256:PLAN_SHA,
  originalFullProofAccepted:false,originalStageAccepted:false,liveCaptureAccepted:false,offlineFixtureAssertionsPassed:true,
  canonicalEventDigest:digest([...rows].sort(sortLogs)),canonicalPoolDigest:digest(v.pools),canonicalCoverageDigest:digest(v.coverage),
  observedHeaderDigest:digest(v.headers),counts:{events:rows.length,v2:rows.filter(r=>r.protocolVersion==='v2').length,v3:rows.filter(r=>r.protocolVersion==='v3').length},
  crossChecks:v.cross,estimatedFixtureLedger:v.ledger,acquisitionCounts:v.acquisitionCounts};
}
function offlineReplay(pack,mode,checkpoint=null,opts={}){
 const v=verifyCapture(pack,opts),cut=Math.max(1,Math.floor(v.pools.length/2));
 const prefixPools=new Set(v.pools.slice(0,cut).map(p=>p.poolAddress));
 const prefix=v.rows.filter(r=>prefixPools.has(r.poolAddress));
 if(mode==='clean-1'||mode==='clean-2')return proofSummary(v);
 if(mode==='interrupted'){
  demand(cut<v.pools.length&&prefix.length>0,'INSUFFICIENT_INTERRUPTION_EVIDENCE');
  const body={schema:'weaver-bd07-fixture-replay-checkpoint/v1',captureDigest:v.captureDigest,planSha256:PLAN_SHA,cursor:cut,rows:prefix};
  return {...body,checkpointDigest:digest(body)};
 }
 if(mode==='resume'){
  demand(obj(checkpoint)&&checkpoint.schema==='weaver-bd07-fixture-replay-checkpoint/v1'&&checkpoint.captureDigest===v.captureDigest&&
   checkpoint.planSha256===PLAN_SHA&&checkpoint.cursor===cut&&eq(checkpoint.rows,prefix),'CHECKPOINT_BINDING_MISMATCH');
  const {checkpointDigest,...body}=checkpoint;demand(checkpointDigest===digest(body),'CHECKPOINT_DIGEST_MISMATCH');
  return proofSummary(v,[...checkpoint.rows,...v.rows.filter(r=>!prefixPools.has(r.poolAddress))]);
 }
 throw new Error('INVALID_REPLAY_MODE');
}
function atomic(file,value){
 const tmp=file+'.tmp',fd=fs.openSync(tmp,'wx');
 try{fs.writeFileSync(fd,JSON.stringify(value,null,2)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 fs.renameSync(tmp,file);const dir=fs.openSync(path.dirname(file),'r');try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}
}
function cli(){
 // Explicit local files only; fixture contract refuses any alleged live pack.
 const [mode,captureFile,resultDir]=process.argv.slice(2);
 demand(captureFile&&resultDir,'USAGE_OFFLINE_FIXTURE_MODE_CAPTURE_RESULT_DIR');
 const capture=JSON.parse(fs.readFileSync(captureFile,'utf8'));fs.mkdirSync(resultDir,{recursive:true});
 const ck=path.join(resultDir,'fixture-checkpoint.json');
 if(mode==='interrupted'){
  atomic(ck,offlineReplay(capture,mode));process.exitCode=10;return;
 }
 if(mode==='finalize'){
  const expected=offlineReplay(capture,'clean-1'),resumed=offlineReplay(capture,'resume',JSON.parse(fs.readFileSync(ck,'utf8')));
  for(const name of ['clean-1','clean-2','resume'])demand(eq(JSON.parse(fs.readFileSync(path.join(resultDir,name+'.json'),'utf8')),expected),'OFFLINE_REPLAY_DIGEST_MISMATCH');
  demand(eq(expected,resumed),'OFFLINE_REPLAY_DIGEST_MISMATCH');
  atomic(path.join(resultDir,'fixture-replay-manifest.json'),{...expected,fixtureReplayVerified:true,independentLiveMultiReplayVerified:false});
  return;
 }
 const result=offlineReplay(capture,mode,mode==='resume'?JSON.parse(fs.readFileSync(ck,'utf8')):null);
 atomic(path.join(resultDir,mode+'.json'),result);
}
if(require.main===module){try{cli();}catch(e){console.error(e.code||'OFFLINE_FIXTURE_FAILURE');process.exitCode=1;}}
module.exports={PLAN,PLAN_SHA,TOPIC,budget,debit,reserveKnown,planShards,coverageFor,sealFixture,verifyCapture,offlineReplay,digest,normalizedLog,poolFrom,swapFrom,header,assertLogHeader,normalizedReceipt,blockReceipts};
