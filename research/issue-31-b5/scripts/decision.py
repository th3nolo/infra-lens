"""One boolean per preregistered limit. The development set can only veto."""
from metrics import member, contrast, METRICS, GROUPS
from base31 import check


def summarize(rows):
    out={}
    for g in GROUPS:
        rr=[r for r in rows if member(r,g)]
        v=dict(n=len(rr),projects=len({r["graph"] for r in rr}))
        for a in "BSR":
            v[a]={f:sum(r[a][f] for r in rr) for f in METRICS}
            v[a]["preserved"]=sum(r["B"]["correct"] and r[a]["correct"] for r in rr if member(r,"paths"))
            v[a]["path_denom"]=sum(r["B"]["correct"] for r in rr if member(r,"paths"))
            z=v[a]
            check(sum(z[f] for f in ("supported","unsupported","abstained","other_incorrect","invalid"))==len(rr),"partition "+g)
            check(z["supported"]+z["correct_abstention"]==z["correct"],"truth "+g)
        out[g]=v
    return out


def decision(rows,summary,primary,audited):
    gates=[]
    def add(key,label,ok,detail):
        gates.append(dict(id=key,limit=label,passed=bool(ok),observed=detail))
    def comp(key,label,g,metric,op,ref="B"):
        v=summary[g]
        x,y=v[ref][metric],v["R"][metric]
        ok={">":y>x,"<":y<x,"<=":y<=x,">=":y>=x}[op]
        add(key,label,ok,f'R {y}/{v["n"]} {op} {ref} {x}/{v["n"]}')
    def retain(key,label,ref,metric,group):
        original=[r for r in rows if member(r,group) and r[ref][metric]]
        kept=sum(r["R"][metric] for r in original)
        add(key,label,kept==len(original),f'{kept}/{len(original)} retained')
    add("1","Freeze integrity, production isolation, grading and default-off identity",audited,
        "All checks passed, 96/96 archived defaults reproduced" if audited else "Audit failed")
    add("2a","One-hop grounded gain",primary["delta"]>0,f'{primary["delta"]:+.2f} pp')
    add("2b","Exact two-sided p below 0.05",primary["p"]<.05,f'p = {primary["p"]:.9g}')
    add("2c","Strictly positive lower 95% bound",primary["lo"]>0,f'{primary["lo"]:+.2f} pp')
    slices=[("neighbors_en","English"),("neighbors_es","Spanish"),("incoming","Incoming"),("outgoing","Outgoing")]
    for letter,(g,name) in zip("abcd",slices):
        comp("3"+letter,name+" one-hop grounded gain",g,"grounded",">")
    comp("4","Fewer unsupported one-hop positives than frozen B4","neighbors","unsupported","<","S")
    for letter,(g,label) in zip("abc",[("all","Overall"),("neighbors","One-hop"),("paths","Path")]):
        comp("5"+letter,label+" unsupported count does not rise",g,"unsupported","<=")
    retain("6a","All B grounded answers survive","B","grounded","all")
    retain("6b","All S grounded one-hop answers survive","S","grounded","neighbors")
    retain("7a","All B correct paths survive","B","correct","paths")
    comp("7b","Path evidence holds","paths","sufficient",">=")
    comp("8a","Full-reach correctness holds","blast","correct",">=")
    comp("8b","Correct absent-node abstentions hold","absent","correct_abstention",">=")
    for letter,(g,name) in zip("abcd",slices):
        comp("9"+letter,name+" one-hop evidence gain",g,"sufficient",">")
    # The execution audit checks every full reply and plan as well.
    equal=sum(r["R"]["proof"]==r["S"]["proof"] for r in rows)
    add("9e","Exact S/R retrieval identity",audited and equal==96,f'{equal}/96 identical evidence records')
    return gates
