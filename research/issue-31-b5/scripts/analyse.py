"""Open the sealed grades, apply fixed gates and export reproducible paired tables."""
import csv,json,sys
from pathlib import Path
from base31 import base,load,check,compact,digest
from audit import verify_all
from decision import decision,summarize
from metrics import METRICS,GROUPS,member,contrast


def table(folder,name,rows):
    with (folder/(name+".csv")).open("w",newline="",encoding="utf-8") as f:
        w=csv.DictWriter(f,fieldnames=list(rows[0]),lineterminator="\n")
        w.writeheader()
        w.writerows(rows)


def export(rows,summary,folder,prefix):
    totals=[]
    for group,v in summary.items():
        for arm in "BSR":
            totals.append(dict(group=group,projects=v["projects"],arm=arm,n=v["n"],**v[arm]))
    table(folder,prefix+"-families",totals)
    flat=[]
    for i,r in enumerate(rows,1):
        row=dict(row=i,id=r["id"],project=r["graph"],pair=r["unit"],family=r["kind"],language=r["language"],environment=r["environment"])
        for a in "BSR":
            for f in (*METRICS,"reason","status"):
                row[a+"_"+f]=r[a][f]
        flat.append(row)
    table(folder,prefix+"-paired",flat)


def rebuild(archive,folder):
    run=verify_all(archive)
    folder.mkdir(exist_ok=True)
    mapping=load("private/mapping.json")
    masked=load("results/masked.json")
    data=load("results/development.json")
    rows=[dict({k:v for k,v in row.items() if k not in "XYZ"},**{a:row[c] for a,c in mapping.items()}) for row in masked["rows"]]
    summary=summarize(rows)
    development=summarize(data["rows"])
    export(rows,summary,folder,"fresh")
    export(data["rows"],development,folder,"development")
    estimates=[];tests={}
    for g in GROUPS:
        sub=[r for r in rows if member(r,g)]
        tests[g]={}
        for ref in "BS":
            tests[g][ref]={}
            for metric in METRICS:
                if g=="absent" and metric=="sufficient":continue
                stats=contrast(sub,"R",ref,metric)
                estimates.append(dict(group=g,contrast="R-"+ref,metric=metric,n=len(sub),**stats))
                tests[g][ref][metric]=stats
    table(folder,"paired-tests",estimates)
    primary=tests["neighbors"]["B"]["grounded"]
    check(primary==masked["primary"][mapping["R"]+"-"+mapping["B"]],"primary decoding")
    gates=decision(rows,summary,primary,True)
    table(folder,"gates",gates)
    verdict="PASS" if all(x["passed"] for x in gates) else "FAIL"
    plans=load("artifacts/plans.json")
    pred=load("artifacts/blind.json")
    meta=load("artifacts/decisions.json")
    key=load("inputs/key.json")
    questions={x["id"]:x["question"] for x in load("inputs/questions.json")}
    traces=[]
    for i,r in enumerate(rows,1):
        q=r["id"]
        for a in "BSR":
            record=pred[q][mapping[a]]
            behavior=meta[q][a]["interpretation"]
            traces.append(dict(row=i,id=q,project=r["graph"],family=r["kind"],language=r["language"],
                env=r["environment"],question=questions[q],expected=compact({k:v for k,v in key[q]["truth"].items() if k!="hops"}),
                arm=a,selection=plans[q]["S"]["decision"] if a!="B" else "baseline",
                source=meta[q][a]["source"],plan=compact(record["plan"]),error=record["error"],action=behavior["action"],
                direction=behavior.get("direction",""),role_checked=bool(behavior.get("role_checked")),withheld_reason=behavior.get("reason",""),
                answer=compact(record["answer"]),reason=r[a]["reason"],**{k:r[a][k] for k in METRICS},proof=compact(r[a]["proof"])))
    table(folder,"fresh-answers",traces)
    info=dict(verdict=verdict,gates=gates,primary=primary,summary=summary,development=development,
              run=run,archive={k:v for k,v in data.items() if k!="rows"},design=load("design.json"),
              evidence={f:digest("provenance/"+f+".lock.json") for f in ("participants","design","replies","predictions","scored")})
    (folder/"summary.json").write_text(json.dumps(info,ensure_ascii=False,indent=2)+"\n")
    print(verdict,primary)
    for gate in gates:print(gate["id"],"PASS" if gate["passed"] else "FAIL",gate["observed"])
    return info


if __name__=="__main__":
    rebuild(Path(sys.argv[1]).resolve(),base/"results")
