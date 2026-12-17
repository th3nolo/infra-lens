"""Commit this design fingerprint before running execute.py."""
import sys,random
from base31 import base,check,digest,load,verify,save,lock,REG
from audit_inputs import audit_inputs
from freeze import pinned, BASE, REGISTRATION
from bank import collect
from materials import generate


def check_inputs():
    bank,decisions=collect(filters=["none"],finalize=True)
    check(load("inputs/bank.json")==bank and load("provenance/decisions.json")==decisions,"review ledger")
    rows,graphs,key,transport=generate()
    check(rows==load("inputs/questions.json") and transport==load("inputs/transport.json") and key==load("inputs/key.json"),"material regeneration")
    for name,fixture in graphs.items():
        check(load("inputs/fixtures/"+name+".json")==fixture,"fixture "+name)
    return audit_inputs()


if __name__=="__main__":
    pinned()
    par=verify("provenance/participants.lock.json")
    check(len(sys.argv)==2 and len(sys.argv[1])==40,"specify frozen implementation commit")
    check(not list((base/"artifacts").rglob("*.json")),"no pre-design evaluation")
    audit=check_inputs()
    labels=["X","Y","Z"]
    random.SystemRandom().shuffle(labels)
    save("private/mapping.json",dict(zip("BSR",labels)))
    paths=["eligibility.tsv","config.json","PREREGISTRATION.md","private/mapping.json","tools/offline.cjs"]
    paths.extend(base/p for p in par["files"])
    for folder in ["scripts","inputs","provenance"]:
        paths.extend(p for p in (base/folder).rglob("*") if p.is_file() and "__pycache__" not in p.parts)
    f="provenance/design.lock.json"
    lock(f,paths,audit=audit,implementation=sys.argv[1],participants=digest("provenance/participants.lock.json"))
    save("design.json",dict(registered=REGISTRATION,protocol_sha256=REG,base=BASE,
        participants=par["participant_commit"],implementation=sys.argv[1],design_sha256=digest(f),
        questions_sha256=digest("inputs/questions.json"),key_sha256=digest("inputs/key.json"),
        sealed_utc=verify(f)["utc"],audit=audit))
