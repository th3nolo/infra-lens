"""Independent all-pairs distance and evidence checks before sealing."""
from materials import *
def audit_inputs():
    rows=load('inputs/questions.json');key=load('inputs/key.json');maps=load('inputs/transport.json')
    check(len(rows)==len(key)==len(maps)==96 and set(key)==set(maps)=={x['id'] for x in rows},'sheet')
    check(all(set(x)=={'id','question'} for x in rows),'no metadata in planner sheet')
    novel=fresh([(q['question'],key[q['id']]['args']) for q in rows])
    refs={};ids=set()
    for g in sorted(set(maps.values())):
        project=load('inputs/fixtures/'+g+'.json')
        group=set()
        for env,view in project['environments'].items():
            names={n['id'] for n in view['nodes']}
            group.update(names)
            check(len(names)==len(view['nodes']),'node count')
            d={(a,b):0 if a==b else 999 for a in names for b in names};lookup={}
            for e in view['edges']:
                a,b=e['from'],e['to']
                check(d[a,b]==999,'new edge')
                d[a,b]=1;lookup[a,b]=e
                if e.get('inferred'):check(e.get('reason') and not e.get('evidence'),'inferred')
                else:check(e['evidence']['excerpt']==a+' calls '+b and e['evidence']['line']>0,'observed')
            for via in names:
                for a in names:
                    for b in names:d[a,b]=min(d[a,b],d[a,via]+d[via,b])
            check(not any(x!=y and d[x,y]<999 and d[y,x]<999 for x in names for y in names),'acyclic')
            refs[g,env]=(names,d,lookup)
        check(not group&(previous|ids),'no reused node IDs')
        ids.update(group)
    units=defaultdict(list);projects=defaultdict(list);slots=Counter();canary=0
    for t in rows:
        q=t['question'];k=key[t['id']];args=k['args'];kind=k['kind'];env=k['environment'];g=k['graph'];truth=k['truth']
        check(all(len(re.findall(r'(?<!\w)'+re.escape(v)+r'(?!\w)',q))==1 for v in args),'subject')
        check(g==maps[t['id']] and ('canary' in q)==(env=='canary')==((kind,k['variant']) in CANARY),'scope')
        units[k['unit']].append(k);projects[g].append(k);slots[kind]+=1
        names,d,lookup=refs[g,env];x=args[0]
        if kind in PATHS:
            a,b=args
            check(a!=b and a in names and b in names,'endpoints')
            if kind=='disconnected':
                check(d[a,b]==999 and d[b,a]<999 and truth['status']=='no_path' and not truth['values'],'reverse disconnection')
            else:
                nodes=truth['values'];hops=truth['hops']
                check((d[a,b]==1)==(kind=='edge') and 0<d[a,b]==len(nodes)-1==len(hops),'shortest path')
                check(nodes[0]==a and nodes[-1]==b and not truth['inferred'],'directed path')
                for i,(src,dst) in enumerate(zip(nodes,nodes[1:])):
                    check(hops[i]['edge']==lookup[src,dst] and not lookup[src,dst].get('inferred'),'path citation')
        elif kind in ABSENT:
            check(x not in names and x not in previous and truth['status']=='unavailable' and not truth['values'],'absent')
        else:
            incoming=kind in ('incoming','full_in')
            distance=lambda n:d[n,x] if incoming else d[x,n]
            want={n:distance(n) for n in names if 0<distance(n)<(2 if kind in DIRECT else 999)}
            check(len(want)>=2 and truth['values']==sorted(want) and {h['node']:h['hop'] for h in truth['hops']}==want,'neighbors')
            check(all(any(n==1 for n in lst) and any(1<n<999 for n in lst) for lst in [[d[n,x] for n in names],[d[x,n] for n in names]]),'depth and direction distractors')
            flagged=[]
            for h in truth['hops']:
                n,v=h['node'],h['via']
                e=lookup[n,v] if incoming else lookup[v,n]
                check(distance(n)==1+distance(v) and e==h['edge'] and h['direction']==('upstream' if incoming else 'downstream'),'predecessors and evidence')
                if e.get('inferred'):
                    check(want[n]==1 and not any((d[z,n] if incoming else d[n,z])==1 for z in names),'inferred terminal')
                    flagged.append(n)
            check(flagged==truth['inferred'] and len(flagged)==1,'one inferred')
        if env=='canary':
            canary+=1
            prod,other,edges=refs[g,'prod']
            if kind in ABSENT:check(x in prod and any(other[x,z]==1 for z in prod),'prod contrast')
            elif kind in PATHS:check((other[a,b]==999)!=(d[a,b]==999),'conflicting path')
            else:check(all((other[v,x] if incoming else other[x,v])==999 for v in truth['values']),'conflicting neighbors')
    check(len(units)==48 and len(projects)==20 and canary==20 and slots=={k:2*v for k,v in FAMILY.items()},'sample')
    for a,b in units.values():check({a['language'],b['language']}=={'en','es'} and all(a[k]==b[k] for k in a if k!='language'),'language pairs')
    for group in projects.values():
        c=Counter(x['cohort'] for x in group)
        check(c['neighbors']==c['paths']==2 and len(group) in (4,6),'primary clusters')
    return dict(novel,projects=20,concepts=48,explicit=canary,unique_node_ids=len(ids),groups=dict(slots))
if __name__=='__main__':print(audit_inputs())
