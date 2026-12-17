"""Oracle derived from directed graph edges. No participant imports."""
from novelty import *
from collections import deque,Counter,defaultdict
import random
SEED4=315217
FAMILY={'incoming':10,'outgoing':10,'edge':8,'path':8,'disconnected':4,'full_in':2,'full_out':2,'absent_in':2,'absent_out':2}
DIRECT=('incoming','outgoing')
PATHS=('edge','path','disconnected')
FULL=('full_in','full_out')
ABSENT=('absent_in','absent_out')
CANARY={('incoming',3),('incoming',8),('outgoing',3),('outgoing',8),('edge',3),('edge',7),('path',3),('disconnected',2),('full_in',2),('absent_out',1)}
def cohort(k):return 'neighbors' if k in DIRECT else 'paths' if k in PATHS else 'reach' if k in FULL else 'absent'
def kind_at(batch,n):
    mapping=[('incoming',0),('outgoing',0),('incoming',5),('outgoing',5),('edge',0),('edge',4),('path',0),('path',4),('disconnected',0),('full_in',0),('full_out',0),('absent_in',0),('absent_out',0)]
    k,b=mapping[batch]
    return k,b+n
def gold(graph,kind,args):
    present={n['id'] for n in graph['nodes']}
    if kind in ABSENT:
        check(args[0] not in present,'unknown')
        return dict(status='unavailable',values=[],inferred=[],hops=[])
    check(set(args)<=present,'present entities')
    inverse=kind in ('incoming','full_in')
    adj=defaultdict(list)
    for e in graph['edges']:
        a,b=e['from'],e['to']
        if inverse:a,b=b,a
        adj[a].append((b,e))
    start=args[0];queue=deque([(start,[])])
    reached={start};steps=[]
    while queue:
        prev,chain=queue.popleft()
        if kind in PATHS and prev==args[1]:
            return dict(status='answer',values=[start]+[s['node'] for s in chain],inferred=[],hops=chain)
        if kind in DIRECT and chain:continue
        for node,e in adj[prev]:
            if node in reached:continue
            step=dict(node=node,via=prev,hop=len(chain)+1,direction='upstream' if inverse else 'downstream',edge=e)
            reached.add(node);steps.append(step);queue.append((node,chain+[step]))
    if kind in PATHS:
        check(kind=='disconnected','path required')
        return dict(status='no_path',values=[],inferred=[],hops=[])
    return dict(status='answer',values=sorted(reached-{start}),inferred=sorted(s['node'] for s in steps if s['edge'].get('inferred')),hops=steps)
def generate():
    bank=load('inputs/bank.json')
    rng=random.Random(SEED4)
    def uid():return '%032x'%rng.getrandbits(128)
    def jobs(types):return [(k,i) for k in types for i in range(1,FAMILY[k]+1)]
    direct=jobs(DIRECT);rng.shuffle(direct)
    path=jobs(PATHS)
    while True:
        rng.shuffle(path)
        if not any(d in CANARY and p in CANARY for d,p in zip(direct,path)):break
    project_jobs=[[d,p] for d,p in zip(direct,path)]
    controls=jobs(FULL+ABSENT)
    while True:
        indices=rng.sample(range(20),8)
        if all(ctrl not in CANARY or not set(project_jobs[i])&CANARY for ctrl,i in zip(controls,indices)):break
    for i,ctrl in zip(indices,controls):project_jobs[i].append(ctrl)
    styles=['plain','compound','numeric','underscore']*5
    rng.shuffle(styles)
    words='emery duneweed basilisk cyclone meteor brooklet crystal sandpiper juniperberry peacock sapphire alexandrite citron argent olivewood seagull lapis ravenwood jasper elmwood terrier starfish macaw grassland cormorant raindrop morning squid cobbler delphi coralreef monarch beryl thunder lemonwood pebblebrook titan harp copperhead smoke plasma ebonywood cheetah condor acacia acorn agate albatross almond amber anchor angel anvil apple arrow ash atlas aurora bamboo basil beacon bear birch bison blossom boulder briar brook bronze cabin cactus canoe cedar cherry chestnut cider cinnamon cobalt comet copper coral cotton crane creek cricket crown cypress daffodil dahlia daisy dawn deer dolphin drift dune eagle ebony echo elm ember falcon feather fern finch flint flower fog forest fox frost gale garnet ginger glacier goose granite grape gull harbor hazel heather heron holly honey horse iris island ivory ivy jade jasmine juniper kingfisher lagoon lantern lark laurel lemon lilac lily lime linen lotus lynx magnolia maple marble meadow melon mint mirror mist moon moss nectar night oak oasis olive onyx opal orchid otter owl palm panda peach pear pebble pelican pepper pine plum poppy quartz raven redwood reef robin rose ruby saffron sage salmon sandal silver sparrow spruce stone sun swan thyme tiger topaz tulip violet walnut wave whale willow wren zephyr'.split()
    used=set()
    def node(style):
        for _ in range(5000):
            name=rng.choice(words)
            if style=='compound':name+='-'+rng.choice(words)
            if style=='numeric':name+=str(rng.randrange(10,990))
            if style=='underscore':name+='_'+rng.choice(words)
            if name in previous or name in used:continue
            used.add(name);return name
        raise ValueError('identifier pool')
    entries=[];key={};fixtures={};transport={}
    for i,work in enumerate(project_jobs):
        gid=uid();style=styles[i]
        x,a,b,c,d,e,f,z,unknown=[node(style) for _ in range(9)]
        pairs=[(a,x,False),(x,b,False),(c,x,True),(x,d,True),(e,a,False),(b,f,False)]
        if rng.randrange(2):pairs.append((f,z,False))
        elif rng.randrange(2):pairs.append((z,e,False))
        def build(env):
            nodes=[dict(id=n,label=n) for n in [x,a,b,c,d,e,f,z]]
            arcs=list(pairs)
            if env=='prod' and ('absent_out',1) in work:
                nodes.append(dict(id=unknown,label=unknown));arcs.append((unknown,node(style),False));v=arcs[-1][1];nodes.append(dict(id=v,label=v))
            edges=[]
            for j,(u,v,infer) in enumerate(arcs):
                if env=='canary':u,v=v,u
                link={'from':u,'to':v,'label':'calls'}
                if infer:link.update(inferred=True,reason='Connection inferred from service naming')
                else:link['evidence']=dict(file=env+'-services.yml',line=10*j+rng.randint(1,9),kind='manifest',excerpt=u+' calls '+v)
                edges.append(link)
            rng.shuffle(nodes);rng.shuffle(edges)
            return dict(nodes=nodes,edges=edges)
        envs={'prod':build('prod')}
        if set(work)&CANARY:envs['canary']=build('canary')
        fixtures[gid]=dict(project=dict(id='demo-'+gid[:8]),readOnly=True,defaultEnv='prod',environments=envs,findings=[])
        for kind,variant in work:
            env='canary' if (kind,variant) in CANARY else 'prod'
            if kind in PATHS:
                if kind=='edge':args=list(rng.choice([(a,x),(x,b)]))
                elif kind=='path':args=list(rng.choice([(a,b),(e,b),(a,f),(e,f)]))
                else:args=list(rng.choice([(b,a),(f,a),(b,e)]))
                if env=='canary':args.reverse()
            else:args=[unknown if kind in ABSENT else x]
            unit=uid();truth=gold(envs[env],kind,args)
            for lang in ['en','es']:
                question=bank[kind][variant-1][lang].replace('SOURCE',args[0]).replace('DEST',args[-1])
                qid=uid();transport[qid]=gid
                entries.append(dict(id=qid,question=question))
                key[qid]=dict(unit=unit,graph=gid,kind=kind,cohort=cohort(kind),language=lang,environment=env,style=style,variant=variant,args=args,truth=truth)
    rng.shuffle(entries)
    check(len(entries)==len(key)==96 and len(fixtures)==20,'coverage')
    fresh([(q['question'],key[q['id']]['args']) for q in entries])
    return entries,fixtures,key,transport
if __name__=='__main__':
    tasks,fixtures,key,transport=generate()
    for gid,fixture in fixtures.items():save('inputs/fixtures/'+gid+'.json',fixture)
    save('inputs/questions.json',tasks)
    save('inputs/key.json',dict(sorted(key.items())))
    save('inputs/transport.json',dict(sorted(transport.items())))
    print(len(tasks),'items across',len(fixtures),'projects')
