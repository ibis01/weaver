'use strict';
// Re-anchor exact private E8 selection against immutable E4/E6 and independently
// re-normalize the original private E7 response bodies before reusing state.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),readline=require('node:readline');
const M=require('./buyer-batch-e8-v1'),F=require('./capture-frame-store-v1'),E=require('./capture-replay-v1'),R=require('./capture-framed-live-v1');
const D=require('./buyer-holdout-e7-v1'),G=require('./buyer-holdout-e7-guarded-v1'),L=require('./e7-local-policy-v1');
const {need,sha,eq}=M;
const ROOT=path.resolve(__dirname,'../../docs/bd-07-proof');
const E4_MANIFEST='c132b1f7b83752751d97ce345495be357d8a9528c4e72d906afece7b43b417d0',E4_FRAME='fc98096c528901af2a934163f3d5cc23cbb6c0e30e45aa1608377c6ede3918a2';
const TRANSFER='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const E7_SOURCE='1f4f7c815eb39131afc53a27bc9ce2bac043e631',E7_JOURNAL='b92d9247c85ae1ee4a306cb94fbf889b7beab005b05046ea546cb1829d03e2c2';
const E7_CONSENT='68f0a034bc994d71cb9655f469559e6470d2a72a69ec75800791eba4ef79c432',E7_LOCK='02c09a1808438a822ad8868485b23c509a0658ead8c25fcf2809dfce10502bb0';
const E7_CHAIN='4750843ffd5f4b647cb4d7ae758a1520721020e54e15e46be75807db5ec71c6e';
function privateRead(file,size,max=size){
 const s=fs.lstatSync(file);need(s.isFile()&&!s.isSymbolicLink()&&s.size<=max&&(size===null||s.size===size)&&(s.mode&0o077)===0&&(!process.getuid||s.uid===process.getuid()),'E8_PRIVATE_FILE');
 const b=fs.readFileSync(file,{flag:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW});need(b.length===s.size,'E8_PRIVATE_FILE');return b;
}
async function fileHash(file,size,expected){
 const s=fs.lstatSync(file);need(s.isFile()&&!s.isSymbolicLink()&&s.size===size,'E8_SOURCE_SIZE');const h=crypto.createHash('sha256');let n=0;
 for await(const b of fs.createReadStream(file,{flags:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW})){n+=b.length;need(n<=size,'E8_SOURCE_SIZE');h.update(b)}
 need(n===size&&h.digest('hex')===expected,'E8_SOURCE_HASH');
}
const ref=f=>({seq:f.seq,rawSha256:f.rawSha256,compressedSha256:f.compressedSha256});
const addr=x=>'0x'+x.slice(-40);
function deriveFlow(row,rec,trace){
 const logs=rec.logs.filter(l=>l.topics.length===3&&l.topics[0]===TRANSFER&&/^0x[0-9a-f]{64}$/.test(l.data));
 const inLogs=logs.filter(l=>l.address===row.quoteContractAddress&&addr(l.topics[2])===row.poolAddress&&BigInt(l.data).toString()===row.poolInputAmountRaw);
 const outLogs=logs.filter(l=>l.address===row.targetContractAddress&&addr(l.topics[1])===row.poolAddress&&addr(l.topics[2])===row.traceRootFrom&&BigInt(l.data).toString()===row.targetAmountRaw);
 need(inLogs.length===1&&outLogs.length===1,'E8_TRANSFER_RECEIPT');
 function links(l){
  const found=[];for(const [k,t] of trace.entries()){
   if(t.trace_type!=='call'||t.call_type!=='call'||t.to_address!==l.address)continue;
   const x=t.input||'';let from,to,amount;
   if(x.startsWith('0xa9059cbb')&&x.length===138){from=t.from_address;to=addr(x.slice(10,74));amount=BigInt('0x'+x.slice(74))}
   else if(x.startsWith('0x23b872dd')&&x.length===202){from=addr(x.slice(10,74));to=addr(x.slice(74,138));amount=BigInt('0x'+x.slice(138))}
   else continue;
   if(from===addr(l.topics[1])&&to===addr(l.topics[2])&&amount===BigInt(l.data))found.push(JSON.parse(k))
  }return found;
 }
 const a=links(inLogs[0]),b=links(outLogs[0]);need(a.length===1&&b.length===1&&eq(a[0],row.tracePathInput)&&eq(b[0],row.tracePathOutput),'E8_TRACE_TRANSFER_LINK');
 let n=0;while(n<Math.min(a[0].length,b[0].length)&&a[0][n]===b[0][n])n++;
 need(n>0&&eq(a[0].slice(0,n),row.commonSubtree),'E8_COMMON_SUBTREE');
}
async function archiveAndTrace(p,paths){
 await fileHash(paths.zip,38479287,M.E4);
 const {p:cap,reader}=R.openCapture(paths.extracted),m=reader.manifest;
 need(cap.manifestDigest===E4_MANIFEST&&m.manifestDigest===E4_FRAME&&m.frameChainDigest==='aa83e9128245ecd84364cb014561a8d2d075f927437fa84051cb51499fb224e7'&&m.frames.length===1756&&cap.sourceSha==='9da0ff915ccfc8b57fb00abe57f783294f93e592','E8_ARCHIVE_MANIFEST');
 const selected=new Map(p.rows.map(r=>[r.transactionHash,r])),pools=new Map(),swaps=new Map(),headers=new Map(),receipts=new Map(),wantedBlocks=new Set(p.rows.flatMap(r=>[r.blockNumber,r.blockNumber-1]));let frames=0;
 for await(const x of reader.frames()){
  frames++;need(x.outcome==='success'&&x.httpStatus===200,'E8_ARCHIVE_FRAME');const f=ref(m.frames[x.seq-1]);
  if(x.method==='eth_getLogs'){
   const topic=x.params[0].topics[0],ver=[E.TOPIC.v2Created,E.TOPIC.v2Swap].includes(topic)?'v2':'v3';
   for(const raw of x.result){const log=E.normalizedLog(raw);
    if([E.TOPIC.v2Created,E.TOPIC.v3Created].includes(topic)){const pool=E.poolFrom(log,ver);need(!pools.has(pool.poolAddress),'E8_POOL_DUPLICATE');pools.set(pool.poolAddress,{pool,log,f});}
    else {const r=selected.get(log.transactionHash);if(r&&r.logIndex===log.logIndex){need(!swaps.has(r.transactionHash),'E8_SWAP_DUPLICATE');const pool=pools.get(log.address);need(pool,'E8_POOL_UNKNOWN');E.swapFrom(log,pool.pool);swaps.set(r.transactionHash,{log,f});}}
   }
  }else if(x.method==='eth_getBlockByNumber'&&x.role==='primary'&&x.params[0]!=='finalized'){
   const n=Number(BigInt(x.params[0]));if(wantedBlocks.has(n)){const h=E.header(x.result,n);need(!headers.has(n),'E8_HEADER_DUPLICATE');headers.set(n,{h,f,timestamp:Number(BigInt(x.result.timestamp))})}
  }else if(x.method==='eth_getBlockReceipts'){
   const n=Number(BigInt(x.params[0]));if(!p.rows.some(r=>r.blockNumber===n))continue;
   const h=headers.get(n);need(h&&x.role==='independent','E8_RECEIPT_SOURCE');
   for(const rec of E.blockReceipts(x.result,h.h)){if(selected.has(rec.transactionHash)){need(!receipts.has(rec.transactionHash)&&rec.status==='0x1','E8_RECEIPT_STATUS');receipts.set(rec.transactionHash,{rec,f})}}
  }
 }
 need(frames===1756&&pools.size===48&&swaps.size===48&&receipts.size===48&&headers.size===wantedBlocks.size,'E8_ARCHIVE_COVERAGE');
 for(const r of p.rows){
  const h=headers.get(r.blockNumber),par=headers.get(r.blockNumber-1),s=swaps.get(r.transactionHash),rec=receipts.get(r.transactionHash),pool=pools.get(r.poolAddress),e=r.evidence;
  need(h.h.hash===r.blockHash&&h.h.parentHash===r.parentHash&&par.h.hash===r.parentHash&&par.f.seq===r.parentHeaderFrame&&h.h.transactions[r.transactionIndex]===r.transactionHash&&eq(h.f,e.primaryHeaderFrame)&&eq(s.f,e.rootFrame)&&eq(rec.f,e.independentBulkFrame)&&F.digest(s.log)===e.rootLogDigest&&F.digest(rec.rec)===e.normalizedReceiptDigest&&rec.rec.logs.length===e.receiptLogCount&&rec.rec.logs.some(l=>eq(l,s.log))&&pool.pool.creationBlock===r.factoryCreationBlock&&pool.pool.creationBlockHash===r.factoryCreationBlockHash&&pool.pool.protocolVersion===r.protocolVersion&&pool.pool.token0===r.token0&&pool.pool.token1===r.token1&&pool.f.seq===r.factoryFrame&&F.digest(pool.log)===r.factoryCreationLogDigest,'E8_ARCHIVE_ROW_ANCHOR');
 }
 const st=fs.lstatSync(paths.trace);need(st.isFile()&&!st.isSymbolicLink()&&st.size===83945632,'E8_TRACE_SIZE');
 const input=fs.createReadStream(paths.trace,{flags:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW}),hash=crypto.createHash('sha256');let bytes=0,count=0;
 input.on('data',b=>{bytes+=b.length;hash.update(b)});const traces=new Map(p.rows.map(r=>[r.transactionHash,new Map()])),seen=new Set();
 for await(const line of readline.createInterface({input,crlfDelay:Infinity})){
  need(Buffer.byteLength(line)<=32*1024*1024&&line.length>0&&++count<=104533,'E8_TRACE_ROW_LIMIT');const t=JSON.parse(line);seen.add(t.transaction_hash);const r=selected.get(t.transaction_hash);if(!r)continue;
  const ts=Date.parse(t.block_timestamp.replace(' UTC','Z'));
  need(Number(t.block_number)===r.blockNumber&&t.block_hash===r.blockHash&&Number(t.transaction_index)===r.transactionIndex&&ts/1000===headers.get(r.blockNumber).timestamp&&!t.error&&t.trace_type==='call'&&['call','delegatecall','staticcall','callcode'].includes(t.call_type)&&Array.isArray(t.trace_address),'E8_TRACE_ROW_ANCHOR');
  const a=t.trace_address.map(Number);need(a.every(M.int)&&a.length<=128&&traces.get(r.transactionHash).size<r.traceRows,'E8_TRACE_PATH');
  const k=JSON.stringify(a);need(!traces.get(r.transactionHash).has(k),'E8_TRACE_DUPLICATE');traces.get(r.transactionHash).set(k,t);
 }
 need(bytes===83945632&&hash.digest('hex')===M.E6&&count===104533&&seen.size===7035,'E8_TRACE_HASH_OR_COVERAGE');
 for(const r of p.rows){
  const t=traces.get(r.transactionHash),root=t.get('[]');need(t.size===r.traceRows&&root&&root.call_type==='call'&&root.from_address===r.traceRootFrom&&root.to_address===r.traceRootTo&&root.value_wei===r.grossReportedWei&&/^0x(?:[0-9a-f]{2})*$/.test(root.input)&&sha(Buffer.from(root.input.slice(2),'hex'))===r.traceInputSha256&&root.input.slice(0,10)===r.traceSelector,'E8_TRACE_ROOT');
  const children=new Map();for(const k of t.keys()){const a=JSON.parse(k);if(a.length){const par=JSON.stringify(a.slice(0,-1));need(t.has(par),'E8_TRACE_PARENT');if(!children.has(par))children.set(par,[]);children.get(par).push(a.at(-1));}}
  for(const [k,x] of t){const a=(children.get(k)||[]).sort((a,b)=>a-b);need(a.length===Number(x.subtrace_count)&&a.every((v,i)=>v===i),'E8_TRACE_CHILDREN')}
  deriveFlow(r,receipts.get(r.transactionHash).rec,t);
 }
 return {archiveFramesVerified:1756,archivedRowsVerified:48,traceRowsVerified:104533,traceTransactionsVerified:7035,traceRootsVerified:48,parentHeadersVerified:new Set(p.rows.map(r=>r.parentHash)).size,actualLiveCalls:0};
}
function verifyPriorE7(p,dir){
 L.secureDir(dir);L.secureDir(path.join(dir,'results'));const raw=L.secureDir(path.join(dir,'results','raw-private'));
 const b=privateRead(path.join(dir,'results','capability-result.json'),98769),j=privateRead(path.join(dir,'results','attempt-journal.jsonl'),96282);
 need(sha(b)===M.E7RESULT&&sha(j)===E7_JOURNAL,'E8_E7_SANITIZED_HASH');
 const r=G.strictJson(b);need(r.sourceSha===E7_SOURCE&&r.localApproval.consentSha256===E7_CONSENT&&r.localApproval.lockSha256===E7_LOCK&&r.frameChainDigest===E7_CHAIN,'E8_E7_CONSENT_LINEAGE');
 L.readConsent(dir,E7_SOURCE,E7_CONSENT);need(sha(privateRead(path.join(dir,L.LOCK),null,65536))===E7_LOCK,'E8_E7_LOCK_HASH');
 const seal=G.verifyPrivateCapture(raw,r);need(seal.framesVerified===100&&seal.rawBytesVerified===50704&&seal.finalFrameChainDigest===E7_CHAIN,'E8_E7_RAW_SEAL');
 let first=null,i=0;
 for(const q of D.requests()){
  const f=r.frames[q.request.id-1],rawBody=privateRead(path.join(raw,String(q.request.id).padStart(3,'0')+'.bin'),f.bodyBytes);
  need(sha(rawBody)===f.bodySha256,'E8_E7_RAW_HASH');const body=G.strictJson(rawBody);need(body.jsonrpc==='2.0'&&body.id===q.request.id&&Object.hasOwn(body,'result')&&!Object.hasOwn(body,'error'),'E8_E7_RESPONSE');
  const n=D.normalize(q,body.result,D.P.rows[q.rank-1]);if(q.role==='primary')first=n;
  else {need(first&&eq(first.canonical,n.canonical)&&eq(n.safe,r.pairs[i].safe),'E8_E7_NORMALIZATION');i++;first=null;}
 }
 need(i===50&&first===null,'E8_E7_PAIR_COUNT');
 return {reused:M.projectReuse(p,r),priorE7RawFramesReverified:100,priorE7PairsReverified:50,priorE7FrameChainDigest:E7_CHAIN};
}
function verifyAcceptanceLineage(){
 const exact=[['e7-holdout-driver-review/owner-accepted-six-scoped-receipt.json','a237f03d7b7e30c5b0a6e4ea61f03a097a03feff532ad670331c09e3c8dd7d28'],['e5i-exploratory-trace/owner-accepted-receipt.json','9412dbef93b3de226be27605a3fbeecb8ba4731d6cd62acd23658d6a4f699412']];
 for(const [f,d] of exact)need(sha(fs.readFileSync(path.join(ROOT,f)))===d,'E8_OWNER_ACCEPTANCE_LINEAGE');
}
module.exports={privateRead,fileHash,archiveAndTrace,verifyPriorE7,verifyAcceptanceLineage};
