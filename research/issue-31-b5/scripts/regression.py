"""Deterministic development replay of B4. Do not mix these records into B5."""
from pathlib import Path
from zipfile import ZipFile
import json,sys
from base31 import check,compact,digest,sha,base,save
from arguments31 import guard
from execute import branches,apply
from role_policy import Config,plan_for,interpret_checked
from metrics import classify

ARCHIVE="5fe8e1cf14beaaf432389530cee29be9bc4baff75411d56f23e8029bf8b1e9bd"


def unpack(record):
    if record["truncated"] or record["stop"]=="limit":return None
    try:return json.loads(record["text"])
    except (ValueError,TypeError):return None


def regression(archive):
    check(digest(archive)==ARCHIVE,"B4 archive hash")
    with ZipFile(archive) as z:
        def get(f):return json.loads(z.read(f))
        for line in z.read("SHA256SUMS").decode().splitlines():
            h,p=line.split("  ",1)
            check(sha(z.read(p))==h,"historical checksum "+p)
        for p in ("scripts/interpret.py","scripts/select_tool.py","scripts/judge4.py","scripts/arguments31.py","scripts/run.py"):
            check(sha(z.read(p))==digest(p),"B4 source identity "+p)
        rows=get("inputs/questions.json")
        keys=get("inputs/key.json")
        expected=get("artifacts/blind.json")
        plans=get("artifacts/plans.json")
        actions=get("artifacts/decisions.json")
        codes=get("private/mapping.json")
        past={r["id"]:r for r in get("results/masked.json")["rows"]}
        streams={tag:{} for tag in ["archived_B","unset","off","archived_S","S","R"]}
        grades=[]
        for t in rows:
            k=t["id"];q=t["question"];gold=keys[k]
            proposal=unpack(get("artifacts/raw-plan/D-"+k+".json"))
            x=proposal
            if x==dict(name="abstain",arguments={}):x=None
            elif not (isinstance(x,dict) and set(x)=={"name","arguments"} and isinstance(x["name"],str) and isinstance(x["arguments"],dict)):
                x=dict(name="__invalid__",arguments={})
            b,edits=guard(x,q)
            routes=branches(q,dict(plan=b,edits=edits,proposed=proposal))
            check(all(routes[arm]==plans[k][arm] for arm in "BS"),"guard and plans "+k)
            def raw(src):
                t=get(f"artifacts/tools/{src}-{k}.json")
                if t["error"]:draft=None
                elif not t["plan"]:draft=dict(status="unavailable",values=[],inferred=[])
                else:draft=unpack(get(f"artifacts/raw-answer/D-{src}-{k}.json"))
                return t,draft
            out,meta=apply(q,routes,raw)
            record,draft=raw("B")
            for name,args in (("unset",()),("off",(Config(False),))):
                plan=plan_for(q,b,*args)
                answer,action=interpret_checked(q,plan,record["response"],draft,*args)
                streams[name][k]=dict(plan=plan,response=record["response"],error=record["error"],answer=answer)
                check(action==actions[k]["B"]["interpretation"],"default action "+k)
            for arm in "BS":
                streams["archived_"+arm][k]=expected[k][codes[arm]]
                check(compact(out[arm])==compact(expected[k][codes[arm]]) and meta[arm]==actions[k][arm],"historical record "+k)
            for arm in "SR":streams[arm][k]=out[arm]
            row=dict(id=k,**{f:gold[f] for f in ("kind","cohort","language","environment","unit","graph")})
            for arm in "BSR":
                row[arm]=classify(gold,out[arm])
                if arm!="R":
                    check(all(row[arm][n]==v for n,v in past[k][codes[arm]].items()),"historical grade "+k)
            grades.append(row)
    data={label:compact(records).encode("utf-8") for label,records in streams.items()}
    check(data["archived_B"]==data["unset"]==data["off"],"byte-exact historical B")
    check(data["S"]==data["archived_S"],"byte-exact historical S")
    check(len(grades)==96 and sum(t["cohort"]=="neighbors" for t in grades)==40,"development sample")
    return dict(study="B4 development replay only",b4_zip_sha256=ARCHIVE,identical_off=96,
                identical_unset=96,identical_S=96,byte_counts={k:len(v) for k,v in data.items()},
                sha256={k:sha(v) for k,v in data.items()},rows=grades)


if __name__=="__main__":
    result=regression(Path(sys.argv[1]).resolve())
    save("results/development.json",result)
    print("B4 development only. 96 off, unset and original S exact.",result["sha256"])
