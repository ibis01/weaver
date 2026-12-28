#!/usr/bin/env python3
"""E5g archive prerequisite: only exact prior GitHub artifact, bounded extraction.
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
    need(env.get('GITHUB_ACTIONS')=='true' and env.get('GITHUB_EVENT_NAME')=='workflow_dispatch' and env.get('GITHUB_REPOSITORY')=='ibis01/weaver' and env.get('GITHUB_API_URL')=='https://api.github.com' and env.get('GITHUB_REF')=='refs/heads/'+BRANCH and env.get('GITHUB_WORKFLOW_REF')=='ibis01/weaver/.github/workflows/bd-07-e5g-envelope-capability-v1.yml@refs/heads/'+BRANCH and env.get('GITHUB_WORKFLOW_SHA')==env.get('GITHUB_SHA') and env.get('GITHUB_RUN_ATTEMPT')=='1' and re.fullmatch('[a-f0-9]{40}',env.get('GITHUB_SHA','')) and env.get('BD07_E5G_APPROVED_SHA')==env.get('GITHUB_SHA') and env.get('BD07_E5G_FREE_TIER_CONFIRMED')=='true' and env.get('BD07_E5G_VERSION')=='v1','E5G_ARCHIVE_MANUAL_APPROVAL_REQUIRED')
def validate_run(j):
    need(j.get('id')==RUN and j.get('head_sha')==SOURCE and j.get('head_branch')==BRANCH and j.get('event')=='workflow_dispatch' and j.get('status')=='completed' and j.get('conclusion')=='success' and j.get('run_attempt')==1 and j.get('path')=='.github/workflows/bd-07-capture-framed-v1.yml','E5G_ORIGINAL_RUN_MISMATCH')
def validate_artifact(j):
    r=j.get('workflow_run',{})
    need(j.get('id')==ARTIFACT and j.get('name')==NAME and j.get('size_in_bytes')==ZIP_SIZE and j.get('digest')=='sha256:'+ZIP_SHA and j.get('expired') is False and r.get('id')==RUN and r.get('head_sha')==SOURCE and r.get('head_branch')==BRANCH and r.get('repository_id')==1326798031 and r.get('head_repository_id')==1326798031,'E5G_ORIGINAL_ARTIFACT_MISMATCH')
def redirect_ok(url):
    try:
        if not isinstance(url,str) or re.search(r'[\s\\]',url):return False
        u=urllib.parse.urlsplit(url);host=u.hostname or ''
        return u.scheme=='https' and u.port in (None,443) and u.username is None and u.password is None and not u.fragment and bool(u.path) and (host=='results-receiver.actions.githubusercontent.com' or re.fullmatch(r'[a-z0-9-]+\.blob\.core\.windows\.net',host) is not None)
    except ValueError:return False
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*a,**k):return None
def download(dest,env=os.environ,opener=None):
    authorize(env);token=env.get('GH_READ_TOKEN')
    need(isinstance(token,str) and token and not dest.exists() and not dest.is_symlink(),'E5G_ARCHIVE_DOWNLOAD_REFUSED')
    op=opener or urllib.request.build_opener(NoRedirect())
    auth={'Accept':'application/vnd.github+json','Authorization':'Bearer '+token,'X-GitHub-Api-Version':'2022-11-28'}
    def metadata(url):
        with op.open(urllib.request.Request(url,headers=auth),timeout=15) as r:
            need(r.status==200,'E5G_GITHUB_METADATA_UNAVAILABLE');raw=r.read(65537);need(len(raw)<=65536,'E5G_GITHUB_METADATA_LIMIT');return json.loads(raw)
    validate_run(metadata(API+'/runs/'+str(RUN)))
    validate_artifact(metadata(API+'/artifacts/'+str(ARTIFACT)))
    # No automatic redirect with Authorization. Only the GitHub-returned
    # documented HTTPS artifact-storage host is contacted next, without token.
    try:
        with op.open(urllib.request.Request(API+'/artifacts/'+str(ARTIFACT)+'/zip',headers=auth),timeout=15):
            raise Refusal('E5G_ARCHIVE_REDIRECT_REQUIRED')
    except urllib.error.HTTPError as e:
        need(e.code==302,'E5G_ARTIFACT_DOWNLOAD_UNAVAILABLE');location=e.headers.get('Location','');e.close()
    need(redirect_ok(location),'E5G_ARCHIVE_REDIRECT_REFUSED')
    total=0;digest=hashlib.sha256();tmp=dest.with_suffix('.partial');created=False
    need(not tmp.exists() and not tmp.is_symlink(),'E5G_ARCHIVE_DOWNLOAD_REFUSED')
    try:
        with tmp.open('xb') as out:
            created=True
            with op.open(urllib.request.Request(location,headers={'Accept':'application/zip'}),timeout=90) as r:
                need(r.status==200,'E5G_ARTIFACT_DOWNLOAD_FAILED')
                while True:
                    chunk=r.read(65536)
                    if not chunk:break
                    total+=len(chunk);need(total<=ZIP_SIZE,'E5G_ZIP_SIZE_LIMIT');digest.update(chunk);out.write(chunk)
            out.flush();os.fsync(out.fileno())
        need(total==ZIP_SIZE and digest.hexdigest()==ZIP_SHA,'E5G_ZIP_HASH_OR_SIZE_MISMATCH');tmp.rename(dest)
    finally:
        if created and tmp.exists():tmp.unlink()
    return {'schema':'weaver-bd07-e5g-github-archive-retrieval/v1','artifactId':ARTIFACT,'runId':RUN,'sourceSha':SOURCE,'zipBytes':ZIP_SIZE,'zipSha256':ZIP_SHA,'originalRunAndArtifactVerified':True}
def check_inventory(infos):
    names=[i.filename for i in infos]
    need(len(names)==len(set(names))==1768 and set(names)==EXPECTED,'E5G_ZIP_INVENTORY_MISMATCH')
    need(sum(i.file_size for i in infos)==38200075,'E5G_ZIP_EXPANDED_SIZE_MISMATCH')
    for i in infos:
        need(not i.is_dir() and not stat.S_ISLNK(i.external_attr>>16) and 0<i.file_size<=(17825792 if i.filename.startswith('frame-store/frames/') else 4194304),'E5G_ZIP_MEMBER_REFUSED')
def extract(src,dest):
    need(src.is_file() and not src.is_symlink() and src.stat().st_size==ZIP_SIZE and sha_file(src)==ZIP_SHA,'E5G_ZIP_HASH_OR_SIZE_MISMATCH')
    need(not dest.exists(),'E5G_ARCHIVE_EXTRACT_EXISTS');dest.mkdir(mode=0o700)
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
                        size+=len(b);need(size<=i.file_size,'E5G_ZIP_MEMBER_EXPANSION_LIMIT');out.write(b)
                need(size==i.file_size,'E5G_ZIP_MEMBER_TRUNCATED')
        mf=dest/'sha256-manifest.txt';need(sha_file(mf)==OUTER_SHA,'E5G_OUTER_MANIFEST_HASH_MISMATCH');seen={}
        for l in mf.read_text().splitlines():
            m=re.fullmatch(r'([a-f0-9]{64})  \./(.+)',l);need(m and m[2] not in seen and m[2] in EXPECTED-{'sha256-manifest.txt'},'E5G_OUTER_MANIFEST_INVALID')
            seen[m[2]]=m[1]
        need(set(seen)==EXPECTED-{'sha256-manifest.txt'},'E5G_OUTER_MANIFEST_INCOMPLETE')
        for name,digest in seen.items():need(sha_file(dest/name)==digest,'E5G_ARCHIVE_MEMBER_HASH_MISMATCH')
    except Exception:
        shutil.rmtree(dest);raise
    return {'schema':'weaver-bd07-e5g-archive-extraction/v1','artifactId':ARTIFACT,'runId':RUN,'sourceSha':SOURCE,'zipBytes':ZIP_SIZE,'zipSha256':ZIP_SHA,'outerManifestSha256':OUTER_SHA,'zipEntryCount':1768,'outerHashesVerified':1767,'expandedBytes':38200075,'zipValidated':True}
def main():
    try:
        if len(sys.argv)==3 and sys.argv[1]=='download':result=download(Path(sys.argv[2]))
        elif len(sys.argv)==4 and sys.argv[1]=='extract':result=extract(Path(sys.argv[2]),Path(sys.argv[3]))
        else:raise Refusal('E5G_ARCHIVE_USAGE')
        print(json.dumps(result,sort_keys=True,separators=(',',':')))
    except Refusal as e:print(str(e),file=sys.stderr);sys.exit(1)
    except Exception:print('E5G_ARCHIVE_PREREQUISITE_FAILED',file=sys.stderr);sys.exit(1)
if __name__=='__main__':main()
