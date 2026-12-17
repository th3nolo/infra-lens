"""Planner interface and subtractive guard. No graph, language detector, or task key."""
from base31 import *
import re
from jsonschema import Draft7Validator
CATS={t['name']:t['inputSchema'] for t in load('provenance/catalog.json')}
RULES="""Argument guidance
Include every required parameter. Copy identifiers exactly. A question mark means omit the parameter unless the user explicitly supplied its value. Do not fill in defaults. Do not pass empty placeholders. Omission lets the server apply its defaults.
env selects an environment. view selects an existing environment or child view by its actual ID and overrides env on path and impact lookups. The word "default" is not a special ID. If no environment or view was specified, omit both. Do not infer a profile, filter or limit. Do not use a requested output field as a filter unless its value is given.
Parameter reference (only use keys listed in the selected tool signature)"""
MEANINGS=dict(env="environment key", profile="deployment profile key",view="existing environment or child view key",
    nodeId="exact target node ID", findingId="exact finding ID",node="filter by linked node ID",
    fromEnv="source environment key",toEnv="destination environment key",fromView="source view key",toView="destination view key",
    viewId="explicit child view ID",tier="tier ID",area="compliance area",maxHops="maximum path length in edges",
    owner="ticket owner role",scope="ticket scope",workType="ticket work type",format="ticket output format",sev="severity filter")
def guidance():
    out=[RULES]; seen=set()
    for sc in CATS.values():
        for k,prop in sc.get('properties',{}).items():
            desc=MEANINGS.get(k,prop.get('description'))
            check(desc is not None,k)
            limits={v:w for v,w in prop.items() if v not in ['description','type']}
            line=k+' = '+desc+(' '+compact(limits) if limits else '')
            if line not in seen:out.append(line)
            seen.add(line)
    return '\n'.join(out)
def present(v,question):
    token=v if isinstance(v,str) else compact(v)
    return bool(re.search(r'(?<!\w)'+re.escape(token)+r'(?!\w)',question,flags=re.I))
def guard(plan,question):
    if not plan or plan['name'] not in CATS:return plan,[]
    spec=CATS[plan['name']];props=spec.get('properties',{}); req=spec.get('required',[])
    args={};changes=[]
    for key,value in plan['arguments'].items():
        why=None
        if key not in props:why='undeclared'
        elif key not in req:
            if value is None or isinstance(value,str) and not value.strip():why='empty'
            elif not Draft7Validator(props[key]).is_valid(value):why='schema'
            elif not present(value,question):why='not_explicit'
        if why:changes.append(dict(key=key,value=value,reason=why))
        else:args[key]=value
    return dict(name=plan['name'],arguments=args),changes
def checks():
    def case(name,values,q,expected):
        obj={'name':name,'arguments':values};first=compact(obj)
        out,changes=guard(obj,q)
        check(out=={'name':name,'arguments':expected} and compact(obj)==first,'optional guard')
        check(guard(out,q)==(out,[]),'idempotence')
    pair={'from':'z9','to':'w2'}
    case('infra_path',dict(pair,view='default',env='prod',maxHops=9,limit=4),'z9 w2',pair)
    case('infra_path',dict(pair,view='default',maxHops=2),'view default 2',dict(pair,view='default',maxHops=2))
    case('infra_path',dict(pair,env='x1',maxHops='2'),'x12 2',pair)
    case('infra_nodes',dict(env=' ',repo=None,status='bad'),'bad',{})
    case('infra_nodes',dict(env='stage',status='warn'),'entorno stage, estado warn',dict(env='stage',status='warn'))
    case('infra_blast_radius',dict(view='q8',nodeId='t7'),'vista q8',dict(view='q8',nodeId='t7'))
    case('infra_search',dict(query='',profile='guess'),'no',dict(query=''))
    case('infra_findings',dict(includeResolved=False,sev='HIGH'),'false HIGH',dict(includeResolved=False))
    case('infra_iam',dict(env='stage'),'stage',{})
    case('abstain',dict(extraneous=3),'',dict(extraneous=3))
    check(guard(None,'')==(None,[]),'decline')
    print('11 guard checks passed')
if __name__=='__main__': checks()
