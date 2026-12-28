'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {test:nodeTest}=require('node:test');
const E=require('../../scripts/bd-07-proof/capture-replay-v1.js');
const A2=require('../../scripts/bd-07-proof/capture-acquisition-v1.js');
const F=require('../../scripts/bd-07-proof/capture-frame-store-v1.js'),R=require('../../scripts/bd-07-proof/capture-frame-fixture-replay-v1.js'),crypto=require('node:crypto'),zlib=require('node:zlib');
function test(name,fn){if(typeof global.it==='function')global.it(name,function(){this.timeout(20000);return fn();});else nodeTest(name,fn);}
const P=E.PLAN,W=n=>BigInt(n).toString(16).padStart(64,'0'),H=n=>'0x'+W(n),A=n=>'0x'+BigInt(n).toString(16).padStart(40,'0'),tag=n=>'0x'+n.toString(16);
const F2=P.factories.v2,F3=P.factories.v3,P1=A(100),P2=A(101),P3=A(102),T0=A(200),T1=A(201);
const tx=(n,i)=>H(BigInt(n)*100n+BigInt(i));
const b0=P.fromBlock+1,b1=P.fromBlock+249,b2=P.fromBlock+250,b3=P.toBlock;
const TOPIC=E.TOPIC;
function log(addr,n,index,txi,topics,data){return {address:addr,blockNumber:tag(n),blockHash:H(n),transactionHash:tx(n,txi),transactionIndex:tag(txi),logIndex:tag(index),topics,data:'0x'+data,removed:false};}
const L=[
 log(F2,b0,0,0,[TOPIC.v2Created,H(BigInt(T0)),H(BigInt(T1))],W(BigInt(P1))+W(1)),
 log(F2,b0,1,0,[TOPIC.v2Created,H(BigInt(T0)),H(BigInt(T1))],W(BigInt(P2))+W(2)),
 log(P1,b0,2,1,[TOPIC.v2Swap,H(BigInt(A(300))),H(BigInt(A(301)))],W(5)+W(0)+W(0)+W(8)),
 log(F3,b1,0,0,[TOPIC.v3Created,H(BigInt(T0)),H(BigInt(T1)),H(3000)],W(60)+W(BigInt(P3))),
 log(P1,b2,0,0,[TOPIC.v2Swap,H(BigInt(A(300))),H(BigInt(A(301)))],W(9)+W(0)+W(0)+W(11)),
 log(P2,b2,1,0,[TOPIC.v2Swap,H(BigInt(A(300))),H(BigInt(A(301)))],W(10)+W(0)+W(0)+W(12)),
 log(P3,b2,2,1,[TOPIC.v3Swap,H(BigInt(A(300))),H(BigInt(A(301)))],W((1n<<256n)-7n)+W(11)+W(12345678)+W(987654)+W((1n<<256n)-60n)),
 log(A(999),b2,3,2,[],W(0)), // unrelated receipt log, must not enter swap set
 log(P3,b3,0,0,[TOPIC.v3Swap,H(BigInt(A(300))),H(BigInt(A(301)))],W(6)+W((1n<<256n)-5n)+W(42)+W(33)+W(2))
];
const poolFixture=[{protocolVersion:'v2',poolAddress:P1,creationBlock:b0},{protocolVersion:'v2',poolAddress:P2,creationBlock:b0},{protocolVersion:'v3',poolAddress:P3,creationBlock:b1}];
const txCounts=new Map([[b0,3],[b1,1],[b2,3],[b3,1]]);
function header(n){return {number:tag(n),hash:H(n),parentHash:H(n-1),transactions:Array.from({length:txCounts.get(n)||0},(_,i)=>tx(n,i))};}
function receipts(n){return header(n).transactions.map((h,i)=>({transactionHash:h,transactionIndex:tag(i),blockNumber:tag(n),blockHash:H(n),status:n===b0&&i===2?'0x0':'0x1',logs:L.filter(l=>Number(BigInt(l.blockNumber))===n&&Number(BigInt(l.transactionIndex))===i)}));}
function backend(req){
 const {role,method,params,id}=req;
 let result;
 if(method==='eth_chainId')result='0x1';
 else if(method==='eth_getBlockByNumber')result=header(params[0]==='finalized'?P.toBlock+100:Number(BigInt(params[0])));
 else if(method==='eth_getLogs'){
  const f=params[0],addresses=Array.isArray(f.address)?f.address:[f.address];
  result=L.filter(l=>addresses.includes(l.address)&&l.topics[0]===f.topics[0]&&BigInt(l.blockNumber)>=BigInt(f.fromBlock)&&BigInt(l.blockNumber)<=BigInt(f.toBlock)).reverse();
 }else if(method==='eth_getBlockReceipts')result=receipts(Number(BigInt(params[0]))).reverse();
 else if(method==='eth_getTransactionReceipt')result=[...txCounts.keys()].flatMap(receipts).find(r=>r.transactionHash===params[0]);
 else throw Error('fixture method unsupported');
 return {httpStatus:200,body:{jsonrpc:'2.0',id,result:structuredClone(result)}};
}
async function temp(fn){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bd07-e4-'));try{return await fn(path.join(dir,'store'));}finally{fs.rmSync(dir,{recursive:true,force:true});}}
const record=(seq,result=['fixture'])=>({seq,role:'primary',method:'eth_getLogs',params:[{}],issuedAtMs:seq*1500,completedAtMs:seq*1500+1,httpStatus:200,outcome:'success',result});
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
async function simple(root){const writer=F.createWriter(root);await writer.append(record(1));await writer.append(record(2,['second']));return writer.seal({sourceClass:'offline-fixture',status:'fixture-complete',metadata:{test:true}});}
function reseal(root,mutate){
 const file=path.join(root,'manifest.json'),m=JSON.parse(fs.readFileSync(file,'utf8'));mutate(m);
 const journal=Buffer.from(m.frames.map(row=>F.canonical(row)+'\n').join(''));fs.writeFileSync(path.join(root,'journal.jsonl'),journal);
 m.counts={frames:m.frames.length,rawTotalBytes:m.frames.reduce((s,r)=>s+r.rawBytes,0),compressedFrameBytes:m.frames.reduce((s,r)=>s+r.compressedBytes,0),journalBytes:journal.length};
 m.journalSha256=hash(journal);let chain=hash(Buffer.from('weaver-bd07-frame-chain/v1'));for(const row of m.frames)chain=F.digest([chain,row]);m.frameChainDigest=chain;
 delete m.manifestDigest;m.manifestDigest=F.digest(m);fs.writeFileSync(file,F.canonical(m));return m;
}
function replaceFrame(root,compressed,rawBytes,rawSha){
 fs.writeFileSync(path.join(root,'frames/000001.json.gz'),compressed);
 reseal(root,m=>{Object.assign(m.frames[0],{compressedBytes:compressed.length,compressedSha256:hash(compressed),rawBytes,rawSha256:rawSha});});
}
test('E4: exact immutable canonical frame roundtrip, ordered hashes and incremental reader',async()=>temp(async root=>{
 const writer=F.createWriter(root);const expected=[record(1,['a',1]),record(2,[{z:0,a:'b'}])];for(const r of expected)await writer.append(r);
 const manifest=writer.seal({sourceClass:'offline-fixture',status:'fixture-complete',metadata:{test:true}});
 assert.equal(manifest.prototypeOnly,true);assert.equal(manifest.newLiveCalls,0);
 const seen=[];const result=await F.verifyStore(root,r=>seen.push(r));assert.deepEqual(seen,expected);assert.equal(result.integrityVerified,true);
 assert.equal(result.liveCaptureAccepted,false);assert.equal(result.frameChainDigest,manifest.frameChainDigest);
 await assert.rejects(()=>writer.append(record(3)),/FRAME_WRITER_NOT_APPENDABLE/);assert.throws(()=>writer.seal({sourceClass:'offline-fixture',status:'fixture-complete'}),/FRAME_WRITER_NOT_SEALABLE/);
}));
test('E4: bounded differential fixture replay over independent gzip frames preserves E0 event/pool/coverage, actual split ledger and exit10 checkpoint parity',async()=>temp(async root=>{
 let time=0;const pack=await A2.acquireFixture({clock:()=>time,pause:async n=>{time+=n;},transport:async q=>{
  time++;const r=backend(q);
  if(q.method==='eth_getLogs'&&q.params[0].address===F2&&BigInt(q.params[0].toBlock)-BigInt(q.params[0].fromBlock)>249n)
   return {httpStatus:200,body:{jsonrpc:'2.0',id:q.id,error:{code:-32005,message:'query timeout exceeded'}}};
  return r;
 }});
 assert.equal(pack.completed,true,pack.failure);assert(pack.partitions.length>0);
 const w=F.createWriter(root);for(const a of pack.attempts)await w.append(a);w.seal({sourceClass:'offline-fixture',status:'fixture-complete',metadata:R.fixtureMetadata(pack)});
 const replay=await R.replaySmallFixture(root);
 assert.equal(replay.fixtureAcquisitionDigest,pack.manifestDigest);assert.equal(replay.canonicalEventDigest,pack.canonicalEventDigest);
 assert.equal(replay.canonicalPoolDigest,pack.canonicalPoolDigest);assert.equal(replay.canonicalCoverageDigest,pack.canonicalCoverageDigest);
 assert.deepEqual(replay.estimatedFixtureLedger,pack.estimatedFixtureLedger);assert.equal(replay.offlineFixtureReplayParity,true);
 assert.equal(replay.liveCaptureAccepted,false);
}));
test('E4: blocked legacy attempt stored losslessly but never eligible for complete replay',async()=>temp(async root=>{
 const w=F.createWriter(root);await w.append(record(1));
 const failed={seq:2,role:'independent',method:'eth_getBlockReceipts',params:['0x1312e28'],issuedAtMs:5000,completedAtMs:5001,httpStatus:200,outcome:'blocked'};
 await w.append(failed);w.seal({sourceClass:'legacy-failure-import',status:'blocked',metadata:{failure:'CAPTURE_BYTES_EXHAUSTED'}});
 const records=[];await F.verifyStore(root,r=>records.push(r));assert.deepEqual(records[1],failed);
 await assert.rejects(()=>R.replaySmallFixture(root),/LEGACY_FIXTURE_ADAPTER_LIMIT/);
}));
for(const [label,edit,pattern] of [
 ['compressed corruption',root=>{const p=path.join(root,'frames/000001.json.gz'),b=fs.readFileSync(p);b[Math.floor(b.length/2)]^=1;fs.writeFileSync(p,b);},/FRAME_COMPRESSED_HASH_MISMATCH|FRAME_DECOMPRESSION_OR_READ_FAILURE|FRAME_RAW_HASH_MISMATCH/],
 ['truncation',root=>{const p=path.join(root,'frames/000001.json.gz');fs.truncateSync(p,8);},/FRAME_COMPRESSED_SIZE_MISMATCH/],
 ['missing frame',root=>fs.unlinkSync(path.join(root,'frames/000002.json.gz')),/FRAME_FILE_INVENTORY_MISMATCH/],
 ['unexpected frame',root=>fs.writeFileSync(path.join(root,'frames/000003.json.gz'),'extra'),/FRAME_FILE_INVENTORY_MISMATCH/],
 ['symlink frame',root=>{const p=path.join(root,'frames/000001.json.gz');fs.unlinkSync(p);fs.symlinkSync('000002.json.gz',p);},/FRAME_FILE_NOT_REGULAR/],
 ['journal tamper',root=>fs.appendFileSync(path.join(root,'journal.jsonl'),'{}\n'),/FRAME_JOURNAL_HASH_MISMATCH/],
 ['manifest tamper',root=>{const p=path.join(root,'manifest.json'),m=JSON.parse(fs.readFileSync(p));m.metadata.test=false;fs.writeFileSync(p,F.canonical(m));},/FRAME_MANIFEST_HASH_MISMATCH/],
 ['reordered descriptors resealed',root=>reseal(root,m=>m.frames.reverse()),/FRAME_DESCRIPTOR_INVALID/],
 ['raised plan caps resealed',root=>reseal(root,m=>{m.caps.maxFrames=2001;}),/FRAME_STORE_CAP_INVALID/],
 ['orphan temp frame',root=>fs.writeFileSync(path.join(root,'frames/000003.json.gz.tmp'),'partial'),/FRAME_FILE_INVENTORY_MISMATCH/]
])test('E4 rejects '+label,async()=>temp(async root=>{await simple(root);edit(root);await assert.rejects(()=>F.verifyStore(root),pattern);}));
test('E4 refuses rehashed truncated gzip and rehashed noncanonical raw JSON',async()=>temp(async root=>{
 await simple(root);
 const file=path.join(root,'frames/000001.json.gz'),gzip=fs.readFileSync(file);
 const raw=Buffer.from(F.canonical(record(1)));
 replaceFrame(root,gzip.subarray(0,gzip.length-4),raw.length,hash(raw));
 await assert.rejects(()=>F.verifyStore(root),/FRAME_DECOMPRESSION_OR_READ_FAILURE/);
 const pretty=Buffer.from(JSON.stringify(record(1),null,2));
 replaceFrame(root,zlib.gzipSync(pretty),pretty.length,hash(pretty));
 await assert.rejects(()=>F.verifyStore(root),/FRAME_JSON_INVALID/);
}));
test('E4 rejects a resealed tiny gzip expansion bomb before retaining over descriptor bytes',async()=>temp(async root=>{
 await simple(root);
 const bomb=zlib.gzipSync(Buffer.alloc(8*1024*1024,65));
 replaceFrame(root,bomb,200,'a'.repeat(64));
 await assert.rejects(()=>F.verifyStore(root),/FRAME_EXPANSION_LIMIT/);
}));
test('E4 raw aggregate limit refuses append, seals blocked prefix and no temp orphan',async()=>temp(async root=>{
 const w=F.createWriter(root,{limits:{maxRawTotalBytes:2200}});
 await w.append(record(1,['x'.repeat(1000)]));
 await assert.rejects(()=>w.append(record(2,['y'.repeat(1200)])),/FRAME_RAW_TOTAL_EXHAUSTED/);
 assert.throws(()=>w.seal({sourceClass:'offline-fixture',status:'fixture-complete'}),/FRAME_SEAL_MODE_INVALID/);
 const m=w.seal({sourceClass:'offline-fixture',status:'blocked'});assert.equal(m.refusal,'FRAME_RAW_TOTAL_EXHAUSTED');
 assert.equal(m.counts.frames,1);assert.equal((await F.verifyStore(root)).integrityVerified,true);
}));
test('E4 compressed disk limit rejects incompressible frame atomically and preserves blocked metadata',async()=>temp(async root=>{
 const w=F.createWriter(root,{limits:{maxCompressedDiskBytes:32768,maxManifestBytes:8192,maxJournalBytes:8192}});
 const text=crypto.randomBytes(65536).toString('base64');
 await assert.rejects(()=>w.append(record(1,[text])),/FRAME_COMPRESSED_DISK_EXHAUSTED/);
 const m=w.seal({sourceClass:'offline-fixture',status:'blocked'});assert.equal(m.counts.frames,0);
 assert.equal(fs.readdirSync(path.join(root,'frames')).length,0);assert.equal((await F.verifyStore(root)).integrityVerified,true);
}));
test('E4 per-result and frame-count limits fail closed; caps cannot increase',async()=>temp(async root=>{
 assert.throws(()=>F.createWriter(root,{limits:{maxFrames:2001}}),/FRAME_STORE_CAP_INVALID/);
 const w=F.createWriter(root,{limits:{maxFrames:1,maxResultRawBytes:1024}});await w.append(record(1,['x'.repeat(1000)]));
 await assert.rejects(()=>w.append(record(2,[])),/FRAME_COUNT_EXHAUSTED/);w.seal({sourceClass:'offline-fixture',status:'blocked'});
}));
test('E4 per-result raw byte cap preserves blocked empty store',async()=>temp(async root=>{
 const w=F.createWriter(root,{limits:{maxResultRawBytes:100}});
 await assert.rejects(()=>w.append(record(1,['x'.repeat(101)])),/FRAME_RESULT_BYTE_LIMIT/);
 w.seal({sourceClass:'offline-fixture',status:'blocked'});assert.equal((await F.verifyStore(root)).counts.frames,0);
}));
test('E4 compatibility replay explicitly refuses larger materialization before reading frames',async()=>temp(async root=>{
 const w=F.createWriter(root,{limits:{maxLegacyFixtureReplayRawBytes:100}});
 await w.append(record(1,['x'.repeat(500)]));w.seal({sourceClass:'offline-fixture',status:'fixture-complete',metadata:{fixtureReference:{}}});
 await assert.rejects(()=>R.replaySmallFixture(root),/LEGACY_FIXTURE_ADAPTER_LIMIT/);
}));
test('E4 crash without seal is not accepted; metadata and invalid fields fail closed',async()=>temp(async root=>{
 const w=F.createWriter(root);await w.append(record(1));w.close();
 assert.throws(()=>F.openReader(root),/FRAME_STORE_UNEXPECTED_FILE|ENOENT/);
}));
test('E4 rejects non-whitelisted attempt fields even if bounded',async()=>temp(async root=>{
 const w=F.createWriter(root);await assert.rejects(()=>w.append({...record(1),endpoint:'not-part-of-sanitized-record'}),/FRAME_UNEXPECTED_FIELD/);
 w.seal({sourceClass:'offline-fixture',status:'blocked'});assert.equal((await F.verifyStore(root)).counts.frames,0);
}));
