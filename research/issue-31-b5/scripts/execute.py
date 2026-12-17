"""One B4 client and transport. No keys or family metadata are read for inference."""
import asyncio
import random
from base31 import base, check, digest, load, lock, save, utc, verify
from run import prepare, freeze, dispatch, tool, completion, predict_batch
from select_tool import choose
from interpret import interpret
from role_policy import Config, plan_for, interpret_checked
from freeze import pinned

SEED=315217


def branches(q, baseline):
    b=baseline["plan"]
    check(plan_for(q,b)==plan_for(q,b,Config.read())==b,"default selector")
    s,why=choose(q,b)
    r=plan_for(q,b,Config(True))
    check(s==r,"frozen selector")
    return dict(B=baseline,S=dict(plan=s,decision=why),R=dict(plan=r))


def apply(q, plans, get):
    """Same entry point for new and archived records. get returns a single tool record and draft."""
    out={};meta={}
    for arm in ("B","S","R"):
        src="B" if plans[arm]["plan"]==plans["B"]["plan"] else "S"
        rec,draft=get(src)
        check(rec["plan"]==plans[arm]["plan"],"plan binding")
        inputs=(q,rec["plan"],rec["response"],draft)
        if arm=="S":
            answer,action=interpret(*inputs)
        else:
            answer,action=interpret_checked(*inputs, Config(True) if arm=="R" else Config.read())
            if arm=="B":
                check((answer,action)==interpret_checked(*inputs)==interpret(*inputs),"default interpreter")
        out[arm]=dict(plan=rec["plan"],response=rec["response"],error=rec["error"],answer=answer)
        meta[arm]=dict(source=src,interpretation=action)
    return out,meta


def schedule(rows,plans):
    order=[]
    for t in rows:
        k=t["id"]
        order.append((k,"B"))
        if plans[k]["B"]["plan"]!=plans[k]["S"]["plan"]:
            order.append((k,"S"))
    random.Random(SEED).shuffle(order)
    return order


def inventory():
    return list((base/"artifacts").rglob("*.json"))


def recorded(k,a):
    t=tool(k,a)
    if t["error"]:draft=None
    elif not t["plan"]:draft=dict(status="unavailable",values=[],inferred=[])
    else:draft=completion("answer","D",a+"-"+k)
    return t,draft


def main():
    pinned()
    design="provenance/design.lock.json"
    verify(design)
    check(load("design.json")["design_sha256"]==digest(design),"committed design fingerprint")
    check(not (base/"provenance/predictions.lock.json").exists(),"already run")
    rows=load("inputs/questions.json")
    check(len(rows)==96 and all(set(t)=={"id","question"} for t in rows),"question sheet")
    qs={t["id"]:t["question"] for t in rows}
    if not (base/"artifacts/started.json").exists():
        save("artifacts/started.json",dict(utc=utc(),design=digest(design)))
    check(load("artifacts/started.json")["design"]==digest(design),"same design")
    replies="provenance/replies.lock.json"
    if not (base/replies).exists():
        predict_batch("D","plan",list(qs.items()))
        plans={k:branches(q,prepare("D",k,q)) for k,q in qs.items()}
        freeze("artifacts/plans.json",plans)
        asyncio.run(dispatch(plans,["B"]))
        extra={k:r for k,r in plans.items() if r["B"]["plan"]!=r["S"]["plan"]}
        if extra:asyncio.run(dispatch(extra,["S"]))
        check(all(tool(k,a)["plan"]==plans[k][a]["plan"] for k,a in schedule(rows,plans)),"retrieval")
        lock(replies,inventory(),design=digest(design))
    check(verify(replies)["design"]==digest(design),"replies")
    plans=load("artifacts/plans.json")
    tasks=[]
    for k,a in schedule(rows,plans):
        t=tool(k,a)
        if t["plan"] and not t["error"]:tasks.append((a+"-"+k,qs[k],t["plan"],t["response"]))
    if tasks:predict_batch("D","answer",tasks)
    verify(replies)
    labels=load("private/mapping.json")
    pairs={};decisions={}
    for k,q in qs.items():
        res,info=apply(q,plans[k],lambda a:recorded(k,a))
        pairs[k]=dict(sorted((labels[a],z) for a,z in res.items()))
        decisions[k]=info
    freeze("artifacts/blind.json",pairs)
    freeze("artifacts/decisions.json",decisions)
    verify(design)
    lock("provenance/predictions.lock.json",inventory(),design=digest(design),replies=digest(replies))


if __name__=="__main__":main()
