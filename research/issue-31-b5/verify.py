"""Reproduce all B5 tables in a temporary folder with no network, inference or MCP calls."""
from pathlib import Path
import sys, tempfile, hashlib, subprocess
root=Path(__file__).resolve().parent
sys.path.insert(0,str(root/"scripts"))
from analyse import rebuild
from base31 import check,digest,load,verify


def verify_package():
    if (root/"SHA256SUMS").exists():
        entries=(root/"SHA256SUMS").read_text().splitlines()
        for line in entries:
            h,f=line.split("  ",1)
            check(".." not in Path(f).parts and not Path(f).is_absolute() and digest(f)==h,"archive "+f)
        print(len(entries),"file checksums verified")
    archive=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else root/"local/B4.zip"
    for test in ("test_roles","test_metrics"):
        subprocess.run([sys.executable,"-B",str(root/("scripts/"+test+".py"))],check=True)
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        work=Path(tmp)
        rebuild(archive,work)
        for f in sorted(work.iterdir()):
            check(digest(f)==digest(root/"results"/f.name),"result mismatch "+f.name)
        expected={f.name for f in (root/"results").iterdir() if f.name not in {"development.json","masked.json"}}
        check(expected=={p.name for p in work.iterdir()},"result completeness")
    print("Development replay and fresh tables reproduced without inference.")


if __name__=="__main__":verify_package()
