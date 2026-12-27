'use strict';
// Compatibility differential for small E2 fixture transcripts, deliberately
// NOT a large capture semantic reducer. A strict 16MiB/128-frame admission
// prevents materializing the new 1GiB ceiling into the legacy E2 arrays.
const E=require('./capture-replay-v1'),A=require('./capture-acquisition-v1'),F=require('./capture-frame-store-v1');
const requireThat=(ok,code)=>{if(!ok)throw Object.assign(new Error(code),{code});};
const eq=(a,b)=>E.digest(a)===E.digest(b);
function fixtureMetadata(pack){
 requireThat(pack?.fixtureOnly===true&&pack.liveCalls===0&&pack.completed&&pack.status==='fixture-acquisition-passed','SMALL_FIXTURE_REQUIRED');
 return {fixtureReference:{acquisitionManifestDigest:pack.manifestDigest,canonicalEventDigest:pack.canonicalEventDigest,
  canonicalPoolDigest:pack.canonicalPoolDigest,canonicalCoverageDigest:pack.canonicalCoverageDigest,estimatedFixtureLedger:pack.estimatedFixtureLedger}};
}
async function replaySmallFixture(root){
 const reader=F.openReader(root),m=reader.manifest,c=m.caps;
 requireThat(m.sourceClass==='offline-fixture'&&m.status==='fixture-complete'&&m.counts.rawTotalBytes<=c.maxLegacyFixtureReplayRawBytes&&
  m.counts.frames<=c.maxLegacyFixtureReplayFrames&&m.metadata?.fixtureReference,'LEGACY_FIXTURE_ADAPTER_LIMIT');
 const stream=reader.frames()[Symbol.asyncIterator]();let time=0,count=0;
 const envelope=(id,result)=>({jsonrpc:'2.0',id,result});
 const pack=await A.acquireFixture({clock:()=>time,pause:async ms=>{time+=ms;},transport:async q=>{
  const {done,value:a}=await stream.next();requireThat(!done&&a.seq===q.id&&a.role===q.role&&a.method===q.method&&eq(a.params,q.params),'FRAME_REPLAY_REQUEST_MISMATCH');
  requireThat(a.issuedAtMs===time,'FRAME_REPLAY_TIMING_MISMATCH');time=a.completedAtMs;count++;
  if(a.outcome==='success'||a.outcome==='QUERY_RESULT_CAP')return {httpStatus:200,body:envelope(q.id,a.result)};
  if(a.outcome==='QUERY_DURATION_LIMIT'||a.outcome==='QUERY_RESULT_LIMIT')return {httpStatus:200,body:{jsonrpc:'2.0',id:q.id,error:{code:-32005,
   message:a.outcome==='QUERY_DURATION_LIMIT'?'query timeout exceeded':'query returned more than 10000 results'}}};
  throw Error('FRAME_REPLAY_UNSUPPORTED_ATTEMPT');
 }});
 const last=await stream.next();requireThat(last.done&&count===m.counts.frames&&pack.completed,'FRAME_REPLAY_INCOMPLETE');
 requireThat(eq(fixtureMetadata(pack),m.metadata),'FRAME_REPLAY_FIXTURE_REFERENCE_MISMATCH');
 const one=await A.replayFixture(pack,'clean-1'),two=await A.replayFixture(pack,'clean-2'),ck=await A.replayFixture(pack,'interrupted'),res=await A.replayFixture(pack,'resume',ck);
 requireThat(eq(one,two)&&eq(one,res),'FRAME_REPLAY_DIGEST_MISMATCH');
 return {prototypeOnly:true,fixtureOnly:true,newLiveCalls:0,sourceManifestDigest:m.manifestDigest,
  frameChainDigest:m.frameChainDigest,fixtureAcquisitionDigest:pack.manifestDigest,
  canonicalEventDigest:one.canonicalEventDigest,canonicalPoolDigest:one.canonicalPoolDigest,canonicalCoverageDigest:one.canonicalCoverageDigest,
  estimatedFixtureLedger:pack.estimatedFixtureLedger,offlineFixtureReplayParity:true,liveCaptureAccepted:false,originalFullProofAccepted:false,originalStageAccepted:false};
}
module.exports={fixtureMetadata,replaySmallFixture};
