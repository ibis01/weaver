'use strict';
// Only exact archived E3 failure allowed; bounded streamed conversion to
// E4a immutable blocked frame store. No new RPC calls, no missing data fill.
const path=require('node:path'),{spawn}=require('node:child_process'),F=require('./capture-frame-store-v1'),E=require('./capture-replay-v1');
const old=require('../../docs/bd-07-proof/e3-failure-evidence/run-52165337157-summary.json');
async function main(){
 const [archive,dir]=process.argv.slice(2);if(!archive||!dir||process.argv.length!==4)throw Error('LEGACY_IMPORT_USAGE');
 const writer=F.createWriter(dir),child=spawn('python3',[path.join(__dirname,'import-blocked-e3-frames-v1.py'),archive],{stdio:['ignore','pipe','ignore']});
 const exited=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>resolve(code));});
 let parts=[],size=0,n=0,ledger=E.budget();
 async function line(bytes){
  if(!bytes.length)return;
  const record=JSON.parse(bytes.toString('utf8'));ledger=E.debit(ledger,record.role,[record.method]);await writer.append(record);n++;
  if(global.gc)global.gc();
 }
 try{
  for await(const chunk of child.stdout){
   let start=0;
   while(start<chunk.length){
    const end=chunk.indexOf(10,start),finish=end<0?chunk.length:end,part=chunk.subarray(start,finish);
    size+=part.length;if(size>F.CAP.maxFrameRawBytes)throw Error('LEGACY_FRAME_RAW_LIMIT');parts.push(part);
    if(end>=0){const complete=Buffer.concat(parts,size);parts=[];size=0;await line(complete);}
    start=end<0?chunk.length:end+1;
   }
  }
  if(size!==0||await exited!==0||n!==old.logicalAttempts)throw Error('LEGACY_IMPORT_INCOMPLETE');
  if(ledger.logicalRequests!==old.logicalAttempts||ledger.primaryCredits!==old.estimatedLedger.primaryCredits||ledger.independentBillingCu!==old.estimatedLedger.independentBillingCu||ledger.independentThroughputCu!==old.estimatedLedger.independentThroughputCu)throw Error('LEGACY_LEDGER_MISMATCH');
  const m=writer.seal({sourceClass:'legacy-failure-import',status:'blocked',metadata:{sourceArtifactSha256:F.P.blockedE3ArtifactZipSha256,
   captureManifestSha256:F.P.blockedE3CaptureManifestSha256,sourceFailure:old.failure}});
  if(m.estimatedCommittedFrameLedger.logicalRequests!==old.logicalAttempts||m.estimatedCommittedFrameLedger.primaryCredits!==old.estimatedLedger.primaryCredits||
   m.estimatedCommittedFrameLedger.independentBillingCu!==old.estimatedLedger.independentBillingCu||m.estimatedCommittedFrameLedger.independentThroughputCu!==old.estimatedLedger.independentThroughputCu)
   throw Error('LEGACY_LEDGER_MISMATCH');
  console.log(JSON.stringify({legacyImport:true,counts:m.counts,ledger:m.estimatedCommittedFrameLedger,manifestDigest:m.manifestDigest,peakRssKiB:process.resourceUsage().maxRSS,liveCaptureAccepted:false}));
 }catch(error){child.kill();writer.close();throw error;}
}
main().catch(()=>{console.error('LEGACY_FRAME_IMPORT_REFUSED');process.exitCode=1;});
