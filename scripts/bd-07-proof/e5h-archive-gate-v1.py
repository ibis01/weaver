#!/usr/bin/env python3
"""E5h archive prerequisite: only exact prior GitHub artifact, bounded extraction.
No Ethereum/RPC functionality; download mode is guarded and uses GitHub read token only.
"""
import hashlib,json,os,re,shutil,stat,sys,urllib.error,urllib.parse,urllib.request,zipfile
from pathlib import Path
RUN=52180011204
ARTIFACT=18006627103
SOURCE='9da0ff915ccfc8b57fb00abe57f783294f93e592'
NAME='bd-07-e4c-framed-capture-v1-evidence-52180011204-1'
ZIP_SIZE=38479287
ZIP_SHA='a2888f4f8ed01fcc3fe9a41024b288c0657a79ee52ad390c4ce0585f35ef7580'
OUTER_SHA='ed3790cdbcee45b1f273c466e4a0aef41bdc5ab70e5a89cf2201abbbb1de483d'
BRANCH='docs/bd-00-reference-architecture'
API='https://api.github.com/repos/ibis01/weaver/actions'
FIXED={'capture-manifest.json','capture-process.json','frame-store/journal.jsonl','frame-store/manifest.json','interruption-process.json','offline-replay/capture-checkpoint.json','offline-replay/capture-replay-manifest.json','offline-replay/clean-1.json','offline-replay/clean-2.json','sha256-manifest.txt','offline-replay/resume.json','transport-journal.jsonl'}
EXPECTED=FIXED|{f'frame-store/frames/{i:06}.json.gz' for i in range(1,1757)}
class Refusal(Exception):pass
def need(condition,code):
    if not condition:raise Refusal(code)
def sha_file(p):
    with open(p,'rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def authorize(env):
    need(env.get('GITHUB_ACTIONS')=='true' and env.get('GITHUB_EVENT_NAME')=='workflow_dispatch' and env.get('GITHUB_REPOSITORY')=='ibis01/weaver' and env.get('GITHUB_API_URL')=='https://api.github.com' and env.get('GITHUB_REF')=='refs/heads/'+BRANCH and env.get('GITHUB_WORKFLOW_REF')=='ibis01/weaver/.github/workflows/bd-07-e5h-historical-state-v1.yml@refs/heads/'+BRANCH and env.get('GITHUB_WORKFLOW_SHA')==env.get('GITHUB_SHA') and env.get('GITHUB_RUN_ATTEMPT')=='1' and re.fullmatch('[a-f0-9]{40}',env.get('GITHUB_SHA','')) and env.get('BD07_E5H_APPROVED_SHA')==env.get('GITHUB_SHA') and env.get('BD07_E5H_FREE_TIER_CONFIRMED')=='true' and env.get('BD07_E5H_VERSION')=='v1','E5H_ARCHIVE_MANUAL_APPROVAL_REQUIRED')
E5G={'runId':52243382869,'artifactId':18029470596,'sourceSha':'1c608e794fd71c8bc3e2ee050bce73b508fe99bd','zipBytes':4669,'zipSha256':'f779a12cb6fa6a0ba24821492dcdf4f0f6d69d33a9f12bc628ead651fba41fc7'}
E5G_NAME='bd-07-e5g-one-transaction-envelope-v1-evidence-52243382869-1'
E5G_RECEIPT_SHA='d31874424ac489ad414134f504f08c31274456f2a32142fe176587aab984b869'
def spec(kind):
    need(kind in ('e4','e5g'),'E5H_SOURCE_KIND_REFUSED')
    if kind=='e5g':return E5G,E5G_NAME,'.github/workflows/bd-07-e5g-envelope-capability-v1.yml'
    return {'artifactId':ARTIFACT,'runId':RUN,'sourceSha':SOURCE,'zipBytes':ZIP_SIZE,'zipSha256':ZIP_SHA},NAME,'.github/workflows/bd-07-capture-framed-v1.yml'
def validate_run(j,kind='e4'):
    p,_,workflow=spec(kind)
    need(j.get('id')==p['runId'] and j.get('head_sha')==p['sourceSha'] and j.get('head_branch')==BRANCH and j.get('event')=='workflow_dispatch' and j.get('status')=='completed' and j.get('conclusion')=='success' and j.get('run_attempt')==1 and j.get('path')==workflow,'E5H_ORIGINAL_RUN_MISMATCH')
def validate_artifact(j,kind='e4'):
    p,name,_=spec(kind)
    r=j.get('workflow_run',{})
    need(j.get('id')==p['artifactId'] and j.get('name')==name and j.get('size_in_bytes')==p['zipBytes'] and j.get('digest')=='sha256:'+p['zipSha256'] and j.get('expired') is False and r.get('id')==p['runId'] and r.get('head_sha')==p['sourceSha'] and r.get('head_branch')==BRANCH and r.get('repository_id')==1326798031 and r.get('head_repository_id')==1326798031,'E5H_ORIGINAL_ARTIFACT_MISMATCH')
def redirect_ok(url):
    try:
        if not isinstance(url,str) or re.search(r'[\s\\]',url):return False
        u=urllib.parse.urlsplit(url);host=u.hostname or ''
        return u.scheme=='https' and u.port in (None,443) and u.username is None and u.password is None and not u.fragment and bool(u.path) and (host=='results-receiver.actions.githubusercontent.com' or re.fullmatch(r'[a-z0-9-]+\.blob\.core\.windows\.net',host) is not None)
    except ValueError:return False
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*a,**k):return None
def download(dest,env=os.environ,opener=None,kind='e4'):
    p,_,_=spec(kind);authorize(env);token=env.get('GH_READ_TOKEN')
    need(isinstance(token,str) and token and not dest.exists() and not dest.is_symlink(),'E5H_ARCHIVE_DOWNLOAD_REFUSED')
    op=opener or urllib.request.build_opener(NoRedirect())
    auth={'Accept':'application/vnd.github+json','Authorization':'Bearer '+token,'X-GitHub-Api-Version':'2022-11-28'}
    def metadata(url):
        with op.open(urllib.request.Request(url,headers=auth),timeout=15) as r:
            need(r.status==200,'E5H_GITHUB_METADATA_UNAVAILABLE');raw=r.read(65537);need(len(raw)<=65536,'E5H_GITHUB_METADATA_LIMIT');return json.loads(raw)
    validate_run(metadata(API+'/runs/'+str(p['runId'])),kind)
    validate_artifact(metadata(API+'/artifacts/'+str(p['artifactId'])),kind)
    # No automatic redirect with Authorization. Only the GitHub-returned
    # documented HTTPS artifact-storage host is contacted next, without token.
    try:
        with op.open(urllib.request.Request(API+'/artifacts/'+str(p['artifactId'])+'/zip',headers=auth),timeout=15):
            raise Refusal('E5H_ARCHIVE_REDIRECT_REQUIRED')
    except urllib.error.HTTPError as e:
        need(e.code==302,'E5H_ARTIFACT_DOWNLOAD_UNAVAILABLE');location=e.headers.get('Location','');e.close()
    need(redirect_ok(location),'E5H_ARCHIVE_REDIRECT_REFUSED')
    total=0;digest=hashlib.sha256();tmp=dest.with_suffix('.partial');created=False
    need(not tmp.exists() and not tmp.is_symlink(),'E5H_ARCHIVE_DOWNLOAD_REFUSED')
    try:
        with tmp.open('xb') as out:
            created=True
            with op.open(urllib.request.Request(location,headers={'Accept':'application/zip'}),timeout=90) as r:
                need(r.status==200,'E5H_ARTIFACT_DOWNLOAD_FAILED')
                while True:
                    chunk=r.read(65536)
                    if not chunk:break
                    total+=len(chunk);need(total<=p['zipBytes'],'E5H_ZIP_SIZE_LIMIT');digest.update(chunk);out.write(chunk)
            out.flush();os.fsync(out.fileno())
        need(total==p['zipBytes'] and digest.hexdigest()==p['zipSha256'],'E5H_ZIP_HASH_OR_SIZE_MISMATCH');tmp.rename(dest)
    finally:
        if created and tmp.exists():tmp.unlink()
    return {'schema':'weaver-bd07-e5h-github-archive-retrieval/v1','sourceKind':kind,**p,'originalRunAndArtifactVerified':True}
def check_inventory(infos):
    names=[i.filename for i in infos]
    need(len(names)==len(set(names))==1768 and set(names)==EXPECTED,'E5H_ZIP_INVENTORY_MISMATCH')
    need(sum(i.file_size for i in infos)==38200075,'E5H_ZIP_EXPANDED_SIZE_MISMATCH')
    for i in infos:
        need(not i.is_dir() and not stat.S_ISLNK(i.external_attr>>16) and 0<i.file_size<=(17825792 if i.filename.startswith('frame-store/frames/') else 4194304),'E5H_ZIP_MEMBER_REFUSED')
def extract(src,dest):
    need(src.is_file() and not src.is_symlink() and src.stat().st_size==ZIP_SIZE and sha_file(src)==ZIP_SHA,'E5H_ZIP_HASH_OR_SIZE_MISMATCH')
    need(not dest.exists(),'E5H_ARCHIVE_EXTRACT_EXISTS');dest.mkdir(mode=0o700)
    try:
        with zipfile.ZipFile(src) as z:
            infos=z.infolist();check_inventory(infos)
            for i in infos:
                target=dest/i.filename;target.parent.mkdir(parents=True,exist_ok=True)
                size=0
                with z.open(i) as f,target.open('xb') as out:
                    while True:
                        b=f.read(65536)
                        if not b:break
                        size+=len(b);need(size<=i.file_size,'E5H_ZIP_MEMBER_EXPANSION_LIMIT');out.write(b)
                need(size==i.file_size,'E5H_ZIP_MEMBER_TRUNCATED')
        mf=dest/'sha256-manifest.txt';need(sha_file(mf)==OUTER_SHA,'E5H_OUTER_MANIFEST_HASH_MISMATCH');seen={}
        for l in mf.read_text().splitlines():
            m=re.fullmatch(r'([a-f0-9]{64})  \./(.+)',l);need(m and m[2] not in seen and m[2] in EXPECTED-{'sha256-manifest.txt'},'E5H_OUTER_MANIFEST_INVALID')
            seen[m[2]]=m[1]
        need(set(seen)==EXPECTED-{'sha256-manifest.txt'},'E5H_OUTER_MANIFEST_INCOMPLETE')
        for name,digest in seen.items():need(sha_file(dest/name)==digest,'E5H_ARCHIVE_MEMBER_HASH_MISMATCH')
    except Exception:
        shutil.rmtree(dest);raise
    return {'schema':'weaver-bd07-e5h-archive-extraction/v1','artifactId':ARTIFACT,'runId':RUN,'sourceSha':SOURCE,'zipBytes':ZIP_SIZE,'zipSha256':ZIP_SHA,'outerManifestSha256':OUTER_SHA,'zipEntryCount':1768,'outerHashesVerified':1767,'expandedBytes':38200075,'zipValidated':True}

def verify_e5g_zip(src):
    need(src.is_file() and not src.is_symlink() and src.stat().st_size==E5G['zipBytes'] and sha_file(src)==E5G['zipSha256'],'E5H_E5G_ZIP_HASH_OR_SIZE_MISMATCH')
    receipt=Path(__file__).resolve().parents[2]/'docs/bd-07-proof/e5g-envelope/run-52243382869/owner-accepted-receipt.json'
    need(sha_file(receipt)==E5G_RECEIPT_SHA,'E5H_E5G_RECEIPT_MISMATCH')
    r=json.loads(receipt.read_text());need(r.get('scopedOneEnvelopeEvidenceAccepted') is True and r.get('economicBuyerAccepted') is False,'E5H_E5G_ACCEPTANCE_MISMATCH')
    for k,v in E5G.items():need(r['workflow'].get(k)==v,'E5H_E5G_LINEAGE_MISMATCH')
    expected=r['exactArtifactMembers'];need(len(expected)==7,'E5H_E5G_MEMBERS_MISMATCH')
    with zipfile.ZipFile(src) as z:
        infos=z.infolist();names=[i.filename for i in infos]
        need(len(names)==len(set(names))==7 and set(names)==set(expected),'E5H_E5G_MEMBERS_MISMATCH')
        need(0<sum(i.file_size for i in infos)<=131072,'E5H_E5G_EXPANSION_LIMIT')
        files={}
        for i in infos:
            need('/' not in i.filename and not i.is_dir() and not stat.S_ISLNK(i.external_attr>>16) and 0<i.file_size<=65536,'E5H_E5G_MEMBER_REFUSED')
            with z.open(i) as f:data=f.read(i.file_size+1)
            need(len(data)==i.file_size and hashlib.sha256(data).hexdigest()==expected[i.filename],'E5H_E5G_MEMBER_HASH_MISMATCH')
            files[i.filename]=data
        manifest={}
        for line in files['sha256-manifest.txt'].decode().splitlines():
            m=re.fullmatch(r'([a-f0-9]{64})  \./([^/]+)',line);need(m and m[2] not in manifest and m[2] in expected and expected[m[2]]==m[1],'E5H_E5G_MANIFEST_MISMATCH');manifest[m[2]]=m[1]
        need(set(manifest)==set(expected)-{'sha256-manifest.txt'},'E5H_E5G_MANIFEST_MISMATCH')
        result=json.loads(files['capability-result.json']);process=json.loads(files['process.json'])
        need(result['oneEnvelopePairMatched'] is True and result['actualLiveCalls']==2 and result['ledger']==r['requests'] and result['sourceSha']==E5G['sourceSha'] and result['planSha256']==r['planSha256'] and result['economicBuyerAccepted'] is False and result['economicBuyerClass']=='UNRESOLVED' and len(result['attempts'])==2 and all(x['sanitizedEnvelope']==r['sanitizedEnvelope'] and x['httpStatus']==200 for x in result['attempts']) and result['pairs']==[r['pair']],'E5H_E5G_RESULT_MISMATCH')
        need(process['sourceSha']==E5G['sourceSha'] and process['workflowRunId']==str(E5G['runId']) and process['runAttempt']==1 and process['capabilityExit']==0,'E5H_E5G_PROCESS_MISMATCH')
    return {'schema':'weaver-bd07-e5h-envelope-zip-verification/v1',**E5G,'acceptedEnvelopeReceiptSha256':E5G_RECEIPT_SHA,'allSevenMemberHashesVerified':True,'sixInnerManifestHashesVerified':True,'exactEnvelopeDigest':r['pair']['envelopeDigest'],'economicBuyerClass':'UNRESOLVED'}

def main():
    try:
        if len(sys.argv)==4 and sys.argv[1]=='download' and sys.argv[2] in ('e4','e5g'):result=download(Path(sys.argv[3]),kind=sys.argv[2])
        elif len(sys.argv)==4 and sys.argv[1]=='extract':result=extract(Path(sys.argv[2]),Path(sys.argv[3]))
        elif len(sys.argv)==3 and sys.argv[1]=='verify-envelope':result=verify_e5g_zip(Path(sys.argv[2]))
        else:raise Refusal('E5H_ARCHIVE_USAGE')
        print(json.dumps(result,sort_keys=True,separators=(',',':')))
    except Refusal as e:print(str(e),file=sys.stderr);sys.exit(1)
    except Exception:print('E5H_ARCHIVE_PREREQUISITE_FAILED',file=sys.stderr);sys.exit(1)
if __name__=='__main__':main()
