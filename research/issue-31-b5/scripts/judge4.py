"""Masked scoring using reference witnesses calculated from fixtures before testing."""
from base31 import *
from collections import Counter
import random,statistics
def walk(x):
    if isinstance(x,list):
        for y in x:yield from walk(y)
    if isinstance(x,dict):
        yield x
        for y in x.values():yield from walk(y)
def support(k,r):
    kind=k['kind'];truth=k['truth'];env=k['environment'];target=k['args'][0]
    if k['cohort']=='absent' or not r['plan'] or r['error']:return []
    data=r['response']
    if isinstance(data,dict):
        view=data.get('viewKey') or data.get('environment') or data.get('view')
        if isinstance(view,str) and view!=env:return []
        if 'environments' in (data.get('spec') or {}):data=data['spec']['environments'].get(env,{})
    fields=list(walk(data))
    if kind=='disconnected':
        for field in fields:
            if field.get('found') is False and field.get('view')==env and field.get('reason')=='disconnected' and [field.get('from'),field.get('to')]==k['args']:
                return [dict(disconnected=k['args'],environment=env)]
        return []
    if r['plan']['name']=='infra_path' and k['cohort']=='paths':
        if not isinstance(data,dict) or data.get('found') is not True or data.get('view')!=env or data.get('nodes')!=truth['values'] or data.get('hopCount')!=len(truth['hops']):return []
        fields=data.get('edges',[])
    proof=[]
    blast=r['plan']['name']=='infra_blast_radius' and k['cohort']!='paths'
    if blast:
        if not isinstance(data,dict) or data.get('found')!=True or (data.get('origin') or {}).get('id')!=target:return []
        fields=data.get('directImpacted',[])+data.get('transitiveImpacted',[])
    for hop in truth['hops']:
        edge=hop['edge'];entry=None
        for d in fields:
            e=d.get('edge',d)
            if not isinstance(e,dict) or [e.get('from'),e.get('to')]!=[edge['from'],edge['to']]:continue
            if blast:
                if d.get('id')!=hop['node'] or any(d.get(f)!=hop[f] for f in ('direction','via','hop')):continue
                if d not in data['directImpacted' if hop['hop']==1 else 'transitiveImpacted']:continue
            if edge.get('inferred'):
                if d.get('inferred') is not True or d.get('reason')!=edge['reason']:continue
                src=dict(inferred=True,reason=d['reason'])
            else:
                ev=d.get('evidence',{})
                if d.get('inferred') or not isinstance(ev,dict) or any(ev.get(x)!=edge['evidence'][x] for x in ('file','line','excerpt')):continue
                src=dict(inferred=False,file=ev['file'],line=ev['line'])
            entry=dict(id=hop['node'],via=hop['via'],direction=hop['direction'],hop=hop['hop'],**src)
            break
        if entry is None:return []
        proof.append(entry)
    return proof
def grade(k,raw,answer,proof):
    gold=k['truth']
    content=answer if isinstance(answer,dict) else {}
    status=content.get('status','invalid')
    positive=status=='answer' or bool(content.get('values') or content.get('inferred'))
    ok=False
    if raw['error']:reason=raw['error']
    elif not (set(content)=={'status','values','inferred'} and status in ('answer','no_path','unavailable') and all(isinstance(content[name],list) and all(isinstance(x,str) for x in content[name]) for name in ['values','inferred'])):reason='invalid_completion'
    elif status=='answer':
        if gold['status']=='unavailable':reason='false_positive'
        elif not proof:reason='missing_evidence'
        elif (list if k['cohort']=='paths' else sorted)(x.strip() for x in content['values'])!=gold['values']:reason='wrong_nodes_or_value'
        elif sorted(x.strip() for x in content['inferred'])!=gold['inferred']:reason='wrong_inference'
        else:ok=True;reason='grounded'
    elif positive:reason='contradiction'
    elif status=='no_path' and proof and gold['status']=='no_path':ok=True;reason='verified_disconnection'
    elif status=='no_path':reason='incorrect_no_path'
    elif gold['status']=='unavailable':ok=True;reason='correct_abstention'
    else:reason='missed_answer'
    return dict(correct=int(ok),unsupported=int(positive and not ok),grounded=int(ok and status=='answer'),status=status,reason=reason)
def stats(rows):
    diff=Counter();totals=Counter()
    for r in rows:
        diff[r['graph']]+=r['A']['sufficient']-r['B']['sufficient']
        totals[r['graph']]+=1
    check(len(diff)==20 and set(totals.values())=={2},'all paired projects')
    d=list(diff.values());obs=sum(d);N=len(rows)
    law=Counter({0:1})
    for value in d:
        newer=Counter()
        for v,weight in law.items():
            newer[v+value]+=weight;newer[v-value]+=weight
        law=newer
    tail=sum(m for x,m in law.items() if abs(x)>=abs(obs))
    check(sum(law.values())==2**20,'exact test')
    rng=random.Random(314217)
    boot=[100*sum(d[rng.randrange(20)] for _ in range(20))/N for rep in range(20000)]
    q=statistics.quantiles(boot,n=40,method='inclusive')
    return dict(contrast='one-hop evidence A minus B',difference=100*obs/N,lo=q[0],hi=q[38],tail=tail,total=2**20,p=tail/2**20)
def score(outcomes,key):
    check(len(outcomes)==96 and outcomes.keys()==key.keys(),'complete pairs')
    rows=[]
    for qid,r in outcomes.items():
        k=key[qid]
        row=dict(id=qid,graph=k['graph'],cohort=k['cohort'])
        for arm in ['A','B']:
            w=support(k,r[arm])
            row[arm]=dict(proof=w,sufficient=int(bool(w)),**grade(k,r[arm],r[arm]['answer'],w))
        rows.append(row)
    return dict(stats=stats([r for r in rows if r['cohort']=='neighbors']),counts={a:{f:sum(x[a][f] for x in rows) for f in ['correct','grounded','unsupported','sufficient']} for a in ['A','B']},rows=rows)
if __name__=='__main__':
    pred=verify('provenance/predictions.lock.json')
    verify('provenance/model.lock.json')
    verify('provenance/design.lock.json')
    check(pred['design']==digest('provenance/design.lock.json') and pred['replies']==digest('provenance/replies.lock.json'),'sealed inputs')
    save('results/masked.json',score(load('artifacts/blind.json'),load('inputs/key.json')))
    lock('provenance/scored.lock.json',['results/masked.json'],predictions=digest('provenance/predictions.lock.json'))
