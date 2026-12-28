'use strict';
// Local-owner E7 authorization, distinct from GitHub Actions. No networking,
// no credential storage. Consent binds one reviewed version and raw evidence.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const D=require('./buyer-holdout-e7-v1'),F=require('./capture-frame-store-v1');
const ROOT=path.resolve(__dirname,'../..'),PLAN=D.PLAN_SHA;
const SHA=/^[a-f0-9]{40}$/,DIGEST=/^[a-f0-9]{64}$/;
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),eq=(a,b)=>F.digest(a)===F.digest(b);
const need=(ok,code)=>{if(!ok)throw Object.assign(Error(code),{code})};
const CONSENT='consent-v1.json',LOCK='dispatch-v1.lock.json';
const E4='a2888f4f8ed01fcc3fe9a41024b288c0657a79ee52ad390c4ce0585f35ef7580',E6=D.P.sourceBulkTraceSha256;
function secureDir(dir,create=false){
 if(create&&!fs.existsSync(dir)){try{fs.mkdirSync(dir,{mode:0o700})}catch(e){if(e?.code!=='EEXIST')throw e}}
 const st=fs.lstatSync(dir);need(st.isDirectory()&&!st.isSymbolicLink()&&(st.mode&0o777)===0o700&&(!process.getuid||st.uid===process.getuid())&&fs.realpathSync(dir)===dir,'E7_LOCAL_PRIVATE_DIRECTORY_REFUSED');return dir;
}
function stateDir(){
 const home=fs.realpathSync(os.userInfo().homedir);need(path.isAbsolute(home),'E7_LOCAL_PRIVATE_DIRECTORY_REFUSED');
 let parent=home;
 for(const name of ['.local','state']){parent=path.join(parent,name);if(!fs.existsSync(parent))fs.mkdirSync(parent,{mode:0o700});const st=fs.lstatSync(parent);need(st.isDirectory()&&!st.isSymbolicLink()&&(!process.getuid||st.uid===process.getuid())&&!(st.mode&0o022),'E7_LOCAL_PRIVATE_DIRECTORY_REFUSED')}
 return secureDir(path.join(secureDir(path.join(parent,'eritrace'),true),'bd07-e7-v1'),true);
}
function git(args){const r=spawnSync('git',['-c','core.fsmonitor=false','-C',ROOT,...args],{encoding:'utf8',shell:false,maxBuffer:65536,timeout:10000,env:{PATH:process.env.PATH,HOME:os.userInfo().homedir,LANG:'C',GIT_OPTIONAL_LOCKS:'0',GIT_TERMINAL_PROMPT:'0'}});need(r.status===0,'E7_LOCAL_CHECKOUT_REFUSED');return r.stdout.trim()}
function verifyCheckout(approvedSha){
 need(SHA.test(approvedSha)&&git(['rev-parse','--show-toplevel'])===ROOT&&git(['rev-parse','HEAD'])===approvedSha&&!git(['status','--porcelain=v1','--untracked-files=no']),'E7_LOCAL_CHECKOUT_REFUSED');
 const remote=git(['remote','get-url','origin']);need(/^(?:https:\/\/github\.com\/ibis01\/weaver(?:\.git)?|git@github\.com:ibis01\/weaver(?:\.git)?)$/.test(remote),'E7_LOCAL_CHECKOUT_REFUSED');return approvedSha;
}
function consentRecord(sourceSha){
 need(SHA.test(sourceSha),'E7_LOCAL_CHECKOUT_REFUSED');return {schema:'weaver-bd07-e7-local-owner-consent/v1',sourceSha,planSha256:PLAN,e4ZipSha256:E4,e6OriginalSha256:E6,scope:'fixed-ten-holdout-evidence-only',ownerApprovesExactlyOneAttempt:true,freeTierConfirmedBothProviders:true,billingDisabledOrNoPaidOveragesConfirmed:true,sufficientUnusedFreeQuotaConfirmed:true,privateRawRetentionConfirmed:true,logicalRequestCeiling:100,perProviderCeiling:50,estimatedInfuraCreditCeiling:4000,estimatedAlchemyBillingCuCeiling:1180,estimatedAlchemyThroughputCuCeiling:1180,paidBudgetUsd:0,noRetriesOrFallback:true,noCandidateReplacement:true,noTrading:true,noNewBuyerAcceptance:true,noPredictiveClaim:true};
}
function fileExclusive(dir,name,bytes){
 secureDir(dir);const fn=path.join(dir,name),fd=fs.openSync(fn,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);
 try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
 const dfd=fs.openSync(dir,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY|fs.constants.O_NOFOLLOW);try{fs.fsyncSync(dfd)}finally{fs.closeSync(dfd)}
 return fn;
}
function assertUnused(dir){secureDir(dir);need(!fs.existsSync(path.join(dir,LOCK))&&!fs.existsSync(path.join(dir,'results')),'E7_LOCAL_ATTEMPT_ALREADY_RESERVED')}
function writeConsent(dir,approvedSha){
 assertUnused(dir);const body=Buffer.from(F.canonical(consentRecord(approvedSha))+'\n');
 try{fileExclusive(dir,CONSENT,body)}catch(e){need(false,'E7_LOCAL_CONSENT_EXISTS_OR_REFUSED')}
 return {consentSha256:sha(body),sourceSha:approvedSha,planSha256:PLAN,actualLiveCalls:0};
}
function readConsent(dir,approvedSha,consentHash){
 need(DIGEST.test(consentHash),'E7_LOCAL_CONSENT_DIGEST_REQUIRED');secureDir(dir);const fn=path.join(dir,CONSENT),s=fs.lstatSync(fn);
 need(s.isFile()&&!s.isSymbolicLink()&&(s.mode&0o777)===0o600&&(!process.getuid||s.uid===process.getuid())&&s.size<=65536,'E7_LOCAL_CONSENT_REFUSED');
 const b=fs.readFileSync(fn,{flag:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW});need(sha(b)===consentHash&&b.equals(Buffer.from(F.canonical(consentRecord(approvedSha))+'\n')),'E7_LOCAL_CONSENT_REFUSED');
 return {sourceSha:approvedSha,consentSha256:consentHash,planSha256:PLAN};
}
function acquireLock(dir,approvedSha,consentHash){
 // Repeat exact consent verification immediately before exclusive reservation.
 const a=readConsent(dir,approvedSha,consentHash);assertUnused(dir);
 const record={schema:'weaver-bd07-e7-local-attempt-lock/v1',...a,reservedAt:new Date().toISOString(),scope:'one-attempt-no-retries',ownerFreeTierConfirmed:true,paidBudgetUsd:0};
 const b=Buffer.from(F.canonical(record)+'\n');
 try{fileExclusive(dir,LOCK,b)}catch(e){need(false,'E7_LOCAL_ATTEMPT_ALREADY_RESERVED')}
 return {lockSha256:sha(b),...a,mode:'local-owner-single-attempt'};
}
function sourcePaths(source){
 need(typeof source==='string'&&path.isAbsolute(source),'E7_LOCAL_SOURCE_REFUSED');const dir=secureDir(source);
 const zip=path.join(dir,'e4.zip'),trace=path.join(dir,'e6-original.jsonl'),extracted=path.join(dir,'e4-extracted');
 for(const [file,size] of [[zip,38479287],[trace,83945632]]){const s=fs.lstatSync(file);need(s.isFile()&&!s.isSymbolicLink()&&s.size===size&&(s.mode&0o077)===0&&(!process.getuid||s.uid===process.getuid()),'E7_LOCAL_SOURCE_REFUSED')}
 secureDir(extracted);return {zip,trace,extracted};
}
module.exports={ROOT,PLAN,CONSENT,LOCK,secureDir,stateDir,verifyCheckout,consentRecord,writeConsent,readConsent,assertUnused,acquireLock,sourcePaths,fileExclusive};
