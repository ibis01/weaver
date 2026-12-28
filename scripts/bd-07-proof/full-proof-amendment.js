'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const BASE=path.resolve(__dirname,'../../docs/bd-07-proof');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const EXPECTED={
  schema:'weaver-bd07-full-proof-provider-amendment/v1',status:'proposed-full-proof',
  originalProofConfigSha256:'7940d782a2a80e125a94bd01cd10196afccfa268643fca28c4cf99762ad63f61',
  capabilityAmendmentSha256:'a33458d8bec16c4bddea1a774f6ab38eb986a1bfa0ad13a73f18b7872283e988',
  capabilityReceiptSha256:'9ce6a4bf14ff06093e2046ab3cde0019625156a7971f181706b29b81e423c1ab',
  capabilitySourceSha:'4b8c62af07bab863280ade06d704ccd8a625c1ec',
  primary:{provider:'Infura',host:'mainnet.infura.io',secret:'BD07_PRIMARY_RPC_URL'},
  crosscheck:{provider:'Alchemy',host:'eth-mainnet.g.alchemy.com',secret:'BD07_ALCHEMY_RPC_URL'},
  requestCeiling:2000,paidBudgetUsd:0,minResponseIntervalMs:1500,
  estimatedInfuraCreditCeiling:510000,estimatedAlchemyBillingCuCeiling:240,estimatedAlchemyThroughputCuCeiling:240,
  crosscheckScope:'one-v2-and-one-v3-receipt-per-completed-replay'
};
const METHODS=Object.freeze({eth_chainId:5,eth_getBlockByNumber:80,eth_getLogs:255,eth_getTransactionReceipt:80});
class AmendmentError extends Error {constructor(code){super(code);this.code=code;}}
const demand=(ok,code)=>{if(!ok)throw new AmendmentError(code);};
function endpoint(value,role){
  demand(typeof value==='string' && value.length && !/[\s\\]/.test(value),'PROVIDER_ENDPOINT_INVALID');
  let u;try{u=new URL(value);}catch{throw new AmendmentError('PROVIDER_ENDPOINT_INVALID');}
  const p=EXPECTED[role];
  demand(u.protocol==='https:' && u.hostname===p.host && !u.port && !u.username && !u.password && !u.hash && !u.search,
    'PROVIDER_ENDPOINT_INVALID');
  const re=role==='primary'?/^\/v3\/[a-zA-Z0-9_-]+\/?$/:/^\/v2\/[a-zA-Z0-9_-]+$/;
  demand(re.test(u.pathname) && !['demo','docs-demo'].includes(u.pathname.split('/').filter(Boolean).at(-1).toLowerCase()),'PROVIDER_ENDPOINT_INVALID');
  return u.href;
}
function authorize(env,original){
  demand(env.GITHUB_EVENT_NAME==='workflow_dispatch' && env.GITHUB_REF==='refs/heads/docs/bd-00-reference-architecture' &&
    /^[0-9a-f]{40}$/.test(env.GITHUB_SHA||'') && env.BD07_FULL_APPROVED_SHA===env.GITHUB_SHA &&
    env.BD07_FULL_FREE_TIER_CONFIRMED==='true' && env.BD07_FULL_PROOF_VERSION==='v1' &&
    env.BD07_STAGE_VERSION===undefined,'MANUAL_FULL_PROOF_APPROVAL_REQUIRED');
  return validatedBase(env,original);
}
const STAGE={
  schema:'weaver-bd07-staged-proof-leading-prefix/v1',status:'proposed-stage-only',
  selectionRule:'first-1000-contiguous-blocks-from-original-start',
  originalProofConfigSha256:EXPECTED.originalProofConfigSha256,
  fullProofProviderAmendmentSha256:'4a4b7754ddaa4edc70e72f8e0fc5de5d3634a11d0e158050ba3d7f2cf7e31867',
  blockedFullProofSourceSha:'85770ea68a4813b7e2acf1d5da50eec876ab1c55',
  blockedFullProofRunId:52144713072,
  blockedFullProofArtifactSha256:'69f00a79ccb12c5b43318af129dea3a32c07546b6ffc7ecb1a3dd833abdd32c9',
  blockedFullProofAdmissionSha256:'181c21f1e5e52320191ee6c361d4f36f6d57ad3bca802971bae66f48e3622f71',
  blockedFullProofFailureSha256:'e4ec52954e9f68f38b4cffc0d54460cdecd67cf0ddcfbdef0c0784add819b8ff',
  chainId:1,fromBlock:20000000,toBlock:20000999,requestCeiling:2000,paidBudgetUsd:0,
  crosscheckScope:EXPECTED.crosscheckScope,originalFullProofAccepted:false
};
function authorizeStage(env,original){
  demand(env.GITHUB_EVENT_NAME==='workflow_dispatch' && env.GITHUB_REF==='refs/heads/docs/bd-00-reference-architecture' &&
    /^[0-9a-f]{40}$/.test(env.GITHUB_SHA||'') && env.BD07_STAGE_APPROVED_SHA===env.GITHUB_SHA &&
    env.BD07_STAGE_FREE_TIER_CONFIRMED==='true' && env.BD07_STAGE_VERSION==='leading-prefix-v1' &&
    env.BD07_FULL_PROOF_VERSION===undefined,'MANUAL_STAGE_PROOF_APPROVAL_REQUIRED');
  const bytes=fs.readFileSync(path.join(BASE,'staged-proof-leading-prefix-v1.json'));
  demand(JSON.stringify(JSON.parse(bytes))===JSON.stringify(STAGE) &&
    original.chainId===STAGE.chainId && original.fromBlock===STAGE.fromBlock &&
    original.toBlock===20009999 && STAGE.toBlock===original.fromBlock+999 &&
    original.requestBudget===STAGE.requestCeiling,'STAGE_PROOF_CONFIG_MISMATCH');
  const dir=path.join(BASE,'full-proof-evidence/run-52144713072');
  const archive=fs.readFileSync(path.join(dir,'diagnostics.zip'));
  const admission=fs.readFileSync(path.join(dir,'budget-admission-latest.json'));
  const failure=fs.readFileSync(path.join(dir,'failure-clean-1.json'));
  demand(hash(archive)===STAGE.blockedFullProofArtifactSha256 &&
    hash(admission)===STAGE.blockedFullProofAdmissionSha256 && hash(failure)===STAGE.blockedFullProofFailureSha256,
    'BLOCKED_FULL_PROOF_LINEAGE_MISMATCH');
  const receipt=JSON.parse(failure),bound=JSON.parse(admission);
  demand(receipt.completed===false && receipt.code==='BUDGET_ADMISSION_BLOCKED' &&
    bound.discoveredPools===605 && bound.knownDistinctObservedBlocks===593 &&
    bound.minimumCumulativeRequests===3614 && bound.feasibleLowerBound===false,
    'BLOCKED_FULL_PROOF_LINEAGE_MISMATCH');
  const base=validatedBase(env,original);
  demand(base.amendmentSha256===STAGE.fullProofProviderAmendmentSha256,'STAGE_PROOF_CONFIG_MISMATCH');
  const stageSha256=hash(bytes);
  // No caller-selected range. The only allowed stage is the predeclared
  // leading contiguous prefix; preserve original public host labels.
  return {...base,config:{...base.config,toBlock:STAGE.toBlock},
    digest:hash(Buffer.from(base.digest+stageSha256)),stage:{...STAGE,stageSha256}};
}
function validatedBase(env,original){
  const amendmentBytes=fs.readFileSync(path.join(BASE,'full-proof-provider-amendment-v1.json'));
  const amendment=JSON.parse(amendmentBytes);
  demand(JSON.stringify(amendment)===JSON.stringify(EXPECTED),'FULL_PROOF_AMENDMENT_MISMATCH');
  demand(hash(fs.readFileSync(path.join(BASE,'proof-config.json')))===EXPECTED.originalProofConfigSha256 &&
    hash(fs.readFileSync(path.join(BASE,'provider-amendment-v2.json')))===EXPECTED.capabilityAmendmentSha256 &&
    hash(fs.readFileSync(path.join(BASE,'capability-evidence/run-52140439811-provider-capability-v2.json')))===EXPECTED.capabilityReceiptSha256,
    'FROZEN_OR_CAPABILITY_LINEAGE_MISMATCH');
  const r=JSON.parse(fs.readFileSync(path.join(BASE,'capability-evidence/run-52140439811-provider-capability-v2.json')));
  demand(r.status==='capability-passed' && r.completed===true && r.fullProofAccepted===false &&
    r.sourceSha===EXPECTED.capabilitySourceSha && r.requests===10 && r.providerCounts?.primary===5 && r.providerCounts?.crosscheck===5 &&
    r.observations?.primary?.receiptVerified===true && r.observations?.crosscheck?.receiptVerified===true,'CAPABILITY_EVIDENCE_INVALID');
  const urls={primary:endpoint(env[EXPECTED.primary.secret],'primary'),crosscheck:endpoint(env[EXPECTED.crosscheck.secret],'crosscheck')};
  // CONFIG stays public. Actual authenticated URL exists only in this private
  // closure and is never included in a manifest, checkpoint or exception.
  const config={...original,rpc:{url:'https://'+EXPECTED.primary.host},crossCheckRpcUrl:'https://'+EXPECTED.crosscheck.host};
  const digest=hash(Buffer.from(EXPECTED.originalProofConfigSha256+hash(amendmentBytes)));
  return {config,digest,amendmentSha256:hash(amendmentBytes),resolveEndpoint:id=>{
    if(id===config.rpc.url)return urls.primary;
    if(id===config.crossCheckRpcUrl)return urls.crosscheck;
    throw new AmendmentError('PROVIDER_ENDPOINT_INVALID');
  }};
}
function initialTotal(digest){return {version:1,configDigest:digest,requests:0,failures:0,
  primary:{requests:0,methods:Object.fromEntries(Object.keys(METHODS).map(k=>[k,0]))},
  crosscheck:{requests:0,methods:{eth_getTransactionReceipt:0}},
  estimatedInfuraCredits:0,estimatedAlchemyBillingCu:0,estimatedAlchemyThroughputCu:0};}
function validInt(n){return Number.isSafeInteger(n)&&n>=0;}
function validateTotal(total,digest){
  demand(total?.version===1 && total.configDigest===digest && validInt(total.requests) && validInt(total.failures) &&
    total.requests<=EXPECTED.requestCeiling && total.failures<=total.requests,'BUDGET_STATE_INVALID');
  for(const [role,keys] of [['primary',Object.keys(METHODS)],['crosscheck',['eth_getTransactionReceipt']]]){
    const p=total[role];demand(p&&validInt(p.requests)&&Object.keys(p.methods||{}).sort().join()===keys.sort().join() &&
      Object.values(p.methods).every(validInt)&&Object.values(p.methods).reduce((a,b)=>a+b,0)===p.requests,'BUDGET_STATE_INVALID');
  }
  demand(total.primary.requests+total.crosscheck.requests===total.requests &&
    total.estimatedInfuraCredits===Object.entries(total.primary.methods).reduce((a,[k,n])=>a+METHODS[k]*n,0) &&
    total.estimatedAlchemyBillingCu===20*total.crosscheck.requests &&
    total.estimatedAlchemyThroughputCu===total.estimatedAlchemyBillingCu &&
    total.estimatedInfuraCredits<=EXPECTED.estimatedInfuraCreditCeiling &&
    total.estimatedAlchemyBillingCu<=EXPECTED.estimatedAlchemyBillingCuCeiling &&
    total.estimatedAlchemyThroughputCu<=EXPECTED.estimatedAlchemyThroughputCuCeiling,'BUDGET_STATE_INVALID');
}
function consume(total,digest,method,role){
  validateTotal(total,digest);
  demand(total.requests<EXPECTED.requestCeiling,'BUDGET_EXHAUSTED');
  demand(role==='primary'?Object.hasOwn(METHODS,method):role==='crosscheck'&&method==='eth_getTransactionReceipt','RPC_METHOD_NOT_ALLOWED');
  const next=structuredClone(total);next.requests++;next[role].requests++;next[role].methods[method]++;
  if(role==='primary')next.estimatedInfuraCredits+=METHODS[method];
  else {next.estimatedAlchemyBillingCu+=20;next.estimatedAlchemyThroughputCu+=20;}
  demand(next.estimatedInfuraCredits<=EXPECTED.estimatedInfuraCreditCeiling &&
    next.estimatedAlchemyBillingCu<=EXPECTED.estimatedAlchemyBillingCuCeiling &&
    next.estimatedAlchemyThroughputCu<=EXPECTED.estimatedAlchemyThroughputCuCeiling,'BUDGET_EXHAUSTED');
  validateTotal(next,digest);return next;
}
function lowerBound(pools,events=[]){
  const P=new Set(pools.map(p=>p.poolAddress.toLowerCase())).size;
  const T=new Set(events.map(e=>e.transactionHash.toLowerCase())).size;
  const H=new Set([...pools.map(p=>p.creationBlock),...events.map(e=>e.blockNumber)]).size;
  return {discoveredPools:P,knownDistinctSwapTransactions:T,knownDistinctObservedBlocks:H,
    minimumCumulativeRequests:20+3*(P+T+H),requestCeiling:EXPECTED.requestCeiling,
    actualVolumeKnown:false,feasibleLowerBound:20+3*(P+T+H)<=EXPECTED.requestCeiling};
}
async function pace({clock=()=>performance.now(),pause=ms=>new Promise(r=>setTimeout(r,ms))}={}){
  let now=clock();const deadline=now+EXPECTED.minResponseIntervalMs;
  demand(Number.isFinite(now)&&Number.isFinite(deadline)&&deadline>now,'PACING_FAILED');
  for(let i=0;now<deadline;i++){
    demand(i<8,'PACING_FAILED');const before=now;
    try{await pause(Math.max(1,Math.ceil(deadline-now))+1);}catch{throw new AmendmentError('PACING_FAILED');}
    now=clock();demand(Number.isFinite(now)&&now>before,'PACING_FAILED');
  }
}
module.exports={authorize,authorizeStage,STAGE,initialTotal,validateTotal,consume,lowerBound,pace,EXPECTED};
