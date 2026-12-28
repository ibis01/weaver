'use strict';
const a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process'),{test:nodeTest}=require('node:test');
const C=require('../../scripts/bd-07-proof/buyer-historical-state-e5h-v1'),G=require('../../scripts/bd-07-proof/buyer-historical-state-e5h-guarded-v1');
function test(name,fn){if(typeof global.it==='function')global.it(name,function(){this.timeout(15000);return fn();});else nodeTest(name,fn);}
const env={GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REPOSITORY:'ibis01/weaver',GITHUB_REF:G.BRANCH,GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:'a'.repeat(40),GITHUB_WORKFLOW_SHA:'a'.repeat(40),GITHUB_WORKFLOW_REF:'ibis01/weaver/.github/workflows/bd-07-e5h-historical-state-v1.yml@'+G.BRANCH,
 BD07_E5H_APPROVED_SHA:'a'.repeat(40),BD07_E5H_FREE_TIER_CONFIRMED:'true',BD07_E5H_VERSION:'v1',BD07_PRIMARY_RPC_URL:'https://mainnet.infura.io/v3/fixture-only',BD07_ALCHEMY_RPC_URL:'https://eth-mainnet.g.alchemy.com/v2/fixture-only'};
const common={artifactId:18006627103,runId:52180011204,sourceSha:'9da0ff915ccfc8b57fb00abe57f783294f93e592',zipBytes:38479287,zipSha256:'a2888f4f8ed01fcc3fe9a41024b288c0657a79ee52ad390c4ce0585f35ef7580'};
const read=n=>JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../docs/bd-07-proof/e5h-historical-state/'+n),'utf8'));
const e5g={artifactId:18029470596,runId:52243382869,sourceSha:'1c608e794fd71c8bc3e2ee050bce73b508fe99bd',zipBytes:4669,zipSha256:'f779a12cb6fa6a0ba24821492dcdf4f0f6d69d33a9f12bc628ead651fba41fc7'};
const proof={e4Retrieval:{schema:'weaver-bd07-e5h-github-archive-retrieval/v1',sourceKind:'e4',...common,originalRunAndArtifactVerified:true},e4Extraction:read('exact-e4-zip-extraction.json'),
 e5gRetrieval:{schema:'weaver-bd07-e5h-github-archive-retrieval/v1',sourceKind:'e5g',...e5g,originalRunAndArtifactVerified:true},e5gVerification:read('exact-envelope-zip-verification.json'),anchors:read('exact-archive-anchor.json')};
const W=n=>BigInt.asUintN(256,BigInt(n)).toString(16).padStart(64,'0'),S=C.P.candidate.evidence.parentLastPoolSwap;
function rsp(q){const r=C.requests().find(r=>r.request.id===q.id);return {jsonrpc:'2.0',id:q.id,result:r.kind==='slot0'?'0x'+[S.sqrtPriceX96,S.tick,0,1,1,0,1].map(W).join(''):r.kind==='decimals'?'0x'+W(18):'0x',extra:'fixture-secret-not-evidence'};}
async function run(edit=(q,b)=>({body:b,status:200}),options={}){
 let time=100,calls=0,journal=[],pauses=0;
 const r=await G.mockGuarded({env:{...env,...options.env},proof:options.proof||proof,clock:()=>time,pause:async ms=>{pauses++;time+=options.stall?0:options.backwards?-1:options.early&&pauses===1?ms-1:ms;},
  onJournal:async row=>{if(options.journalFail===row.phase)throw Error('fixture-secret');journal.push(structuredClone(row));},
  fetcher:async(url,init)=>{calls++;const q=JSON.parse(init.body),expected=C.requests()[calls-1];a.deepEqual(q,expected.request);a.equal(new URL(url).hostname,expected.role==='primary'?'mainnet.infura.io':'eth-mainnet.g.alchemy.com');a.equal(init.redirect,'error');time+=options.responseDelay||20;let e=edit(q,rsp(q));return new Response(typeof e.body==='string'?e.body:JSON.stringify(e.body),{status:e.status,headers:e.headers||{}});}});
 a.equal(r.actualLiveCalls,0);a.equal(r.issuedHttpEnvelopes,calls);a.equal(r.fixtureOnly,true);a.equal(r.liveStateAccepted,false);a.equal(r.economicBuyerAccepted,false);a.equal(r.economicBuyerAddress,null);a(!JSON.stringify(r).includes('fixture-secret'));return {r,calls,journal};
}
test('E5h guarded mocked transport six exact requests and safe fsync-journal shape',async()=>{
 const {r,calls,journal}=await run(undefined,{early:true});a.equal(calls,6);a.equal(r.status,'mock-state-complete');a.equal(r.threeStatePairsMatched,true);a.equal(r.pairs.length,3);a.equal(journal.length,12);
 a.deepEqual(r.ledger,{logicalRequests:6,httpEnvelopes:6,primaryCalls:3,independentCalls:3,estimatedInfuraCredits:240,estimatedAlchemyBillingCu:72,estimatedAlchemyThroughputCu:72});
 a(journal.every((j,i)=>j.phase===(i%2?'result':'issued')));a(!JSON.stringify(r).includes('abcdef'));a.equal(r.archivePrerequisite.e4OuterManifestSha256,proof.e4Extraction.outerManifestSha256);a.equal(r.archivePrerequisite.e5gZipSha256,proof.e5gVerification.zipSha256);
});
for(const change of [{GITHUB_REF:'refs/heads/main'},{GITHUB_WORKFLOW_REF:'ibis01/weaver/.github/workflows/bd-07-e5b-envelope-capability-v1.yml@'+G.BRANCH},{GITHUB_WORKFLOW_SHA:'b'.repeat(40)},{GITHUB_EVENT_NAME:'push'},{GITHUB_EVENT_NAME:'pull_request'},{GITHUB_RUN_ATTEMPT:'2'},{BD07_E5H_APPROVED_SHA:'b'.repeat(40)},{BD07_E5H_FREE_TIER_CONFIRMED:'false'},{BD07_E5H_VERSION:'v2'}])test('E5h future manual authorization rejects '+JSON.stringify(change),async()=>{
 let calls=0;await a.rejects(()=>G.mockGuarded({env:{...env,...change},proof,clock:()=>0,pause:async()=>{},fetcher:()=>{calls++;throw Error('forbidden');}}),/E5H_MANUAL_APPROVAL_REQUIRED/);a.equal(calls,0);
});
for(const modify of [p=>p.e4Retrieval.artifactId=1,p=>p.e4Extraction.outerManifestSha256='bad',p=>p.e4Extraction.outerHashesVerified=1766,p=>p.e5gRetrieval.artifactId=1,p=>p.e5gVerification.allSevenMemberHashesVerified=false,p=>p.e5gVerification.acceptedEnvelopeReceiptSha256='bad',p=>p.anchors.parentBlockHash='bad',p=>p.anchors.lastParentSwapLogDigest='bad',p=>p.anchors.earlierPoolEmitterLogsInSelectedBlock=1])test('E5h unverified exact archive prerequisite refuses before provider issuance',async()=>{
 const p=structuredClone(proof);modify(p);let calls=0;await a.rejects(()=>G.mockGuarded({env,proof:p,clock:()=>0,pause:async()=>{},fetcher:()=>{calls++;throw Error('forbidden');}}),/E5H_ARCHIVE_PREREQUISITE_REFUSED/);a.equal(calls,0);
});
test('E5h endpoint and journal prerequisite refusal issue zero HTTP',async()=>{
 let x=await run(undefined,{env:{BD07_ALCHEMY_RPC_URL:'https://example.invalid/v2/not-valid'}});a.equal(x.r.failure,'E5H_ENDPOINT_INVALID');a.equal(x.calls,0);
 x=await run(undefined,{journalFail:'issued'});a.equal(x.r.failure,'E5H_JOURNAL_WRITE_FAILED');a.equal(x.calls,0);a.equal(x.r.logicalAttemptsReserved,1);
});
for(const [status,code] of [[429,'E5H_RATE_LIMITED'],[402,'E5H_PAYMENT_REQUIRED'],[403,'E5H_AUTH_REFUSED'],[502,'E5H_HTTP_FAILURE']])test('E5h guarded transport '+status+' consumes one attempt and no fallback',async()=>{
 const x=await run(()=>({body:'fixture-secret',status,headers:{'retry-after':'9'}}));a.equal(x.calls,1);a.equal(x.r.failure,code);a.equal(x.r.threeStatePairsMatched,false);
});
test('E5h guarded independent mismatch and null/unsupported/malformed/oversize responses fail closed',async()=>{
 let x=await run((q,b)=>{if(q.id===2)b.result=b.result.slice(0,2+64*5)+W(4)+W(1);return {body:b,status:200};});a.equal(x.calls,2);a.equal(x.r.failure,'E5H_PROVIDER_STATE_MISMATCH');
 for(const [body,code] of [[{jsonrpc:'2.0',id:1,result:null},'E5H_INVALID_STATE_RESULT'],[{jsonrpc:'2.0',id:1,error:{code:-32601,message:'fixture-secret'}},'E5H_UNSUPPORTED_METHOD_OR_HASH_PARAMETER'],['<html>fixture-secret</html>','E5H_NON_JSON_RESPONSE'],['x'.repeat(C.P.caps.responseBytes+1),'E5H_RESPONSE_OVERSIZE']]){
  x=await run(()=>({body,status:200}));a.equal(x.calls,1);a.equal(x.r.failure,code);}
});
test('E5h timeout, network exception and failed result journal do not trigger retry',async()=>{
 let x=await run(undefined,{responseDelay:30001});a.equal(x.calls,1);a.equal(x.r.failure,'E5H_REQUEST_TIMEOUT_OR_WALL');
 x=await run(()=>{throw Error('fixture-secret');});a.equal(x.calls,1);a.equal(x.r.failure,'E5H_NETWORK_OR_REDIRECT_FAILURE');
 x=await run(undefined,{journalFail:'result'});a.equal(x.calls,1);a.equal(x.r.failure,'E5H_JOURNAL_WRITE_FAILED');
});
test('E5h exact GitHub archive gate: metadata, redirect, bounded download and inventory are fail-closed offline',()=>{
 const script=path.resolve(__dirname,'../../scripts/bd-07-proof/e5h-archive-gate-v1.py');
 const py=`
import importlib.util,io,json,pathlib,tempfile,urllib.error,zipfile,stat
spec=importlib.util.spec_from_file_location('gate',r'${script}');g=importlib.util.module_from_spec(spec);spec.loader.exec_module(g)
r={'id':g.RUN,'head_sha':g.SOURCE,'head_branch':g.BRANCH,'event':'workflow_dispatch','status':'completed','conclusion':'success','run_attempt':1,'path':'.github/workflows/bd-07-capture-framed-v1.yml'}
m={'id':g.ARTIFACT,'name':g.NAME,'size_in_bytes':g.ZIP_SIZE,'digest':'sha256:'+g.ZIP_SHA,'expired':False,'workflow_run':{'id':g.RUN,'head_sha':g.SOURCE,'head_branch':g.BRANCH,'repository_id':1326798031,'head_repository_id':1326798031}}
g.validate_run(r);g.validate_artifact(m)
def refuse(f):
 try:f()
 except g.Refusal:return
 raise AssertionError('guard accepted')
for delta in [{'conclusion':'failure'},{'head_sha':'wrong'},{'run_attempt':2}]:refuse(lambda:g.validate_run({**r,**delta}))
for delta in [{'expired':True},{'digest':'bad'},{'size_in_bytes':1}]:refuse(lambda:g.validate_artifact({**m,**delta}))
assert g.redirect_ok('https://productionresultssa1.blob.core.windows.net/actions-results/f?a=hidden')
for u in ['http://productionresultssa1.blob.core.windows.net/a','https://attacker.invalid/a','https://u@productionresultssa1.blob.core.windows.net/a','https://productionresultssa1.blob.core.windows.net.attacker.invalid/a','https://productionresultssa1.blob.core.windows.net:444/a']:assert not g.redirect_ok(u)
class Resp(io.BytesIO):
 status=200
class Fake:
 def __init__(self,loc):self.calls=[];self.loc=loc
 def open(self,req,timeout):
  self.calls.append((req.full_url,req.headers))
  if len(self.calls)==1:return Resp(json.dumps(r).encode())
  if len(self.calls)==2:return Resp(json.dumps(m).encode())
  if len(self.calls)==3:raise urllib.error.HTTPError(req.full_url,302,'Found',{'Location':self.loc},io.BytesIO(b''))
  assert not req.has_header('Authorization')
  return Resp(b'wrong-archive')
env={'GITHUB_ACTIONS':'true','GITHUB_EVENT_NAME':'workflow_dispatch','GITHUB_REPOSITORY':'ibis01/weaver','GITHUB_API_URL':'https://api.github.com','GITHUB_REF':'refs/heads/'+g.BRANCH,'GITHUB_RUN_ATTEMPT':'1','GITHUB_SHA':'a'*40,'GITHUB_WORKFLOW_SHA':'a'*40,'GITHUB_WORKFLOW_REF':'ibis01/weaver/.github/workflows/bd-07-e5h-historical-state-v1.yml@refs/heads/'+g.BRANCH,'BD07_E5H_APPROVED_SHA':'a'*40,'BD07_E5H_FREE_TIER_CONFIRMED':'true','BD07_E5H_VERSION':'v1','GH_READ_TOKEN':'fake-fixture-only'}
with tempfile.TemporaryDirectory() as d:
 dest=pathlib.Path(d)/'e4.zip';op=Fake('https://productionresultssa1.blob.core.windows.net/actions-results/f?a=hidden')
 refuse(lambda:g.download(dest,env,op));assert len(op.calls)==4 and all(x[1].get('Authorization') for x in op.calls[:3]) and not op.calls[3][1].get('Authorization');assert not dest.exists() and not dest.with_suffix('.partial').exists()
 bad=Fake('https://attacker.invalid/s');refuse(lambda:g.download(dest,env,bad));assert len(bad.calls)==3
 nope=Fake('https://productionresultssa1.blob.core.windows.net/');refuse(lambda:g.download(dest,{**env,'GITHUB_REF':'refs/heads/main'},nope));assert not nope.calls
 dest.write_bytes(b'wrong-archive');refuse(lambda:g.extract(dest,pathlib.Path(d)/'unpack'));assert not (pathlib.Path(d)/'unpack').exists()
infos=[]
for name in sorted(g.EXPECTED):
 z=zipfile.ZipInfo(name);z.file_size=21606;infos.append(z)
infos[0].file_size+=38200075-sum(z.file_size for z in infos)
g.check_inventory(infos);bad=list(infos);bad[0]=zipfile.ZipInfo('../evil');refuse(lambda:g.check_inventory(bad))
infos[0].external_attr=stat.S_IFLNK<<16;refuse(lambda:g.check_inventory(infos))

# E5g accepted tiny artifact is independently pinned, not a substitute.
rg={**r,'id':g.E5G['runId'],'head_sha':g.E5G['sourceSha'],'path':'.github/workflows/bd-07-e5g-envelope-capability-v1.yml'}
mg={**m,'id':g.E5G['artifactId'],'name':g.E5G_NAME,'size_in_bytes':g.E5G['zipBytes'],'digest':'sha256:'+g.E5G['zipSha256'],'workflow_run':{**m['workflow_run'],'id':g.E5G['runId'],'head_sha':g.E5G['sourceSha']}}
g.validate_run(rg,'e5g');g.validate_artifact(mg,'e5g')
refuse(lambda:g.validate_run(r,'e5g'));refuse(lambda:g.validate_artifact(m,'e5g'));refuse(lambda:g.validate_artifact({**mg,'expired':True},'e5g'))
class FakeG(Fake):
 def open(self,req,timeout):
  if len(self.calls)==0:self.calls.append((req.full_url,req.headers));return Resp(json.dumps(rg).encode())
  if len(self.calls)==1:self.calls.append((req.full_url,req.headers));return Resp(json.dumps(mg).encode())
  return super().open(req,timeout)
with tempfile.TemporaryDirectory() as d:
 dest=pathlib.Path(d)/'e5g.zip';op=FakeG('https://productionresultssa1.blob.core.windows.net/actions-results/f?a=hidden')
 refuse(lambda:g.download(dest,env,op,'e5g'));assert len(op.calls)==4 and not op.calls[3][1].get('Authorization')
 dest.write_bytes(b'wrong-archive');refuse(lambda:g.verify_e5g_zip(dest))
print('offline archive prerequisite fixtures passed')
`;
 const r=spawnSync('python3',['-B','-c',py],{encoding:'utf8',timeout:10000});a.equal(r.status,0,r.stderr);a.match(r.stdout,/fixtures passed/);
});

test('E5h pacing uses monotonic bounded sleep and refuses stalled or backwards clock before second request',async()=>{
 let x=await run(undefined,{stall:true});a.equal(x.calls,1);a.equal(x.r.failure,'E5H_PACING_FAILED');
 x=await run(undefined,{backwards:true});a.equal(x.calls,1);a.equal(x.r.failure,'E5H_CLOCK_INVALID');
});
test('E5h actual CLI without exact workflow authorization refuses before network',()=>{
 const cli=path.resolve(__dirname,'../../scripts/bd-07-proof/buyer-historical-state-e5h-guarded-v1.js');
 const result=spawnSync(process.execPath,[cli,'capture'],{encoding:'utf8',env:{PATH:process.env.PATH}});
 a.equal(result.status,1);a.match(result.stderr,/E5H_MANUAL_APPROVAL_REQUIRED/);
});

test('E5h invalid archived parent price, pruned state and last-pair mismatch stop without classification',async()=>{
 let x=await run((q,b)=>{if(q.id===1)b.result='0x'+[BigInt(S.sqrtPriceX96)+1n,S.tick,0,1,1,0,1].map(W).join('');return {body:b,status:200};});a.equal(x.calls,1);a.equal(x.r.failure,'E5H_SLOT0_ARCHIVED_EVENT_MISMATCH');
 x=await run((q,b)=>q.id===3?{body:{jsonrpc:'2.0',id:3,error:{code:-32000,message:'fixture-secret'}},status:200}:{body:b,status:200});a.equal(x.calls,3);a.equal(x.r.failure,'E5H_STATE_UNAVAILABLE');
 x=await run((q,b)=>{if(q.id===6)b.result='0x01';return {body:b,status:200};});a.equal(x.calls,6);a.equal(x.r.failure,'E5H_PROVIDER_STATE_MISMATCH');a.equal(x.r.economicBuyerClass,'UNRESOLVED');
});
