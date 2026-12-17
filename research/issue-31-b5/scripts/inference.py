from base31 import *
from contextlib import contextmanager
import socket,http.client,time,uuid
class Unix(http.client.HTTPConnection):
    def __init__(self,sockpath):
        super().__init__('localhost',timeout=360)
        self.file=str(sockpath)
    def connect(self):
        self.sock=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(self.file)
def request(path,data=None):
    conn=Unix(path)
    try:
        if data is None:conn.request('GET','/health')
        else:conn.request('POST','/completion',compact(data).encode(),{'Content-Type':'application/json'})
        res=conn.getresponse()
        obj=json.loads(res.read())
        if res.status!=200:raise ValueError('runtime '+str(res.status)+' '+str(obj)[:200])
        return obj
    finally:conn.close()
def prompt(system,user):
    return '<|im_start|>system\n'+system+'<|im_end|>\n<|im_start|>user\n'+user+'<|im_end|>\n<|im_start|>assistant\n'
def predict(sock,body,limit,schema,seed=SEED,temp=0):
    params=dict(prompt=body,n_predict=limit,seed=seed,temperature=temp,cache_prompt=True,stream=False,
       json_schema=schema,stop=['<|im_end|>','<|endoftext|>'])
    reply=request(sock,params)
    return dict(text=reply.get('content',''),stop=reply.get('stop_type'),truncated=reply.get('truncated',False),
         tokens=reply.get('tokens_predicted'),prompt_tokens=reply.get('tokens_evaluated'),time_ms=reply.get('timings',{}).get('predicted_ms'),
         prefill_ms=reply.get('timings',{}).get('prompt_ms'),request_sha256=sha(compact(params).encode()),utc=utc())
@contextmanager
def engine(role):
    meta=load('provenance/'+role+'-remote.json')
    model=base/'tools'/(role+'.gguf')
    check(digest(model)==meta['files'][0]['lfs']['sha256'],'weight mismatch')
    root=base/'tools/llama'
    path=base/'tmp'/(role+'-'+str(os.getpid())+'-'+uuid.uuid4().hex[:8]+'.sock')
    env=dict(HOME=str(base/'tmp'),LD_LIBRARY_PATH=str(root),PATH='',LANG='C.UTF-8',LC_ALL='C.UTF-8',TZ='UTC',OMP_NUM_THREADS='4')
    cmd=[str(root/'llama-server'),'-m',str(model),'--host',str(path),'--offline','--no-webui','--no-slots','--no-context-shift','--no-warmup','--cache-ram','0','--threads-http','1','-np','1','-t','4','-tb','4','-c','8192','-ngl','0','--log-disable']
    with (base/'tmp'/(role+'-runtime.log')).open('ab') as f:
        proc=subprocess.Popen(cmd,cwd=base/'tmp',env=env,stdout=f,stderr=f)
        try:
            for i in range(240):
                check(proc.poll() is None,'runtime exited '+str(proc.returncode))
                try:
                    if request(path).get('status')=='ok':break
                except (OSError,ValueError):pass
                time.sleep(.25)
            else:raise RuntimeError('runtime startup timeout')
            yield path
        finally:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=15)
