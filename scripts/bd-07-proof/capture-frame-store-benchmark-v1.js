'use strict';
// Storage-only synthetic worst-size benchmark. Never calls a provider or
// asserts receipt semantics. Run write/read as separate Node processes.
const crypto=require('node:crypto'),fs=require('node:fs');
const F=require('./capture-frame-store-v1');
const [mode,dir]=process.argv.slice(2),nearCap=mode?.endsWith('-near-cap'),N=nearCap?63:12;
function record(seq){
 // Precisely maxResultRawBytes: JSON array + string quotes = four bytes.
 // Deterministic pseudo-random AES stream produces poorly compressible data
 // for stress testing, not a cryptographic nonce or credential.
 let text;
 if(nearCap)text='x'.repeat(F.CAP.maxResultRawBytes-4);
 else{const n=(F.CAP.maxResultRawBytes-4)/4*3,iv=Buffer.alloc(16);iv.writeUInt32BE(seq,12);
 const cipher=crypto.createCipheriv('aes-256-ctr',Buffer.alloc(32,1),iv);
 text=Buffer.concat([cipher.update(Buffer.alloc(n)),cipher.final()]).toString('base64');}
 return {seq,role:'primary',method:'eth_getLogs',params:[{}],issuedAtMs:seq*1500,completedAtMs:seq*1500+1,httpStatus:200,outcome:'success',result:[text]};
}
async function main(){
 if(!dir||!['write','read','write-near-cap','read-near-cap'].includes(mode))throw Error('usage: write|read fresh-benchmark-dir');
 const start=Date.now();let counts;
 if(mode.startsWith('write')){
  const w=F.createWriter(dir);for(let i=1;i<=N;i++){await w.append(record(i));if(global.gc)global.gc();}
  const m=w.seal({sourceClass:'offline-fixture',status:'fixture-complete',metadata:{syntheticStorageOnly:true,frames:N}});counts=m.counts;
 }else{
  const v=await F.verifyStore(dir,r=>{if(r.result.length!==1||Buffer.byteLength(JSON.stringify(r.result))!==F.CAP.maxResultRawBytes)throw Error('synthetic record size mismatch');if(global.gc)global.gc();});counts=v.counts;
 }
 const fileBytes=fs.statSync(dir+'/manifest.json').size+fs.statSync(dir+'/journal.jsonl').size+counts.compressedFrameBytes;
 console.log(JSON.stringify({mode,syntheticStorageOnly:true,counts,fileBytes,peakRssKiB:process.resourceUsage().maxRSS,elapsedMs:Date.now()-start,
  explicitGc:typeof global.gc==='function',liveCalls:0,liveCaptureAccepted:false}));
}
main().catch(error=>{console.error(error.code||error.message);process.exitCode=1;});
