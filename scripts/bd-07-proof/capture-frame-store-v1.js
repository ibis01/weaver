'use strict';
// E4 offline prototype. Lossless bounded independently compressed attempt
// frames and incremental integrity verification. No network transport or
// production capture integration. A future semantic streaming reducer must
// consume frames one at a time instead of assembling an E3 JSON transcript.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {Readable,Transform,Writable}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const E=require('./capture-replay-v1');
const BASE=path.resolve(__dirname,'../../docs/bd-07-proof');
const PLAN_SHA='596f1b1850727cea31a411d39811898ec0cf5760dc229fba65aa6c1d554d9d40';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const failure=code=>Object.assign(new Error(code),{code});
const demand=(ok,code)=>{if(!ok)throw failure(code);};
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const int=x=>Number.isSafeInteger(x)&&x>=0;
const HASH=/^[0-9a-f]{64}$/;
const PLAN_BYTES=fs.readFileSync(path.join(BASE,'capture-frame-store-plan-v1.json'));
demand(sha(PLAN_BYTES)===PLAN_SHA,'FRAME_STORE_PLAN_MISMATCH');
const P=JSON.parse(PLAN_BYTES),CAP=Object.freeze({...P.caps});
demand(P.status==='offline-prototype-only'&&P.logicalRequestCeiling===E.PLAN.requestCeiling&&P.estimatedInfuraCreditCeiling===E.PLAN.primary.estimatedCreditCeiling&&
 P.estimatedAlchemyBillingCuCeiling===E.PLAN.independent.estimatedBillingCuCeiling&&P.estimatedAlchemyThroughputCuCeiling===E.PLAN.independent.estimatedThroughputCuCeiling&&P.paidBudgetUsd===0&&
 P.caps.maxFrames===P.logicalRequestCeiling&&P.caps.maxResultRawBytes===16*1024*1024&&P.codec==='independent-gzip-level6'&&P.scope.chainId===1&&P.scope.fromBlock===E.PLAN.fromBlock&&P.scope.toBlock===E.PLAN.toBlock,
 'FRAME_STORE_PLAN_MISMATCH');
demand(sha(fs.readFileSync(path.join(BASE,'capture-live-plan-v1.json')))===P.e3PlanSha256,'FRAME_STORE_PARENT_PLAN_MISMATCH');
const diagnostic=JSON.parse(fs.readFileSync(path.join(BASE,'e3-failure-evidence/run-52165337157-summary.json'),'utf8'));
demand(diagnostic.artifactZipSha256===P.blockedE3ArtifactZipSha256&&diagnostic.captureManifestFileSha256===P.blockedE3CaptureManifestSha256&&diagnostic.status==='blocked','FRAME_STORE_FAILURE_LINEAGE_MISMATCH');
function canonical(v){
 if(v===null||typeof v==='boolean'||typeof v==='string'||Number.isSafeInteger(v))return JSON.stringify(v);
 if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
 demand(obj(v),'NON_CANONICAL_FRAME_JSON');
 return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
}
const digest=v=>sha(Buffer.from(canonical(v),'utf8'));
function limits(requested={}){
 demand(obj(requested)&&Object.keys(requested).every(k=>Object.hasOwn(CAP,k)),'FRAME_STORE_CAP_INVALID');
 const c={...CAP,...requested};
 demand(Object.keys(CAP).every(k=>int(c[k])&&c[k]>0&&c[k]<=CAP[k])&&
  c.maxFrameRawBytes>=c.maxResultRawBytes&&c.maxCompressedDiskBytes>c.maxManifestBytes+c.maxJournalBytes,'FRAME_STORE_CAP_INVALID');
 return Object.freeze(c);
}
const frameDiskCeiling=c=>c.maxCompressedDiskBytes-c.maxManifestBytes-c.maxJournalBytes;
const nameFor=n=>'frames/'+String(n).padStart(6,'0')+'.json.gz';
const OUTCOMES=new Set(['success','blocked','TRANSPORT_FAILURE','RATE_LIMITED','PAYMENT_REQUIRED','AUTH_REFUSED','HTTP_PROVIDER_FAILURE','QUERY_DURATION_LIMIT','QUERY_RESULT_LIMIT',
 'QUERY_RESULT_CAP','RPC_PROVIDER_ERROR','WALL_TIME_EXHAUSTED','RPC_TIMEOUT','NETWORK_OR_REDIRECT_FAILURE','RESPONSE_TOO_LARGE','NON_JSON_RESPONSE','RPC_ENVELOPE_INVALID','RPC_RESULT_INVALID','RPC_REQUEST_NOT_ALLOWED','ENDPOINT_INVALID','INVALID_RPC_ERROR','CAPTURE_BYTES_EXHAUSTED']);
function validateRecord(r,n,c){
 demand(obj(r)&&r.seq===n&&int(n)&&n>=1&&n<=c.maxFrames&&['primary','independent'].includes(r.role)&&
  Object.hasOwn(E.PLAN[r.role].methods,r.method)&&Array.isArray(r.params)&&int(r.issuedAtMs)&&
  (r.completedAtMs===null||(int(r.completedAtMs)&&r.completedAtMs>=r.issuedAtMs))&&
  (r.httpStatus===null||(int(r.httpStatus)&&r.httpStatus>=100&&r.httpStatus<=599))&&OUTCOMES.has(r.outcome),'FRAME_RECORD_INVALID');
 const allowed=new Set(['seq','role','method','params','issuedAtMs','completedAtMs','httpStatus','outcome','result','rpcErrorCode','retryAfterPresent','resultCount','resultDigest']);
 demand(Object.keys(r).every(k=>allowed.has(k)),'FRAME_UNEXPECTED_FIELD');
 if(Object.hasOwn(r,'rpcErrorCode'))demand(Number.isSafeInteger(r.rpcErrorCode),'FRAME_RPC_CODE_INVALID');
 if(Object.hasOwn(r,'retryAfterPresent'))demand(typeof r.retryAfterPresent==='boolean','FRAME_HTTP_METADATA_INVALID');
 if(r.outcome==='success'||r.outcome==='QUERY_RESULT_CAP'){
  demand(r.httpStatus===200&&r.completedAtMs!==null&&Object.hasOwn(r,'result'),'FRAME_RESULT_MISSING');
  const bytes=Buffer.byteLength(canonical(r.result));demand(bytes<=c.maxResultRawBytes,'FRAME_RESULT_BYTE_LIMIT');
  if(r.outcome==='QUERY_RESULT_CAP')demand(Array.isArray(r.result)&&r.resultCount===r.result.length&&HASH.test(r.resultDigest||'')&&digest(r.result)===r.resultDigest,'FRAME_CAP_RESULT_MISMATCH');
  else demand(!Object.hasOwn(r,'resultCount')&&!Object.hasOwn(r,'resultDigest'),'FRAME_CAP_METADATA_INVALID');
 }else demand(!Object.hasOwn(r,'result')&&!Object.hasOwn(r,'resultCount')&&!Object.hasOwn(r,'resultDigest'),'FAILED_FRAME_WITH_RESULT');
}
function syncDir(dir){const fd=fs.openSync(dir,fs.constants.O_RDONLY);try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
function syncFile(file){const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
function statRegular(file){
 const s=fs.lstatSync(file);demand(s.isFile()&&!s.isSymbolicLink(),'FRAME_FILE_NOT_REGULAR');return s;
}
function statDir(dir){const s=fs.lstatSync(dir);demand(s.isDirectory()&&!s.isSymbolicLink(),'FRAME_DIRECTORY_INVALID');}
function readSmall(file,ceiling){
 const s=statRegular(file);demand(s.size<=ceiling,'FRAME_METADATA_LIMIT');
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const actual=fs.fstatSync(fd);demand(actual.isFile()&&actual.size===s.size,'FRAME_FILE_CHANGED');const b=Buffer.alloc(s.size);let offset=0;while(offset<b.length){const n=fs.readSync(fd,b,offset,b.length-offset,offset);demand(n>0,'FRAME_FILE_CHANGED');offset+=n;}
  const extra=Buffer.alloc(1);demand(fs.readSync(fd,extra,0,1,offset)===0,'FRAME_FILE_CHANGED');return b;}finally{fs.closeSync(fd);}
}
function atomic(file,data){
 const temp=file+'.tmp',fd=fs.openSync(temp,'wx',0o600);
 try{fs.writeFileSync(fd,data);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 fs.renameSync(temp,file);syncDir(path.dirname(file));
}
function parseCanonical(bytes,code='FRAME_JSON_INVALID'){
 let v;try{v=JSON.parse(bytes.toString('utf8'));}catch{throw failure(code);}
 demand(Buffer.byteLength(canonical(v),'utf8')===bytes.length&&digest(v)===sha(bytes),code);return v;
}
function descriptorChain(entries){
 // Ordered cryptographic commitment across independent gzip chunks.
 let chain=sha(Buffer.from('weaver-bd07-frame-chain/v1','utf8'));
 for(const row of entries)chain=digest([chain,row]);
 return chain;
}
function createWriter(root,options={}){
 const c=limits(options.limits??{}),guarded=options.format==='guarded';
 demand(options.format===undefined||guarded,'FRAME_STORE_FORMAT_INVALID');
 demand(!fs.existsSync(root),'FRAME_STORE_ALREADY_EXISTS');
 fs.mkdirSync(root,{mode:0o700});fs.mkdirSync(path.join(root,'frames'),{mode:0o700});
 const journalPath=path.join(root,'journal.jsonl'),journalFd=fs.openSync(journalPath,'wx',0o600);
 fs.fsyncSync(journalFd);syncDir(root);syncDir(path.dirname(root));
 let journalClosed=false,busy=false,sealed=false,refusal=null,poisoned=false,rawTotal=0,compressedTotal=0,journalBytes=0,committedLedger=E.budget();
 const entries=[];
 function closeJournal(){if(!journalClosed){fs.fsyncSync(journalFd);fs.closeSync(journalFd);journalClosed=true;}}
 async function append(record){
  demand(!busy&&!sealed&&!refusal&&!poisoned,'FRAME_WRITER_NOT_APPENDABLE');busy=true;
  let temp=null,renamed=false;
  try{
   const n=entries.length+1;demand(n<=c.maxFrames,'FRAME_COUNT_EXHAUSTED');validateRecord(record,n,c);
   const nextLedger=E.debit(committedLedger,record.role,[record.method]);
   const raw=Buffer.from(canonical(record),'utf8');
   demand(raw.length<=c.maxFrameRawBytes,'FRAME_RAW_BYTE_LIMIT');
   demand(rawTotal+raw.length<=c.maxRawTotalBytes,'FRAME_RAW_TOTAL_EXHAUSTED');
   const file=nameFor(n),dest=path.join(root,file);temp=dest+'.tmp';
   const compressedHash=crypto.createHash('sha256');let compressedBytes=0;
   const meter=new Transform({transform(chunk,encoding,cb){
    compressedBytes+=chunk.length;
    if(compressedBytes>c.maxFrameCompressedBytes)return cb(failure('FRAME_COMPRESSED_BYTE_LIMIT'));
    if(compressedTotal+compressedBytes>frameDiskCeiling(c))return cb(failure('FRAME_COMPRESSED_DISK_EXHAUSTED'));
    compressedHash.update(chunk);cb(null,chunk);
   }});
   await pipeline(Readable.from([raw]),zlib.createGzip({level:6}),meter,fs.createWriteStream(temp,{flags:'wx',mode:0o600}));
   syncFile(temp);
   demand(statRegular(temp).size===compressedBytes,'FRAME_WRITE_SIZE_MISMATCH');
   const row={seq:n,file,role:record.role,method:record.method,outcome:record.outcome,rawBytes:raw.length,compressedBytes,
    rawSha256:sha(raw),compressedSha256:compressedHash.digest('hex')};
   const line=Buffer.from(canonical(row)+'\n','utf8');
   demand(journalBytes+line.length<=c.maxJournalBytes,'FRAME_JOURNAL_LIMIT');
   // Chunk committed and fsync'd before its journal descriptor. Any crash
   // between them leaves an orphan file and cannot produce accepted seal.
   fs.renameSync(temp,dest);renamed=true;syncDir(path.dirname(dest));
   fs.writeFileSync(journalFd,line);fs.fsyncSync(journalFd);
   entries.push(row);journalBytes+=line.length;rawTotal+=raw.length;compressedTotal+=compressedBytes;committedLedger=nextLedger;
   return {...row};
  }catch(error){
   if(temp&&!renamed){try{fs.unlinkSync(temp);}catch(e){if(e.code!=='ENOENT')poisoned=true;}}
   if(renamed)poisoned=true;
   refusal=typeof error?.code==='string'&&error.code.startsWith('FRAME_')?error.code:'FRAME_WRITE_FAILURE';
   throw failure(refusal);
  }finally{busy=false;}
 }
 function preflight(){
  demand(!busy&&!sealed&&!refusal&&!poisoned,'FRAME_WRITER_NOT_APPENDABLE');
  demand(entries.length<c.maxFrames,'FRAME_COUNT_EXHAUSTED');
  demand(rawTotal+c.maxFrameRawBytes<=c.maxRawTotalBytes,'FRAME_RAW_TOTAL_EXHAUSTED');
  demand(compressedTotal+c.maxFrameCompressedBytes<=frameDiskCeiling(c),'FRAME_COMPRESSED_DISK_EXHAUSTED');
  demand(journalBytes+1024<=c.maxJournalBytes,'FRAME_JOURNAL_LIMIT');
 }
 function seal({sourceClass,status,metadata={}}={}){
  demand(!busy&&!sealed&&!poisoned,'FRAME_WRITER_NOT_SEALABLE');
  const modeOk=guarded?['mock-guarded-transport','guarded-network'].includes(sourceClass)&&['capture-complete-await-review','blocked'].includes(status):
   ['offline-fixture','legacy-failure-import'].includes(sourceClass)&&['fixture-complete','blocked'].includes(status)&&(sourceClass!=='legacy-failure-import'||status==='blocked');
  demand(modeOk&&(!refusal||status==='blocked'),'FRAME_SEAL_MODE_INVALID');
  demand(obj(metadata)&&Buffer.byteLength(canonical(metadata))<=c.maxMetadataBytes,'FRAME_METADATA_LIMIT');
  const journal=readSmall(journalPath,c.maxJournalBytes);demand(journal.length===journalBytes,'FRAME_JOURNAL_SIZE_MISMATCH');
  const body={...(guarded?{schema:'weaver-bd07-guarded-frame-store/v1',transportTranscriptOnly:true}:{schema:'weaver-bd07-frame-store-prototype/v1',prototypeOnly:true,newLiveCalls:0}),sourceClass,status,
   planSha256:PLAN_SHA,caps:c,codec:P.codec,scope:P.scope,
   originalFullProofAccepted:false,originalStageAccepted:false,liveCaptureAccepted:false,
   refusal,frames:entries.map(x=>({...x})),counts:{frames:entries.length,rawTotalBytes:rawTotal,compressedFrameBytes:compressedTotal,journalBytes},
   journalSha256:sha(journal),frameChainDigest:descriptorChain(entries),estimatedCommittedFrameLedger:committedLedger,metadata};
  const manifest={...body,manifestDigest:digest(body)};
  const bytes=Buffer.from(canonical(manifest),'utf8');demand(bytes.length<=c.maxManifestBytes,'FRAME_MANIFEST_LIMIT');
  demand(compressedTotal+journalBytes+bytes.length<=c.maxCompressedDiskBytes,'FRAME_COMPRESSED_DISK_EXHAUSTED');
  closeJournal();atomic(path.join(root,'manifest.json'),bytes);sealed=true;return manifest;
 }
 return {append,preflight,seal,close:closeJournal};
}
function openReader(root,options={}){
 const guarded=options.format==='guarded';demand(options.format===undefined||guarded,'FRAME_STORE_FORMAT_INVALID');
 statDir(root);statDir(path.join(root,'frames'));
 demand(fs.readdirSync(root).sort().join()==='frames,journal.jsonl,manifest.json','FRAME_STORE_UNEXPECTED_FILE');
 // Global ceilings checked even before reading the manifest-supplied caps.
 const bytes=readSmall(path.join(root,'manifest.json'),CAP.maxManifestBytes),m=parseCanonical(bytes,'FRAME_MANIFEST_JSON_INVALID');
 const correctMode=guarded?m?.schema==='weaver-bd07-guarded-frame-store/v1'&&m.transportTranscriptOnly===true&&m.prototypeOnly===undefined:
  m?.schema==='weaver-bd07-frame-store-prototype/v1'&&m.prototypeOnly===true&&m.newLiveCalls===0;
 demand(obj(m)&&correctMode&&m.planSha256===PLAN_SHA&&m.codec===P.codec&&
  digest(m.scope)===digest(P.scope)&&m.originalFullProofAccepted===false&&m.originalStageAccepted===false&&m.liveCaptureAccepted===false,'FRAME_MANIFEST_INVALID');
 const {manifestDigest,...body}=m;demand(HASH.test(manifestDigest||'')&&digest(body)===manifestDigest,'FRAME_MANIFEST_HASH_MISMATCH');
 const c=limits(m.caps);demand(digest(c)===digest(m.caps)&&bytes.length<=c.maxManifestBytes,'FRAME_STORE_CAP_INVALID');
 const modeOk=guarded?['mock-guarded-transport','guarded-network'].includes(m.sourceClass)&&['capture-complete-await-review','blocked'].includes(m.status):
  ['offline-fixture','legacy-failure-import'].includes(m.sourceClass)&&['fixture-complete','blocked'].includes(m.status)&&(m.sourceClass!=='legacy-failure-import'||m.status==='blocked');
 demand(modeOk&&(!m.refusal||m.status==='blocked')&&obj(m.metadata)&&
  Buffer.byteLength(canonical(m.metadata))<=c.maxMetadataBytes,'FRAME_SEAL_MODE_INVALID');
 demand(Array.isArray(m.frames)&&m.frames.length<=c.maxFrames&&obj(m.counts)&&m.counts.frames===m.frames.length,'FRAME_MANIFEST_COUNT_INVALID');
 let raw=0,compressed=0,committedLedger=E.budget();
 for(const [i,row] of m.frames.entries()){
  demand(obj(row)&&Object.keys(row).sort().join()==='compressedBytes,compressedSha256,file,method,outcome,rawBytes,rawSha256,role,seq'&&
   row.seq===i+1&&row.file===nameFor(i+1)&&int(row.rawBytes)&&row.rawBytes>0&&row.rawBytes<=c.maxFrameRawBytes&&
   int(row.compressedBytes)&&row.compressedBytes>0&&row.compressedBytes<=c.maxFrameCompressedBytes&&HASH.test(row.rawSha256||'')&&HASH.test(row.compressedSha256||'')&&
   ['primary','independent'].includes(row.role)&&Object.hasOwn(E.PLAN[row.role].methods,row.method)&&OUTCOMES.has(row.outcome),'FRAME_DESCRIPTOR_INVALID');
  raw+=row.rawBytes;compressed+=row.compressedBytes;committedLedger=E.debit(committedLedger,row.role,[row.method]);
  demand(raw<=c.maxRawTotalBytes&&compressed<=frameDiskCeiling(c),'FRAME_TOTAL_LIMIT');
 }
 demand(raw===m.counts.rawTotalBytes&&compressed===m.counts.compressedFrameBytes&&descriptorChain(m.frames)===m.frameChainDigest&&digest(committedLedger)===digest(m.estimatedCommittedFrameLedger),'FRAME_CHAIN_MISMATCH');
 const journal=readSmall(path.join(root,'journal.jsonl'),c.maxJournalBytes);
 demand(journal.length===m.counts.journalBytes&&sha(journal)===m.journalSha256&&compressed+journal.length+bytes.length<=c.maxCompressedDiskBytes,'FRAME_JOURNAL_HASH_MISMATCH');
 demand(journal.toString('utf8')===m.frames.map(row=>canonical(row)+'\n').join(''),'FRAME_JOURNAL_DESCRIPTOR_MISMATCH');
 const actual=fs.readdirSync(path.join(root,'frames')).sort();
 demand(actual.join()===m.frames.map(r=>path.basename(r.file)).join(),'FRAME_FILE_INVENTORY_MISMATCH');
 return {manifest:m,async *frames(){
  for(const row of m.frames){
   const file=path.join(root,row.file),s=statRegular(file);
   demand(s.size===row.compressedBytes,'FRAME_COMPRESSED_SIZE_MISMATCH');
   const compressedHash=crypto.createHash('sha256'),rawHash=crypto.createHash('sha256');
   let compressedBytes=0,rawBytes=0;const chunks=[];
   const compressedMeter=new Transform({transform(chunk,encoding,cb){
    compressedBytes+=chunk.length;
    if(compressedBytes>row.compressedBytes||compressedBytes>c.maxFrameCompressedBytes)return cb(failure('FRAME_COMPRESSED_BYTE_LIMIT'));
    compressedHash.update(chunk);cb(null,chunk);
   }});
   const collect=new Writable({write(chunk,encoding,cb){
    rawBytes+=chunk.length;
    // Abort before retaining bytes beyond the exact descriptor or fixed
    // per-frame cap. A small hostile gzip cannot expand without bound.
    if(rawBytes>row.rawBytes||rawBytes>c.maxFrameRawBytes)return cb(failure('FRAME_EXPANSION_LIMIT'));
    rawHash.update(chunk);chunks.push(Buffer.from(chunk));cb();
   }});
   try{await pipeline(fs.createReadStream(file,{flags:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW}),compressedMeter,zlib.createGunzip({chunkSize:64*1024}),collect);}
   catch(error){throw failure(typeof error?.code==='string'&&error.code.startsWith('FRAME_')?error.code:'FRAME_DECOMPRESSION_OR_READ_FAILURE');}
   demand(compressedBytes===row.compressedBytes&&compressedHash.digest('hex')===row.compressedSha256,'FRAME_COMPRESSED_HASH_MISMATCH');
   demand(rawBytes===row.rawBytes&&rawHash.digest('hex')===row.rawSha256,'FRAME_RAW_HASH_MISMATCH');
   const record=parseCanonical(Buffer.concat(chunks,rawBytes));
   validateRecord(record,row.seq,c);demand(record.role===row.role&&record.method===row.method&&record.outcome===row.outcome,'FRAME_DESCRIPTOR_RECORD_MISMATCH');
   // Release byte chunks before yielding the single parsed record.
   chunks.length=0;yield record;
  }
 }};
}
async function verifyStore(root,onFrame=()=>{}){
 const reader=openReader(root);let count=0,maxRawBytes=0;
 for await(const record of reader.frames()){
  count++;maxRawBytes=Math.max(maxRawBytes,reader.manifest.frames[count-1].rawBytes);
  await onFrame(record); // caller must not accumulate large captures
 }
 demand(count===reader.manifest.counts.frames,'FRAME_ITERATION_INCOMPLETE');
 return {prototypeOnly:true,manifestDigest:reader.manifest.manifestDigest,frameChainDigest:reader.manifest.frameChainDigest,
  counts:reader.manifest.counts,estimatedCommittedFrameLedger:reader.manifest.estimatedCommittedFrameLedger,maxSingleFrameRawBytes:maxRawBytes,integrityVerified:true,liveCaptureAccepted:false};
}
const createGuardedWriter=(root,options={})=>createWriter(root,{...options,format:'guarded'});
const openGuardedReader=root=>openReader(root,{format:'guarded'});
module.exports={P,CAP,PLAN_SHA,canonical,digest,createWriter,openReader,verifyStore,createGuardedWriter,openGuardedReader};
