"""Bind all arms to the B4 code, tool sources and runtimes before generating text."""
from base31 import base, check, load, digest, lock, verify, REG
from pathlib import Path
from importlib.metadata import version
from role_policy import Config
from participant import spec
from arguments31 import checks
import test_interpret, test_select
import sys, hashlib, subprocess, shutil, os

BASE = "cf0af04e4c03ab1c78a40567e33c7c198a93a566"
REGISTRATION = "939b71c44d14827ffdbecd34b7474d606b3bfde9"


def pinned():
    check(REG=="2ce88c28db295a9cc9811601f34f40a75e9dde16470f2a660f9a1a4eb86def44","protocol")
    check(digest("scripts/interpret.py")=="0b73a2d58aefa2973c4f0c96a5f23dbbad74ffa5e150cad51736fe9e874f00e1","B3")
    check(digest("scripts/select_tool.py")=="bc0a86f97bfd71586b0eb7da4801d4bbe0edfe418b8e8b641c56cd92624c7c2a","B4")
    check(digest("scripts/judge4.py")=="973914929f574de7d13cd73bbaab7115ac52fb224d6477920acc694da29f614f","grader")
    for path,expected in load("provenance/inherited.json").items():
        check(digest(path)==expected,"B4 mismatch "+path)
    check(Config.read()==Config(False),"opt-in only")
    check(spec("D")==load("provenance/prompts-D.json"),"B2 prompt")
    check(len(load("provenance/catalog.json"))==19,"catalog")
    check(test_interpret.tests()==30 and test_select.tests()==26,"inherited tests")
    check(load("provenance/source.json")["commit"]==BASE==load("provenance/runtime.json")["commit"],"source")


def setup():
    for folder in ["tmp","tools","artifacts","private","inputs","results"]:
        (base/folder).mkdir(exist_ok=True)
    for name,expected in load("provenance/source.json")["blobs"].items():
        src=base.parents[1]/name
        dest=base/"tools"/name
        data=src.read_bytes()
        check(hashlib.sha1(b"blob %d\0"%len(data)+data).hexdigest()==expected,"git blob "+name)
        if not dest.exists():
            dest.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(src,dest)
        check(dest.read_bytes()==data,"tool source "+name)
    cfg=load("provenance/runtime.json")
    for key,file in [("client_model","client.gguf"),("writer_model","writer.gguf"),("server_sha256","llama/llama-server"),("llama_sha256","llama.tar.gz")]:
        check(digest("tools/"+file)==cfg[key],"runtime "+key)
    check(sys.version==cfg["python"] and subprocess.check_output(["node","-v"],text=True).strip()==cfg["node"],"runtime versions")
    check(all(version(k)==cfg[k] for k in ["mcp","jsonschema"]),"python packages")


def participant_paths():
    fixed=["config.json","tools/offline.cjs","PREREGISTRATION.md","provenance/inherited.json","provenance/reference/b4.json"]
    fixed+=list(load("provenance/inherited.json"))
    fixed+=["scripts/"+n+".py" for n in ["base31","freeze","materials","novelty","role_policy","test_roles","write_holdout"]]
    fixed+=["tools/"+p for p in load("provenance/source.json")["blobs"]]
    return fixed


if __name__=="__main__":
    pinned()
    setup()
    checks()
    subprocess.run([sys.executable,"-B",str(base/"scripts/test_roles.py")],check=True)
    if len(sys.argv)==2:
        check(len(sys.argv[1])==40,"participant Git commit")
        lock("provenance/participants.lock.json",participant_paths(),registration_commit=REGISTRATION,source=BASE,
             participant_commit=sys.argv[1],tests=dict(guard=11,selector=26,interpreter=30,roles=6))
        verify("provenance/participants.lock.json")
