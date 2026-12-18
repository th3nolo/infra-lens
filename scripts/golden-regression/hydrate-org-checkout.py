#!/usr/bin/env python3
"""Hydrate a disposable pinned Git checkout in resumable blob batches.

This prepares bytes only. The organization runner still has to scan the
complete worktree and verify all dependency evidence. Do not use on a
worktree with user changes.
"""
import os, pathlib, re, shutil, subprocess, sys, time
if len(sys.argv) != 4:
 raise SystemExit('Usage: hydrate-org-checkout.py SCRATCH_CHECKOUT owner/repo FULL_SHA')
p, repo, revision=sys.argv[1:]
if not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+',repo) or not re.fullmatch(r'[a-f0-9]{40}',revision):
 raise SystemExit('Expected an explicit GitHub repository and full SHA-1 commit')
d=pathlib.Path(p)
if not d.name.startswith('active-full-') or d.is_symlink():
 raise SystemExit('Use a dedicated disposable active-full-* directory')
d.mkdir(parents=True,exist_ok=True)
def git(args, inp=None, offline=False):
 env={**os.environ,'GIT_TERMINAL_PROMPT':'0','GIT_LFS_SKIP_SMUDGE':'1'}
 if offline:env.update(GIT_ALLOW_PROTOCOL='',GIT_NO_LAZY_FETCH='1')
 return subprocess.run(['git','-C',p,*args],input=inp,stdout=subprocess.PIPE,stderr=subprocess.PIPE,check=True,timeout=300,env=env).stdout
git(['init','-q']); (d/'.git/info/attributes').write_text('* -text !eol -filter !working-tree-encoding -ident\n')
for k,v in [('url','https://github.com/'+repo+'.git'),('promisor','true'),('partialclonefilter','blob:none')]:git(['config','remote.origin.'+k,v])
try:
 have=git(['rev-parse','--verify','FETCH_HEAD'],offline=True).decode().strip()
except subprocess.CalledProcessError:
 have=''
if have != revision: git(['fetch','-q','--depth=1','--filter=blob:none','--no-tags','--no-recurse-submodules','origin',revision])
assert git(['rev-parse','FETCH_HEAD']).decode().strip()==revision
oids=set()
for line in git(['ls-tree','-rz',revision],offline=True).split(b'\0'):
 if not line: continue
 mode,typ,obj=line.split(b'\t',1)[0].split()
 if typ==b'blob': oids.add(obj)
ids=sorted(oids)
missing=[row.split()[0] for row in git(['cat-file','--batch-check'],b'\n'.join(ids)+b'\n',True).splitlines() if row.endswith(b' missing')]
print(f'{len(missing)} missing of {len(ids)} tracked blobs',flush=True)
for i in range(0,len(missing),8192):
 if shutil.disk_usage(p).free < 1024**3: raise RuntimeError('less than 1 GiB free')
 part=missing[i:i+8192]
 def get(chunk):
  for attempt in range(3):
   try:
    git(['-c','fetch.negotiationAlgorithm=noop','fetch','-q','--no-tags','--no-auto-maintenance','--no-write-fetch-head','--filter=blob:none','origin','--stdin'],b'\n'.join(chunk)+b'\n')
    return
   except (subprocess.CalledProcessError,subprocess.TimeoutExpired) as e:
    err=(e.stderr or b'').decode(errors='replace')
    print(f'fetch error {attempt+1} on {len(chunk)} objects: {err[-350:]}',flush=True)
    if 'blocked by policy' in err.lower():raise
    time.sleep(2*(attempt+1))
  if len(chunk)>256:
   n=len(chunk)//2;get(chunk[:n]);get(chunk[n:]);return
  raise RuntimeError('repeated Git fetch failure on narrowed batch')
 get(part)
 print(f'{min(i+len(part),len(missing))}/{len(missing)} blobs fetched',flush=True)
if os.getenv('INFRA_HYDRATE_OBJECTS_ONLY') == '1':
 print('all pinned blobs locally available; checkout held for disk',flush=True);sys.exit(0)
git(['checkout','-q','--detach',revision],offline=True)
assert not git(['status','--porcelain','--untracked-files=all'],offline=True).strip()
print('full byte-exact checkout ready',flush=True)
