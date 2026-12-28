'use strict';
// Explicit user-local runner. Default invocation is a refusal/help; never
// downloads evidence or starts a provider request without owner consent.
const readline=require('node:readline/promises');
const G=require('./buyer-holdout-e7-guarded-v1'),L=require('./e7-local-policy-v1');
const phrase='APPROVE ONE E7 FREE-TIER RUN';
const SAFE=new Set(['E7_LOCAL_CHECKOUT_REFUSED','E7_LOCAL_PRIVATE_DIRECTORY_REFUSED','E7_LOCAL_SOURCE_REFUSED','E7_LOCAL_CONSENT_EXISTS_OR_REFUSED','E7_LOCAL_CONSENT_DIGEST_REQUIRED','E7_LOCAL_CONSENT_REFUSED','E7_LOCAL_ATTEMPT_ALREADY_RESERVED','E7_LOCAL_PRELOAD_REFUSED','E7_ARCHIVE_PREREQUISITE_REFUSED','E7_ENDPOINT_INVALID','E7_LOCAL_INTERACTIVE_APPROVAL_REQUIRED','E7_LOCAL_APPROVAL_DECLINED']);
function need(x,code){if(!x)throw Object.assign(Error(code),{code})}
function summary(r){return {status:r.status,failure:r.failure,sourceSha:r.sourceSha,planSha256:r.planSha256,authorizationMode:r.authorizationMode,actualLiveCalls:r.actualLiveCalls,issuedHttpEnvelopes:r.issuedHttpEnvelopes,logicalAttemptsReserved:r.logicalAttemptsReserved,ledger:r.ledger,matchingPairs:r.pairs.length,diagnostics:r.diagnostics.length,privateCaptureSeal:r.privateCaptureSeal,acceptedNewBuyerCount:0,economicBuyerAccepted:false,populationAcceptance:false,predictiveValidationAccepted:false,reviewRequired:true};}
async function main(){
 const [mode,source,approvedSha,consentSha]=process.argv.slice(2);
 if(mode==='--verify'&&process.argv.length===5){
  const proof=await G.localPreflight(source,approvedSha);console.log(JSON.stringify({...proof,sourceSha:approvedSha,localOnly:true,actualLiveCalls:0}));return;
 }
 if(mode==='--consent'&&process.argv.length===5){
  need(process.stdin.isTTY&&process.stdout.isTTY,'E7_LOCAL_INTERACTIVE_APPROVAL_REQUIRED');
  const proof=await G.localPreflight(source,approvedSha);need(proof.traceRootsVerified===10,'E7_ARCHIVE_PREREQUISITE_REFUSED');
  const dir=L.stateDir();L.assertUnused(dir);
  console.log('No network call has been made. Authorize only if you have independently reviewed the exact SHA and confirmed both providers are free-only with sufficient unused quota and paid overages disabled. One attempt, at most 100 RPC requests (50/provider), 4,000 Infura credits, 1,180 Alchemy CU, $0 paid. Private local raw response retention and no trading/prediction/new buyer acceptance.');
  const rl=readline.createInterface({input:process.stdin,output:process.stdout});let answer;try{answer=await rl.question('Type exactly "'+phrase+'" to create the one-time consent: ')}finally{rl.close()}
  need(answer===phrase,'E7_LOCAL_APPROVAL_DECLINED');const r=L.writeConsent(dir,approvedSha);console.log(JSON.stringify(r));return;
 }
 if(mode==='--capture'&&process.argv.length===6){
  need(process.stdin.isTTY&&process.stdout.isTTY,'E7_LOCAL_INTERACTIVE_APPROVAL_REQUIRED');
  const r=await G.localActual({source,approvedSha,consentSha});console.log(JSON.stringify(summary(r)));if(r.status==='blocked')process.exitCode=1;return;
 }
 console.error('E7 LOCAL HELP ONLY: --verify <private-source-dir> <reviewed-sha> | --consent <private-source-dir> <reviewed-sha> | --capture <private-source-dir> <reviewed-sha> <consent-sha256>');process.exitCode=1;
}
if(require.main===module)main().catch(e=>{console.error(SAFE.has(e?.code)?e.code:'E7_LOCAL_REFUSED_OR_BLOCKED');process.exitCode=1});
module.exports={summary};
