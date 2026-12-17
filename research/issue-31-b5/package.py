"""Export sealed synthetic data and verifier. No binary runtimes, weights or Git credentials."""
import sys,hashlib,tempfile,subprocess,zipfile
from pathlib import Path
root=Path(__file__).resolve().parent
sys.path.insert(0,str(root/"scripts"))
from base31 import check,digest,verify
from regression import ARCHIVE


def package(source,dest):
    check(digest(source)==ARCHIVE,"history")
    files={}
    for stage in ["participants","design","replies","predictions","scored"]:
        f=f"provenance/{stage}.lock.json"
        files[f]=root/f
        for s in verify(f)["files"]:files[s]=root/s
    for s in ("design.json","README.md","RESULTS.md","verify.py","package.py"):
        files[s]=root/s
    for f in (root/"results").iterdir():
        if f.is_file():files["results/"+f.name]=f
    files["local/B4.zip"]=source
    check(all(not p.is_symlink() and not Path(k).is_absolute() and ".." not in Path(k).parts and
              not k.endswith(".gguf") and "tmp/" not in k and ".git/" not in k for k,p in files.items()),"paths")
    inventory="".join(digest(p)+"  "+n+"\n" for n,p in sorted(files.items()))
    with zipfile.ZipFile(dest,"x",compression=zipfile.ZIP_DEFLATED,compresslevel=7) as z:
        for name,p in sorted(files.items()):z.write(p,name)
        z.writestr("SHA256SUMS",inventory)
    with tempfile.TemporaryDirectory(dir=root/"tmp") as tmp:
        with zipfile.ZipFile(dest) as z:
            check(z.testzip() is None,"CRC")
            z.extractall(tmp)
        subprocess.run([sys.executable,"-IB","verify.py"],cwd=tmp,check=True)
    dest.with_suffix(".zip.sha256").write_text(digest(dest)+"  "+dest.name+"\n")
    print(len(files)+1,"files verified",dest.name,digest(dest))


if __name__=="__main__":package(Path(sys.argv[1]).resolve(),Path(sys.argv[2]).resolve())
