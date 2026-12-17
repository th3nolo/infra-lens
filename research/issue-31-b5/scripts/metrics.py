"""B4 exact truth and non-collapsed outcomes for B5. No arm labels in scoring."""
from collections import Counter
from functools import lru_cache
import random
from base31 import base, load, save, verify, digest, lock, check
from judge4 import support, grade

SEED = 315217
METRICS = ("supported","unsupported","abstained","wrong","other_incorrect","invalid",
           "wrong_unsupported","grounded","correct","sufficient","correct_abstention")
GROUPS = ("neighbors","multi","other_path","blast","absent","paths","edge","disconnected",
          "all","incoming","outgoing","neighbors_en","neighbors_es","en","es","canary","prod")


def classify(k, raw):
    proof=support(k,raw)
    a=raw["answer"]
    m=grade(k,raw,a,proof)
    error=bool(raw["error"]) or m["reason"]=="invalid_completion"
    abstain=not error and m["status"]=="unavailable" and not (a["values"] or a["inferred"])
    backed=bool(m["correct"]) and not abstain
    wrong=False
    if not error and not abstain:
        t=k["truth"]
        wrong=a["status"]!=t["status"]
        for field in ("values","inferred"):
            vals=[s.strip() for s in a[field]]
            if field=="inferred" or k["cohort"]!="paths":vals.sort()
            wrong |= vals!=t[field]
    other=not (backed or m["unsupported"] or abstain or error)
    check(sum((backed,m["unsupported"],abstain,other,error))==1,"disjoint outcomes")
    return dict(**m,supported=int(backed),abstained=int(abstain),wrong=int(wrong),
        other_incorrect=int(other),invalid=int(error),wrong_unsupported=int(wrong and m["unsupported"]),
        sufficient=int(bool(proof)),correct_abstention=int(abstain and m["correct"]),proof=proof)


def member(r,g):
    if g=="all":return True
    if g=="multi":return r["kind"]=="path"
    if g=="other_path":return r["kind"] in ("edge","disconnected")
    if g=="blast":return r["cohort"]=="reach"
    if g.startswith("neighbors_"):return r["cohort"]=="neighbors" and r["language"]==g[-2:]
    return g in (r["kind"],r["cohort"],r["language"],r["environment"])


@lru_cache(maxsize=5)
def draws(n):
    rng=random.Random(SEED)
    return [tuple(rng.randrange(n) for i in range(n)) for j in range(20000)]


@lru_cache(maxsize=None)
def inference(blocks):
    sizes,diffs=map(list,zip(*blocks))
    n=len(sizes)
    obs=sum(diffs)
    ways=Counter({0:1})
    for d in diffs:
        nxt=Counter()
        for s,k in ways.items():
            nxt[s+d]+=k
            nxt[s-d]+=k
        ways=nxt
    tail=sum(w for d,w in ways.items() if abs(d)>=abs(obs))
    check(sum(ways.values())==2**n,"assignments")
    if len(set(blocks))==1:
        lo=hi=100*obs/sum(sizes)
    else:
        boot=sorted(100*sum(diffs[i] for i in indexes)/sum(sizes[i] for i in indexes) for indexes in draws(n))
        def at(p):
            j=p*(len(boot)-1)
            i=int(j)
            return boot[i]+(j-i)*(boot[i+1]-boot[i])
        lo,hi=at(.025),at(.975)
    return dict(projects=n,delta=100*obs/sum(sizes),lo=lo,hi=hi,tail=tail,assignments=2**n,p=tail/2**n,
                improved=sum(v>0 for v in diffs),tied=diffs.count(0),decreased=sum(v<0 for v in diffs))


def contrast(rows,a,b,metric):
    # First appearance in the frozen sheet, including projects contributing zero.
    by_graph={}
    for r in rows:
        block=by_graph.setdefault(r["graph"],[0,0])
        block[0]+=1
        block[1]+=r[a][metric]-r[b][metric]
    return inference(tuple(tuple(z) for z in by_graph.values()))


def score(pairs,keys):
    check(len(keys)==len(pairs)==96 and keys.keys()==pairs.keys(),"complete sample")
    rows=[]
    for k,p in pairs.items():
        truth=keys[k]
        record={f:truth[f] for f in ["kind","graph","cohort","language","environment","unit"]}
        check(sorted(p)==["X","Y","Z"],"masked arms")
        rows.append(dict(id=k,**record,**{arm:classify(truth,raw) for arm,raw in p.items()}))
    primary=[r for r in rows if member(r,"neighbors")]
    check(len(primary)==40,"primary")
    tests={a+"-"+b:contrast(primary,a,b,"grounded") for a in "XYZ" for b in "XYZ" if a!=b}
    return dict(rows=rows,primary=tests)


if __name__=="__main__":
    pred=verify("provenance/predictions.lock.json")
    verify("provenance/design.lock.json")
    verify("provenance/participants.lock.json")
    check(pred["design"]==digest("provenance/design.lock.json") and pred["replies"]==digest("provenance/replies.lock.json"),"chain")
    save("results/masked.json",score(load("artifacts/blind.json"),load("inputs/key.json")))
    lock("provenance/scored.lock.json",["results/masked.json"],predictions=digest("provenance/predictions.lock.json"))
