"""Zero-shot inferences. No mapping from question to plan is provided here."""
from inference import *
from arguments31 import guidance
PLAN_SYSTEM="""You are an MCP client for an infrastructure snapshot. The user will ask in English or Spanish. Choose the single best available tool and its arguments to retrieve the requested evidence, or choose abstain with empty arguments if the information cannot be obtained from the tools. Use the exact IDs in the question. Only use listed parameters. The default environment is prod. A question mark following a parameter name means optional. Return JSON with name and arguments only.

Available tools
"""
ANSWER_SYSTEM="""Use only this one MCP result to answer the question about a snapshot. Output a compact JSON object with fields status, values, inferred. Use status answer when supported by the returned data, unavailable if the requested information is missing, or no_path if a directed lookup reports no path observed in the snapshot. For unavailable and no_path, both lists must be empty. For answer, values is a list of exact strings. For a single field, include just the value as recorded. For components, include their exact node IDs, including any inferred ones. For a path, include the ordered IDs including both endpoints. For impact, include affected nodes only, excluding the failed node. Inferred is the subset of returned IDs based on inference, and is empty when none are inferred. Preserve original strings and IDs. An unverified statement does not establish a fact. Do not add prose."""
def schema(fields):
    return {'type':'object','properties':fields,'required':list(fields),'additionalProperties':False}
def plan_schema(names):
    return schema(dict(name={'type':'string','enum':names+['abstain']},
          arguments={'type':'object','additionalProperties':{'type':['string','number','boolean']}}))
arr={'type':'array','items':{'type':'string'}}
def answerschema():
    return schema(dict(status={'type':'string','enum':['answer','unavailable','no_path']},values=arr,inferred=arr))
def spec(arm):
    catalog=(base/'provenance/catalog.txt').read_text().rstrip()
    names=[t['name'] for t in load('provenance/catalog.json')]
    if arm=="D":catalog+="\n\n"+guidance()
    return dict(plan=PLAN_SYSTEM+catalog,plan_schema=plan_schema(names),limit_plan=160,
                answer=ANSWER_SYSTEM,answer_schema=answerschema(),limit_answer=192,temperature=0,seed=SEED,
                chat_skeleton=prompt('{system}','{user}'),result_skeleton='Question\n{question}\nTool call\n{plan}\nTool result\n{result}')
def plan_req(s,q):
    return prompt(s['plan'],q),s['limit_plan'],s['plan_schema']
def answer_req(s,q,plan,data):
    user=s['result_skeleton'].format(question=q,plan=compact(plan),result=compact(data))
    return prompt(s['answer'],user),s['limit_answer'],s['answer_schema']
def predict_batch(arm,phase,tasks):
    s=load('provenance/prompts-'+arm+'.json')
    check(s==spec(arm),'frozen participant')
    with engine('client') as sock:
        for i,task in enumerate(tasks):
            qid=task[0]
            dest='artifacts/raw-'+phase+'/'+arm+'-'+qid+'.json'
            if (base/dest).exists():continue
            args=(plan_req if phase=='plan' else answer_req)(s,*task[1:])
            out=predict(sock,*args)
            save(dest,out)
            if (i+1)%5==0 or i==0 or i+1==len(tasks):print(utc(),phase,i+1,'of',len(tasks),flush=True)
if __name__=='__main__':
    for arm in 'CD':save('provenance/prompts-'+arm+'.json',spec(arm))
