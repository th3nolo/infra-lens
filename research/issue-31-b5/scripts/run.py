"""No key or outcomes until every prediction is frozen."""
from base31 import *
import asyncio
from participant import predict_batch
from server import session
from arguments31 import CATS,guard,Draft7Validator
def freeze(path,obj):
    if (base/path).exists():check(load(path)==obj,'saved output differs')
    else:save(path,obj)
def completion(phase,arm,k):
    r=load('artifacts/raw-'+phase+'/'+arm+'-'+k+'.json')
    if r['truncated'] or r['stop']=='limit':return None
    try:return json.loads(r['text'])
    except (TypeError,ValueError):return None
def prepare(arm,k,question):
    x=completion('plan',arm,k)
    valid=isinstance(x,dict) and set(x)=={'name','arguments'} and isinstance(x['name'],str) and isinstance(x['arguments'],dict)
    if x=={'name':'abstain','arguments':{}}:plan=None
    elif valid:plan=x
    else:plan={'name':'__invalid__','arguments':{}}
    p,edits=guard(plan,question) if arm=='D' else (plan,[])
    return dict(proposed=x,plan=p,edits=edits)
def plans_for(tasks,order):
    for arm in order:
        predict_batch(arm,'plan',[(t['id'],t['question']) for t in tasks])
    plans={t['id']:{a:prepare(a,t['id'],t['question']) for a in order} for t in tasks}
    freeze('artifacts/plans.json',plans)
    return plans
async def dispatch(plans,order):
    mapping=load('inputs/transport.json')
    validators={k:Draft7Validator(v) for k,v in CATS.items()}
    groups=list(dict.fromkeys(mapping[k] for k in plans))
    for i,g in enumerate(groups,1):
        async with session('inputs/fixtures/'+g+'.json') as (sess,actual):
            check(load('provenance/catalog.json')==actual,'MCP catalog drift')
            for k in plans:
                if mapping[k]!=g:continue
                for arm in order:
                    path='artifacts/tools/'+arm+'-'+k+'.json'
                    if (base/path).exists():continue
                    p=plans[k][arm]['plan'];data=None;err='';note=''
                    if p:
                        if p['name'] not in validators:err='invalid_tool'
                        elif not validators[p['name']].is_valid(p['arguments']):err='invalid_arguments'
                        else:
                            res=await sess.call_tool(p['name'],p['arguments'])
                            raw=res.content[0].text if res.content else ''
                            if res.isError:err='tool_error';note=raw
                            else:
                                try:data=json.loads(raw)
                                except ValueError:data=raw
                    save(path,dict(plan=p,response=data,error=err,note=note,utc=utc()))
        if i%5==0:print(utc(),'MCP snapshots completed',i,'of',len(groups),flush=True)
def tool(k,arm):return load('artifacts/tools/'+arm+'-'+k+'.json')
def project(tasks,order):
    for arm in order:
        todo=[]
        for t in tasks:
            k=t['id'];z=tool(k,arm)
            if z['plan'] and not z['error']:todo.append((k,t['question'],z['plan'],z['response']))
        if todo:predict_batch(arm,'answer',todo)
    code=load('private/mapping.json')
    sealed={}
    for task in tasks:
        k=task['id'];res={}
        for arm in order:
            z=tool(k,arm)
            if z['error']:a=None
            elif z['plan'] is None:a=dict(status='unavailable',values=[],inferred=[])
            else:a=completion('answer',arm,k)
            res[code[arm]]=dict(plan=z['plan'],error=z['error'],response=z['response'],answer=a)
        sealed[k]={x:res[x] for x in ['A','B']}
    freeze('artifacts/blind.json',sealed)
def main():
    verify('provenance/design.lock.json')
    check(not (base/'provenance/predictions.lock.json').exists(),'outputs already sealed')
    if not (base/'artifacts/started.json').exists():save('artifacts/started.json',dict(utc=utc(),design=digest('provenance/design.lock.json')))
    check(load('artifacts/started.json')['design']==digest('provenance/design.lock.json'),'design changed')
    order=load('private/order.json')
    tasks=load('inputs/questions.json')
    check(len(tasks)==80 and all(set(t)=={'id','question'} for t in tasks),'case count')
    plans=plans_for(tasks,order)
    asyncio.run(dispatch(plans,order))
    project(tasks,order)
    verify('provenance/design.lock.json')
    lock('provenance/predictions.lock.json',list((base/'artifacts').rglob('*.json')),design=digest('provenance/design.lock.json'))
if __name__=='__main__':main()
