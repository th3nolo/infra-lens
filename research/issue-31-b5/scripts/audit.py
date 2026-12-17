"""Verify sealed records by replaying data transformations, without any model or server."""
from base31 import *
from inference import prompt
from collections import Counter
from execute import branches, apply
from seal import check_inputs
from freeze import pinned
from metrics import score
from regression import regression
import math,random,re

def stamp(x):return datetime.datetime.fromisoformat(x)
def raw_result(record,query,lo,hi,seed=310617,temp=0):
    check(stamp(lo)<stamp(record['utc'])<stamp(hi),'completion outside phase')
    body,limit,schema=query
    request=dict(prompt=body,n_predict=limit,seed=seed,temperature=temp,cache_prompt=True,stream=False,
        json_schema=schema,stop=['<|im_end|>','<|endoftext|>'])
    check(sha(compact(request).encode())==record['request_sha256'],'unexpected inference inputs')
    if record['truncated'] or record['stop']=='limit':return None
    try:return json.loads(record['text'])
    except (ValueError,TypeError):return None
def property_valid(value,spec):
    """Independent check of primitive constraints from this server."""
    types={'boolean':type(value) is bool,'number':type(value) in (int,float),
           'integer':type(value) in (int,float) and int(value)==value,'string':isinstance(value,str)}
    if not types[spec['type']]:return False
    if 'enum' in spec and value not in spec['enum']:return False
    for name in spec:
        if name=='minimum' and value<spec[name]:return False
        if name=='maximum' and value>spec[name]:return False
        if name=='minLength' and len(value)<spec[name]:return False
        if name=='maxLength' and len(value)>spec[name]:return False
        check(name in ('type','enum','description','minimum','maximum','minLength','maxLength','default','title'),'unhandled schema constraint '+name)
    return True
def revised(q,proposal,catalog):
    if proposal is None or proposal['name'] not in catalog:return proposal,[]
    sc=catalog[proposal['name']]
    props=sc.get('properties',{})
    allowed={}; removed=[]
    for name,v in proposal['arguments'].items():
        if name in sc.get('required',[]):allowed[name]=v;continue
        if name not in props:why='undeclared'
        elif v is None or type(v) is str and not v.strip():why='empty'
        elif not property_valid(v,props[name]):why='schema'
        else:
            literal=v if type(v) is str else json.dumps(v)
            if re.search(r'(?<!\w)'+re.escape(literal)+r'(?!\w)',q,re.I):
                allowed[name]=v;continue
            why='not_explicit'
        removed.append(dict(key=name,value=v,reason=why))
    return dict(name=proposal['name'],arguments=allowed),removed
def alternate_proof(k,t):
    # Independent construction of citation sets using serialized edge identity.
    if t['error'] or not t['plan'] or k['cohort']=='absent':return False
    d=t['response']
    if isinstance(d,dict):
        env=d.get('viewKey') or d.get('environment') or d.get('view')
        if isinstance(env,str) and env!=k['environment']:return False
        if isinstance(d.get('spec'),dict) and 'environments' in d['spec']:d=d['spec']['environments'].get(k['environment'],{})
    objs=[];todo=[d]
    while todo:
        cur=todo.pop()
        if isinstance(cur,list):todo.extend(cur)
        elif isinstance(cur,dict):
            objs.append(cur);todo.extend(cur.values())
    target=k['args'][0]
    if k['kind']=='disconnected':
        return any([x.get('from'),x.get('to')]==k['args'] and x.get('view')==k['environment'] and x.get('found') is False and x.get('reason')=='disconnected' for x in objs)
    if t['plan']['name']=='infra_path' and k['cohort']=='paths':
        if not isinstance(d,dict) or d.get('found') is not True or d.get('nodes')!=k['truth']['values'] or d.get('hopCount')!=len(k['truth']['values'])-1 or d.get('view')!=k['environment']:return False
        objs=d.get('edges',[])
    blast=t['plan']['name']=='infra_blast_radius' and k['cohort']!='paths'
    if blast:
        if not isinstance(d,dict) or not d.get('found') or (d.get('origin') or {}).get('id')!=target:return False
        pool=[(direct,x) for direct,f in [(True,'directImpacted'),(False,'transitiveImpacted')] for x in d.get(f,[])]
    else:pool=[(None,x) for x in objs]
    def fingerprint(x):
        e=x.get('edge',x)
        if not isinstance(e,dict):return None
        src=x.get('evidence') or {}
        source=('inferred',x.get('reason')) if x.get('inferred') is True else ('recorded',src.get('file'),src.get('line'),src.get('excerpt'))
        return (e.get('from'),e.get('to'),source)
    available=set()
    for direct,r in pool:
        sig=fingerprint(r)
        if blast:sig=(sig,r.get('id'),r.get('via'),r.get('direction'),r.get('hop'),direct)
        available.add(sig)
    needed=set()
    for hop in k['truth']['hops']:
        sig=fingerprint(hop['edge'])
        if blast:sig=(sig,hop['node'],hop['via'],hop['direction'],hop['hop'],hop['hop']==1)
        needed.add(sig)
    return bool(needed) and needed<=available
def regrade(answer,err,truth,proof,cohort):
    if not isinstance(answer,dict):return (0,0,0)
    status=answer.get('status')
    pos=status=='answer' or bool(answer.get('values') or answer.get('inferred'))
    valid=not err and set(answer)=={'status','values','inferred'} and all(type(answer[x]) is list and all(isinstance(y,str) for y in answer[x]) for x in ['values','inferred'])
    hit=bool(valid and status==truth['status'] and (proof or status=='unavailable') and all(Counter(s.strip() for s in answer[k])==Counter(truth[k]) for k in ['values','inferred']))
    if hit and cohort=='paths':hit=[x.strip() for x in answer['values']]==truth['values']
    return (int(hit),int(hit and status=='answer'),int(pos and not hit))

def independent_primary(rows,left,right):
    blocks={}
    for r in rows:
        if r["cohort"]=="neighbors":
            blocks.setdefault(r["graph"],[]).append(r[left]["grounded"]-r[right]["grounded"])
    check(len(blocks)==20 and all(len(v)==2 for v in blocks.values()),"clusters")
    totals=list(map(sum,blocks.values()))
    signs=[0]
    for d in totals:signs=[a+b for a in signs for b in (-d,d)]
    tail=sum(abs(s)>=abs(sum(totals)) for s in signs)
    rng=random.Random(315217)
    draws=sorted(2.5*sum(rng.choice(totals) for _ in range(20)) for _ in range(20000))
    def pct(q):
        h=19999*q;i=math.floor(h)
        return draws[i]+(h-i)*(draws[i+1]-draws[i])
    return dict(delta=2.5*sum(totals),p=tail/len(signs),tail=tail,assignments=len(signs),lo=pct(.025),hi=pct(.975))


def verify_masked():
    pinned()
    names=["participants","design","replies","predictions","scored"]
    phases={n:verify(f"provenance/{n}.lock.json") for n in names}
    for parent,child in zip(names,names[1:]):
        check(phases[child][parent]==digest(f"provenance/{parent}.lock.json"),"link "+parent)
        check(stamp(phases[parent]["utc"])<stamp(phases[child]["utc"]),"order "+parent)
    check(load("design.json")["design_sha256"]==digest("provenance/design.lock.json"),"fingerprint")
    check(check_inputs()==phases["design"]["audit"],"reference rebuild")
    for file in sorted((base/"provenance/writer").glob("*.json")):
        check(stamp(phases["participants"]["utc"])<stamp(load(file)["completion"]["utc"])<stamp(phases["design"]["utc"]),"writer chronology")
    pred=load("artifacts/blind.json");keys=load("inputs/key.json")
    masked=load("results/masked.json")
    check(masked==score(pred,keys),"rebuild masked grades")
    for row in masked["rows"]:
        k=row["id"]
        for code in "XYZ":
            t=pred[k][code]
            proof=alternate_proof(keys[k],t)
            check(int(proof)==row[code]["sufficient"],"independent citations "+k)
            actual=regrade(t["answer"],t["error"],keys[k]["truth"],proof,row["cohort"])
            check(actual==tuple(row[code][f] for f in ["correct","grounded","unsupported"]),"independent strict outcome "+k)
    for left,right in [("X","Y"),("X","Z"),("Y","Z")]:
        stats=independent_primary(masked["rows"],left,right)
        check(all(abs(masked["primary"][left+"-"+right][f]-v)<1e-9 for f,v in stats.items()),"independent test")
    print("Verified all 288 masked observations, citations, exact randomization and bootstrap.")
    return phases


def check_run(phases):
    codes=load("private/mapping.json")
    check(set(codes)==set("BSR") and set(codes.values())==set("XYZ"),"mapping")
    design=phases["design"]["utc"]
    start=load("artifacts/started.json")["utc"]
    stop=phases["replies"]["utc"]
    end=phases["predictions"]["utc"]
    check(stamp(design)<stamp(start)<stamp(stop)<stamp(end),"run phases")
    check(load("artifacts/started.json")["design"]==digest("provenance/design.lock.json"),"registered fingerprint")
    props={t["name"]:t["inputSchema"] for t in load("provenance/catalog.json")}
    prompts=load("provenance/prompts-D.json")
    sheet=load("inputs/questions.json")
    pred=load("artifacts/blind.json");decisions=load("artifacts/decisions.json")
    plans=load("artifacts/plans.json")
    check([x["id"] for x in sheet]==list(pred)==list(plans),"all rows in order")
    stamps=[];tools=[];drafts=[];order=[];active=set()
    seen={"artifacts/started.json","artifacts/plans.json"}
    for t in sheet:
        k,q=t["id"],t["question"]
        file=f"artifacts/raw-plan/D-{k}.json";seen.add(file)
        completion=load(file);stamps.append(stamp(completion["utc"]))
        x=raw_result(completion,(prompt(prompts["plan"],q),160,prompts["plan_schema"]),start,stop)
        plan=x
        if x==dict(name="abstain",arguments={}):plan=None
        elif not (isinstance(x,dict) and set(x)=={"name","arguments"} and isinstance(x["name"],str) and isinstance(x["arguments"],dict)):
            plan=dict(name="__invalid__",arguments={})
        b,edits=revised(q,plan,props)
        check(plans[k]==branches(q,dict(proposed=x,plan=b,edits=edits)),"independent plans "+k)
        records={}
        for arm in ("B","S"):
            if arm=="S" and b==plans[k]["S"]["plan"]:continue
            file=f"artifacts/tools/{arm}-{k}.json";seen.add(file)
            item=load(file);tools.append(stamp(item["utc"]));order.append((k,arm))
            p=item["plan"]
            check(p==plans[k][arm]["plan"],"binding")
            if p and p["name"] in props:
                schema=props[p["name"]];args=p["arguments"];fields=schema.get("properties",{})
                valid=set(schema.get("required",[]))<=set(args)
                valid &= all(property_valid(v,fields[z]) if z in fields else schema.get("additionalProperties",True) is not False for z,v in args.items())
                check(item["error"] in ("","tool_error") if valid else item["error"]=="invalid_arguments","schema")
            elif p:check(item["error"]=="invalid_tool","invalid plan")
            if item["error"]:draft=None
            elif not p:draft=dict(status="unavailable",values=[],inferred=[])
            else:
                user=prompts["result_skeleton"].format(question=q,plan=compact(p),result=compact(item["response"]))
                raw=load(f"artifacts/raw-answer/D-{arm}-{k}.json")
                draft=raw_result(raw,(prompt(prompts["answer"],user),192,prompts["answer_schema"]),stop,end)
                drafts.append((stamp(raw["utc"]),k,arm))
                active.add((k,arm))
            records[arm]=(item,draft)
        outputs,meta=apply(q,plans[k],records.__getitem__)
        check(meta==decisions[k] and all(outputs[a]==pred[k][codes[a]] for a in "BSR"),"interpreter replay")
        check(all(outputs["S"][f]==outputs["R"][f] for f in ("plan","response","error")) and meta["R"]["source"]==meta["S"]["source"],"B4 retrieval fixed")
    check(set(phases["replies"]["files"])==seen,"retrieval inventory")
    seen.update({"artifacts/decisions.json","artifacts/blind.json"})
    seen.update(f"artifacts/raw-answer/D-{a}-{k}.json" for k,a in active)
    check(set(phases["predictions"]["files"])==seen=={str(p.relative_to(base)) for p in (base/"artifacts").rglob("*.json")},"prediction inventory")
    check(stamps==sorted(stamps) and max(stamps)<min(tools)<=max(tools)<stamp(stop),"no early answers")
    random.Random(315217).shuffle(order)
    check([(k,a) for dt,k,a in sorted(drafts)]==[pair for pair in order if pair in active],"draft order")
    print("Verified",len(stamps),"proposals,",len(tools),"distinct plan records,",len(drafts),"drafts and all three policies.")
    return dict(proposals=len(stamps),plans=len(tools),drafts=len(drafts),changed=len(order)-len(stamps))


def verify_all(archive):
    phases=verify_masked()
    run=check_run(phases)
    dev=regression(archive)
    check(dev==load("results/development.json"),"development replay")
    return run
