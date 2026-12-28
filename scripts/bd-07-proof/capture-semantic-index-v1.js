'use strict';
// E4b disk-backed semantic reducer. Mandatory fixture/frame input; no network,
// endpoint configuration, credentials, workflow or live acceptance path.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{DatabaseSync}=require('node:sqlite');
const E=require('./capture-replay-v1'),A=require('./capture-acquisition-v1'),F=require('./capture-frame-store-v1'),Live=require('./capture-live-v1'),Group=require('../bd-07-method-probe/group-width-v1');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),eq=(a,b)=>F.digest(a)===F.digest(b);
const fail=code=>{throw Object.assign(new Error(code),{code});},need=(ok,code)=>{if(!ok)fail(code);};
const BASE=path.resolve(__dirname,'../../docs/bd-07-proof'),PLAN_SHA='5c06780e2844a70879b99bf25b2dc4d51fc9e03079eed7c689be281a5280cfcd';
const bytes=fs.readFileSync(path.join(BASE,'capture-semantic-index-plan-v1.json'));need(sha(bytes)===PLAN_SHA,'SEMANTIC_PLAN_MISMATCH');const P=JSON.parse(bytes),I=P.index;
need(P.frameStorePlanSha256===F.PLAN_SHA&&eq(P.scope,F.P.scope)&&P.logicalRequestCeiling===E.PLAN.requestCeiling&&P.estimatedInfuraCreditCeiling===E.PLAN.primary.estimatedCreditCeiling&&
 P.estimatedAlchemyBillingCuCeiling===E.PLAN.independent.estimatedBillingCuCeiling&&P.estimatedAlchemyThroughputCuCeiling===E.PLAN.independent.estimatedThroughputCuCeiling&&P.paidBudgetUsd===0,'SEMANTIC_PLAN_MISMATCH');
const tag=n=>'0x'+n.toString(16),num=x=>Number(BigInt(x)),eventId=l=>'1:'+l.transactionHash+':'+l.logIndex,logical=(role,method)=>({role,method});
const raw=l=>({...l,blockNumber:tag(l.blockNumber),transactionIndex:tag(l.transactionIndex),logIndex:tag(l.logIndex),removed:false});
function hashArray(iter,encode=F.canonical){const h=crypto.createHash('sha256');h.update('[');let first=true;for(const v of iter){if(!first)h.update(',');first=false;h.update(encode(v));}h.update(']');return h.digest('hex');}
const parse=x=>JSON.parse(x);
function* values(iter,k){for(const row of iter)yield parse(row[k]);}
function openIndex(file,options={}){
 need(!fs.existsSync(file),'INDEX_ALREADY_EXISTS');
 const maxPages=options.maxPages??I.maxPages,maxEvents=options.maxEvents??I.maxEvents;
 need(Number.isSafeInteger(maxPages)&&maxPages>=16&&maxPages<=I.maxPages&&Number.isSafeInteger(maxEvents)&&maxEvents>0&&maxEvents<=I.maxEvents,'INDEX_CAP_INVALID');
 const db=new DatabaseSync(file);
 db.exec('PRAGMA page_size=4096; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA temp_store=FILE; PRAGMA mmap_size=0; PRAGMA cache_size=-8192; PRAGMA max_page_count='+maxPages+';');
 need(db.prepare('PRAGMA max_page_count').get().max_page_count===maxPages&&db.prepare('PRAGMA page_size').get().page_size===I.pageSize&&
  db.prepare('PRAGMA cache_size').get().cache_size===-I.cacheKiB&&db.prepare('PRAGMA journal_mode').get().journal_mode==='delete'&&
  db.prepare('PRAGMA synchronous').get().synchronous===2&&db.prepare('PRAGMA temp_store').get().temp_store===1&&db.prepare('PRAGMA mmap_size').get().mmap_size===0,'INDEX_CEILINGS_UNAVAILABLE');
 db.exec(`
 CREATE TABLE pool(address TEXT PRIMARY KEY, version TEXT NOT NULL, creation INTEGER NOT NULL, logi INTEGER NOT NULL, payload TEXT NOT NULL);
 CREATE INDEX pool_order ON pool(creation,logi,address);
 CREATE TABLE event(id TEXT PRIMARY KEY,kind TEXT NOT NULL,version TEXT NOT NULL,block INTEGER NOT NULL,txi INTEGER NOT NULL,logi INTEGER NOT NULL,tx TEXT NOT NULL,pool TEXT,log TEXT NOT NULL,decoded TEXT,
   UNIQUE(block,logi));
 CREATE INDEX event_order ON event(kind,block,txi,logi,tx);
 CREATE INDEX event_block ON event(block,kind,logi);
 CREATE INDEX event_version ON event(kind,version,block,txi,logi,tx);
 CREATE TABLE header(block INTEGER PRIMARY KEY, payload TEXT NOT NULL, normalized TEXT NOT NULL);
 CREATE TABLE bulk(block INTEGER PRIMARY KEY,receipt_count INTEGER NOT NULL,log_count INTEGER NOT NULL,matched_swaps INTEGER NOT NULL,matched_factory INTEGER NOT NULL);
 CREATE TABLE sample(version TEXT PRIMARY KEY,tx TEXT NOT NULL,receipt TEXT NOT NULL,primary_verified INTEGER NOT NULL DEFAULT 0);
 `);
 const putPool=db.prepare('INSERT INTO pool VALUES(?,?,?,?,?)'),putEvent=db.prepare('INSERT INTO event VALUES(?,?,?,?,?,?,?,?,?,?)'),getEvent=db.prepare('SELECT kind,log FROM event WHERE id=?');
 const eventRows=db.prepare('SELECT log FROM event WHERE block=? ORDER BY kind,logi'),getHeader=db.prepare('SELECT payload,normalized FROM header WHERE block=?');
 const count=db.prepare('SELECT count(*) AS n FROM event'),poolCount=db.prepare('SELECT count(*) AS n FROM pool');
 let peakScratch=0;
 function scratch(){
  let size=0;for(const p of [file,file+'-journal',file+'-wal',file+'-shm'])if(fs.existsSync(p)){const s=fs.lstatSync(p);need(s.isFile()&&!s.isSymbolicLink(),'INDEX_FILE_INVALID');size+=s.size;}
  peakScratch=Math.max(peakScratch,size);
  need(size<=I.maxScratchBytes&&db.prepare('PRAGMA page_count').get().page_count<=maxPages,'INDEX_DISK_EXHAUSTED');return size;
 }
 function transaction(fn){
  db.exec('BEGIN IMMEDIATE');
  try{const r=fn();scratch();db.exec('COMMIT');scratch();return r;}
  catch(error){try{db.exec('ROLLBACK');}catch{};if(error?.code==='ERR_SQLITE_ERROR'||String(error?.code).startsWith('SQLITE'))fail(/full/i.test(error.message)?'INDEX_DISK_EXHAUSTED':'INDEX_CONSTRAINT_REFUSAL');throw error;}
 }
 function addLogs(logs,kind,v,pools){
  need(count.get().n+logs.length<=maxEvents,'INDEX_EVENT_LIMIT');
  transaction(()=>{
   for(const l of logs){
    need(!getEvent.get(eventId(l)),'DUPLICATE_EVENT_ID');
    let p,row=null;
    if(kind==='factory'){
     p=E.poolFrom(l,v);need(poolCount.get().n<I.maxPools&&!pools.has(p.poolAddress),'DUPLICATE_OR_POOL_LIMIT');
     putPool.run(p.poolAddress,v,p.creationBlock,p.logIndex,F.canonical(p));pools.set(p.poolAddress,p);
    }else{p=pools.get(l.address);need(p?.protocolVersion===v,'SWAP_OUTSIDE_POOL_REGISTRY');row=E.swapFrom(l,p);}
    putEvent.run(eventId(l),kind,v,l.blockNumber,l.transactionIndex,l.logIndex,l.transactionHash,p.poolAddress,F.canonical(l),row?F.canonical(row):null);
   }
  });
 }
 function blockList(swapOnly=false){return [...db.prepare(swapOnly?"SELECT DISTINCT block FROM event WHERE kind='swap' ORDER BY block":'SELECT DISTINCT block FROM event ORDER BY block').iterate()].map(x=>x.block);}
 function selected(){return ['v2','v3'].map(v=>{const r=db.prepare("SELECT decoded FROM event WHERE kind='swap' AND version=? ORDER BY block,txi,logi,tx LIMIT 1").get(v);return r?parse(r.decoded):null;});}
 function primaryHeader(n,r){
  const h=E.header(r,n),previous=getHeader.get(n-1);
  need(!previous||h.parentHash===parse(previous.normalized).hash,'HEADER_CONTINUITY_MISMATCH');
  for(const l of values(eventRows.iterate(n),'log'))E.assertLogHeader(l,h);
  transaction(()=>db.prepare('INSERT INTO header VALUES(?,?,?)').run(n,F.canonical(r),F.canonical(h)));
 }
 function bulkReceipt(n,result,pools,chosen){
  const stored=getHeader.get(n);need(stored,'MISSING_PRIMARY_HEADER');const h=parse(stored.normalized);
  const rs=E.blockReceipts(result,h);let matchedSwaps=0,matchedFactory=0,totalLogs=0;
  transaction(()=>{
   for(const receipt of rs){
    for(const l of receipt.logs){
     need(l.logIndex===totalLogs++,'BLOCK_RECEIPT_TX_LOG_ORDER_MISMATCH');
     const p=pools.get(l.address),v=p?.protocolVersion;
     const isSwap=p&&l.topics[0]===E.TOPIC[v+'Swap'],isFactory=['v2','v3'].some(t=>l.address===E.PLAN.factories[t]&&l.topics[0]===E.TOPIC[t+'Created']);
     if(isSwap||isFactory){
      const expected=getEvent.get(eventId(l));need(receipt.status==='0x1'&&expected&&expected.kind===(isSwap?'swap':'factory')&&eq(parse(expected.log),l),isSwap?'RECEIPT_SWAP_SET_MISMATCH':'FACTORY_RECEIPT_LOG_MISMATCH');
      if(isSwap){need(l.blockNumber>=p.creationBlock,'RECEIPT_SWAP_SCOPE_OR_STATUS');matchedSwaps++;}else matchedFactory++;
     }
    }
    for(const [i,s] of chosen.entries())if(s?.transactionHash===receipt.transactionHash){
     need(receipt.status==='0x1','MISSING_SELECTED_RECEIPT');
     db.prepare('INSERT INTO sample(version,tx,receipt) VALUES(?,?,?)').run(['v2','v3'][i],receipt.transactionHash,F.canonical(receipt));
    }
   }
   const expectedKind=k=>db.prepare('SELECT count(*) AS n FROM event WHERE block=? AND kind=?').get(n,k).n;
   need(matchedSwaps===expectedKind('swap')&&matchedFactory===expectedKind('factory'),'RECEIPT_TARGET_SET_MISMATCH');
   db.prepare('INSERT INTO bulk VALUES(?,?,?,?,?)').run(n,rs.length,totalLogs,matchedSwaps,matchedFactory);
  });
 }
 function primarySample(row,v,r){
  const s=db.prepare('SELECT receipt,tx FROM sample WHERE version=?').get(v),h=getHeader.get(row.blockNumber);
  need(s&&h&&s.tx===row.transactionHash,'MISSING_SELECTED_RECEIPT');
  need(eq(E.normalizedReceipt(r,parse(h.normalized)),parse(s.receipt)),'INDEPENDENT_RECEIPT_MISMATCH');
  transaction(()=>db.prepare('UPDATE sample SET primary_verified=1 WHERE version=?').run(v));
 }
 function independentHeader(n,r){const p=getHeader.get(n);need(p&&eq(E.header(r,n),parse(p.normalized))&&eq(r,parse(p.payload)),'INDEPENDENT_HEADER_MISMATCH');}
 function counts(){
  const c=(k,v)=>db.prepare('SELECT count(*) AS n FROM event WHERE kind=? AND version=?').get(k,v).n;
  const b=db.prepare('SELECT count(*) AS blocks,coalesce(sum(receipt_count),0) AS receipts,coalesce(sum(log_count),0) AS logs,coalesce(sum(matched_swaps),0) AS matchedSwaps,coalesce(sum(matched_factory),0) AS matchedFactory FROM bulk').get();
  return {pools:poolCount.get().n,factory:c('factory','v2')+c('factory','v3'),v2:c('swap','v2'),v3:c('swap','v3'),swapBlocks:blockList(true).length,primaryHeaders:db.prepare('SELECT count(*) AS n FROM header').get().n,
   bulkBlocks:b.blocks,bulkReceipts:b.receipts,bulkLogs:b.logs,matchedSwaps:b.matchedSwaps,matchedFactory:b.matchedFactory,selectedVerified:db.prepare('SELECT count(*) AS n FROM sample WHERE primary_verified=1').get().n};
 }
 function digests(){return {canonicalEventDigest:hashArray(values(db.prepare("SELECT decoded FROM event WHERE kind='swap' ORDER BY block,txi,logi,tx").iterate(),'decoded')),
  canonicalPoolDigest:hashArray(values(db.prepare('SELECT payload FROM pool ORDER BY creation,logi,address').iterate(),'payload')),
  observedHeaderDigest:hashArray(values(db.prepare('SELECT normalized FROM header ORDER BY block').iterate(),'normalized'))};}
 function groupCheck(){
  const iter=values(db.prepare("SELECT log FROM event WHERE kind='swap' AND version='v2' AND block>=? AND block<=? ORDER BY block,txi,logi,tx").iterate(Group.PLAN.fromBlock,Group.PLAN.toBlock),'log');
  let count=0;const blocks=new Set();
  function* rows(){for(const x of iter){count++;blocks.add(x.blockNumber);need(Group.ALL.includes(x.address),'PRIOR_GROUP_ADDRESS_MISMATCH');
   yield {chainId:1,blockNumber:x.blockNumber,blockHash:x.blockHash,transactionHash:x.transactionHash,transactionIndex:x.transactionIndex,logIndex:x.logIndex,address:x.address,topics:x.topics,data:x.data};}}
  const d=hashArray(rows(),JSON.stringify);need(count===Live.P.priorGroupCount&&d===Live.P.priorGroupDigest&&blocks.size===Live.P.priorGroupSwapBlocks,'PRIOR_GROUP_EVIDENCE_MISMATCH');
 }
 return {addLogs,blockList,selected,primaryHeader,bulkReceipt,primarySample,independentHeader,counts,digests,groupCheck,scratch,peakScratch:()=>peakScratch,close:()=>db.close()};
}
const frameOutcome=(a)=>['QUERY_DURATION_LIMIT','QUERY_RESULT_LIMIT','QUERY_RESULT_CAP'].includes(a.outcome);
const rangeParams=s=>[{address:s.scalar?s.addresses[0]:s.addresses,fromBlock:tag(s.lo),toBlock:tag(s.hi),topics:[s.topic]}];
async function semanticRun({source,indexFile,prior=false,interruptAt=null,onBoundary=()=>{},indexOptions={},guarded=false}){
 const db=openIndex(indexFile,indexOptions),pools=new Map();let ledger=E.budget(),last=null,position=0,rootsDone=0,lastAdmission=null,partitions=0,coverage=null;
 const weights={primary:[],independent:[]},known=prior?Live.P.priorKnownMinimum:{rootLogQueries:0,primaryHeaders:0,independentBulkReceipts:0};
 function metrics(){
  const h=db.blockList(),b=db.blockList(true),chosen=db.selected(),k=chosen.every(Boolean)?new Set(chosen.map(x=>x.blockNumber)).size:2;
  return {h,b,chosen,k,work:[...h.map(()=>logical('primary','eth_getBlockByNumber')),...b.map(()=>logical('independent','eth_getBlockReceipts')),
   logical('primary','eth_getTransactionReceipt'),logical('primary','eth_getTransactionReceipt'),...Array.from({length:k},()=>logical('independent','eth_getBlockByNumber'))]};
 }
 function knownWork(pending,current=0){const m=metrics();return [...Array.from({length:Math.max(pending,known.rootLogQueries-rootsDone-current)},()=>logical('primary','eth_getLogs')),
  ...m.work,...Array.from({length:Math.max(0,known.primaryHeaders-m.h.length)},()=>logical('primary','eth_getBlockByNumber')),
  ...Array.from({length:Math.max(0,known.independentBulkReceipts-m.b.length)},()=>logical('independent','eth_getBlockReceipts'))];}
 function reserve(work){lastAdmission=E.reserveKnown(ledger,work);}
 function state(){return {cursor:position,ledger,partialDigest:F.digest({counts:db.counts(),digests:db.digests(),rootsDone,partitions,ledger})};}
 async function issue(role,method,params,remaining=[]){
  // Boundary occurs after previous frame's semantic processing. A durable
  // restart can reverify this prefix in a new index and continue.
  if(position===interruptAt)await onBoundary(state());
  reserve([logical(role,method),...remaining]);ledger=E.debit(ledger,role,[method]);
  const expected={seq:++position,role,method,params,estimatedLedgerAfterIssue:ledger,prospectiveAdmission:lastAdmission},a=await source(expected);
  need(a&&a.seq===position&&a.role===role&&a.method===method&&eq(a.params,params),'SEMANTIC_REQUEST_SEQUENCE_MISMATCH');
  need(Number.isSafeInteger(a.issuedAtMs)&&a.issuedAtMs>=0&&(last===null||a.issuedAtMs-last>=(role==='primary'?1500:2000)),'SEMANTIC_PACING_MISMATCH');
  const window=role==='primary'?1000:10000,w=E.PLAN[role].methods[method],cost=role==='primary'?w:w[1],cap=role==='primary'?500:3000;
  weights[role]=weights[role].filter(x=>a.issuedAtMs-x.at<window);weights[role].push({at:a.issuedAtMs,weight:cost});
  need(weights[role].reduce((sum,x)=>sum+x.weight,0)<=cap,'SEMANTIC_THROUGHPUT_MISMATCH');
  if(a.completedAtMs!==null){need(Number.isSafeInteger(a.completedAtMs)&&a.completedAtMs>=a.issuedAtMs,'SEMANTIC_TIMING_MISMATCH');last=a.completedAtMs;}
  if(frameOutcome(a)){need(role==='primary'&&method==='eth_getLogs'&&a.httpStatus===200&&(a.outcome==='QUERY_RESULT_CAP'||a.rpcErrorCode===-32005),'SEMANTIC_SPLIT_INVALID');return {split:true};}
  if(a.outcome!=='success')fail(a.outcome==='blocked'?'RETAINED_BLOCKED_ATTEMPT':a.outcome);
  need(a.httpStatus===200&&a.completedAtMs!==null,'SEMANTIC_RESPONSE_INVALID');return {split:false,result:a.result};
 }
 async function direct(role,m,params,work){const r=await issue(role,m,params,work);need(!r.split,'UNEXPECTED_NONLOG_SPLIT');return r.result;}
 async function scanRoot(root,kind,v,remainingRoots){
  const queue=[root];while(queue.length){const s=queue.shift();let pending=remainingRoots+queue.length;
   if(kind==='factory')pending+=E.planShards([...pools.values()]).length;
   const r=await issue('primary','eth_getLogs',rangeParams(s),knownWork(pending,1));
   if(r.split){const children=A.split(s);reserve(knownWork(pending+children.length));partitions++;queue.unshift(...children);continue;}
   need(Array.isArray(r.result)&&r.result.length<E.PLAN.maxLogResultsExclusive,'POOL_COVERAGE_UNKNOWN');
   const logs=r.result.map(E.normalizedLog);
   for(const l of logs){need(s.addresses.includes(l.address)&&l.topics[0]===s.topic&&l.blockNumber>=s.lo&&l.blockNumber<=s.hi,'LOG_OUTSIDE_SHARD');
    if(kind==='swap')need(l.blockNumber>=pools.get(l.address)?.creationBlock,'PRECREATION_SWAP');}
   db.addLogs(logs,kind,v,pools);
   const updated=remainingRoots+queue.length+(kind==='factory'?E.planShards([...pools.values()]).length:0);
   reserve(knownWork(updated,queue.length===0?1:0));
  }rootsDone++;
 }
 let status='blocked',failure=null;
 try{
  const boot=[['primary','eth_chainId',[]],['primary','eth_getBlockByNumber',['finalized',false]],['independent','eth_chainId',[]],['independent','eth_getBlockByNumber',['finalized',false]]];
  for(const [i,[role,m,p]] of boot.entries()){const r=await direct(role,m,p,[...boot.slice(i+1).map(([a,b])=>logical(a,b)),...knownWork(2)]);if(m==='eth_chainId')need(r==='0x1','CHAIN_ID_MISMATCH');else E.header(r);}
  for(const [i,v] of ['v2','v3'].entries())await scanRoot(A.initRange(E.PLAN.factories[v],E.TOPIC[v+'Created'],P.scope.fromBlock,P.scope.toBlock),'factory',v,1-i);
  need(pools.size>0,'EMPTY_POOL_REGISTRY');if(prior)Live.priorRegistryCheck([...pools.values()]);
  const shards=E.planShards([...pools.values()]);
  for(const [i,s] of shards.entries())await scanRoot(A.initRange(s.params[0].address,s.params[0].topics[0],s.lo,s.hi),'swap',s.version,shards.length-i-1);
  const m=metrics();need(m.chosen.every(Boolean),'EMPTY_OR_MISSING_PROTOCOL_RESULTS');need(m.chosen[0].transactionHash!==m.chosen[1].transactionHash,'SHARED_SELECTED_TX_REQUIRES_REVIEW');
  if(prior){need(m.h.length>=known.primaryHeaders&&m.b.length>=known.independentBulkReceipts,'PRIOR_OBSERVED_BLOCK_INVENTORY_MISMATCH');db.groupCheck();}
  reserve(m.work);
  const work=[];for(const n of m.h)work.push(['primary','eth_getBlockByNumber',[tag(n),false],n]);
  for(const n of m.b)work.push(['independent','eth_getBlockReceipts',[tag(n)],n]);
  const seen=new Set();for(const [i,x] of m.chosen.entries()){work.push(['primary','eth_getTransactionReceipt',[x.transactionHash],x.blockNumber,i]);
   if(!seen.has(x.blockNumber)){seen.add(x.blockNumber);work.push(['independent','eth_getBlockByNumber',[tag(x.blockNumber),false],x.blockNumber]);}}
  for(const [i,[role,method,params,n,v]] of work.entries()){
   const r=await direct(role,method,params,work.slice(i+1).map(([a,b])=>logical(a,b)));
   if(method==='eth_getBlockByNumber'){if(role==='primary')db.primaryHeader(n,r);else db.independentHeader(n,r);}
   else if(method==='eth_getBlockReceipts')db.bulkReceipt(n,r,pools,m.chosen);
   else db.primarySample(m.chosen[v],['v2','v3'][v],r);
  }
  const counts=db.counts();need(counts.bulkBlocks===m.b.length&&counts.primaryHeaders===m.h.length&&counts.matchedSwaps===counts.v2+counts.v3&&counts.selectedVerified===2,'SEMANTIC_COVERAGE_INCOMPLETE');
  coverage=[...['v2','v3'].map(v=>({scopeType:'factory',scopeId:E.PLAN.factories[v],topic:E.TOPIC[v+'Created'],from:P.scope.fromBlock,to:P.scope.toBlock,status:'COMPLETE'})),
   ...E.coverageFor([...pools.values()],shards)].sort((a,b)=>a.scopeType.localeCompare(b.scopeType)||a.scopeId.localeCompare(b.scopeId));
  status=guarded?'semantic-transport-complete':'semantic-fixture-complete';
 }catch(error){failure=typeof error?.code==='string'?error.code:'SEMANTIC_FIXTURE_FAILURE';}
 const counts=db.counts(),digests=db.digests(),peakIndexScratchBytes=db.peakScratch();db.close();
 return {schema:'weaver-bd07-semantic-adapter/v1',...(guarded?{semanticReducerOnly:true}:{offlineOnly:true}),liveCaptureAccepted:false,originalFullProofAccepted:false,originalStageAccepted:false,independentLiveMultiReplayVerified:false,
  status,failure,scope:P.scope,positions:position,rootsCompleted:rootsDone,partitions,estimatedAttemptLedger:ledger,lastAdmission,counts,...digests,
  canonicalCoverageDigest:coverage?F.digest(coverage):null,coverageComplete:coverage!==null,peakIndexScratchBytes};
}
module.exports={P,PLAN_SHA,semanticRun};
