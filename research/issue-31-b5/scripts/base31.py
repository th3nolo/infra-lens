from pathlib import Path
import json,datetime,hashlib,os,sys,subprocess
base=Path(__file__).resolve().parents[1]
SEED=310617
DESIGN_SEED=311217
REG='2ce88c28db295a9cc9811601f34f40a75e9dde16470f2a660f9a1a4eb86def44'
def sha(x):return hashlib.sha256(x).hexdigest()
def digest(path):
    with (base/path).open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def check(test,msg):
    if not test:raise ValueError(msg)
def compact(x):return json.dumps(x,separators=(',',':'),ensure_ascii=False)
def load(f):return json.loads((base/f).read_bytes())
def utc():return datetime.datetime.now(datetime.timezone.utc).isoformat().replace('+00:00','Z')
def save(f,x):
    p=base/f
    p.parent.mkdir(parents=True,exist_ok=True)
    with p.open('x') as fp:fp.write(json.dumps(x,indent=2,ensure_ascii=False,sort_keys=False)+'\n')
    p.chmod(0o400)
def lock(f,paths,**details):
    mapping={str(Path(p).relative_to(base) if Path(p).is_absolute() else p):digest(p) for p in sorted(set(map(str,paths)))}
    save(f,dict(utc=utc(),registration=REG,**details,files=mapping))
    print(f,digest(f),load(f)['utc'],len(mapping),flush=True)
def verify(path):
    m=load(path)
    check(m['registration']==REG and all(digest(p)==h for p,h in m['files'].items()),str(path)+' checksum')
    return m
check(digest('PREREGISTRATION.md')==REG,'registration')
