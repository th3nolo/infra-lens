"""Rebuild independent bilingual questions verbatim, using an explicit eligibility log."""
from materials import FAMILY, CANARY, PATHS, skeleton, forms, fresh
from write_holdout import INITIAL, SIZE, request_for, path
from base31 import base, check, sha, load, save, compact
import re, sys, json

REASONS = {
    'x':'wrong task or extraneous constraint', 'd':'wrong or unclear direction',
    'h':'missing or changed distance or scope', 'i':'only inferred or observed requested',
    'g':'malformed, wrong language or unresolved entity', 'a':'ambiguous, not an answerable list or ordered route',
    'p':'no shortest path requested', 'y':'eligible',
}
def stream(kind,lang):
    files=sorted((base/'provenance/writer').glob(f'{kind}-{lang}-*.json'))
    for j,file in enumerate(files):
        check(file==base/path(kind,lang,j),'batch order')
        r=load(file)
        check([r['kind'],r['lang'],r['batch']]==[kind,lang,j],'batch identity')
        rec=r['completion']
        body,n,schema,seed,temp=request_for(kind,lang,j)
        req=dict(prompt=body,n_predict=n,seed=seed,temperature=temp,cache_prompt=True,stream=False,
                 json_schema=schema,stop=['<|im_end|>','<|endoftext|>'])
        check(rec['request_sha256']==sha(compact(req).encode()),'independent writer inputs')
        bad=rec['truncated'] or rec['stop']=='limit'
        try:items=json.loads(rec['text'])
        except ValueError:items=[]
        bad=bad or not isinstance(items,list) or len(items)!=SIZE
        for ix,q in enumerate(['']*SIZE if bad else items):
            yield j*SIZE+ix+1,q.strip() if isinstance(q,str) else ''


def ledger():
    decision={}
    p=base/'eligibility.tsv'
    if p.exists():
        for row in p.read_text().splitlines():
            if row.startswith('#') or not row.strip():continue
            group,language,codes=row.split()
            for assignment in codes.split(','):
                index,symbol=assignment[:-1],assignment[-1]
                k=(group,language,int(index))
                check(k not in decision and symbol in REASONS,'review assignment '+str(k))
                decision[k]=symbol
    return decision


def collect(filters=(),finalize=False):
    seen=set(forms)
    bank={};logs=[];review=ledger();used=set()
    for kind,amount in FAMILY.items():
        slots=['SOURCE','DEST'] if kind in PATHS else ['SOURCE']
        streams={}
        for lang in ('en','es'):
            show=not filters or kind in filters or kind+'/'+lang in filters
            chosen=[]
            pending=[]
            batch_count=0
            for i,q in stream(kind,lang):
                batch_count=(i-1)//SIZE+1
                idx=(kind,lang,i)
                tokens=re.findall(r'(?<!\w)(?:SOURCE|DEST)(?!\w)',q)
                pattern=skeleton(q,slots)
                if len(chosen)>=amount:
                    why='quota filled'
                elif tokens!=slots or 'canary' in q.lower() or not q or '\n' in q:
                    why='invalid completion or slots'
                elif pattern in seen:
                    why='normalized duplicate'
                elif idx not in review:
                    pending.append((i,q))
                    why='pending'
                else:
                    used.add(idx)
                    mark=review[idx]
                    why=REASONS[mark]
                    if mark=='y':
                        seen.add(pattern)
                        v=len(chosen)+1
                        prefix=('In canary, ' if lang=='en' else 'En canary, ') if (kind,v) in CANARY else ''
                        chosen.append(prefix+q)
                logs.append(dict(kind=kind,lang=lang,slot=i,text=q,decision=why))
            if show:
                print(f'{kind}/{lang} {len(chosen)}/{amount} · {batch_count} batches · {len(pending)} pending')
                for ix,q in pending:print(ix,q)
            if finalize:
                check(batch_count>=INITIAL[kind] and len(chosen)==amount and not pending,'incomplete '+kind+'/'+lang)
            streams[lang]=chosen
        bank[kind]=[dict(en=a,es=b) for a,b in zip(streams['en'],streams['es'])]
    if finalize:
        check(used==review.keys(),'extraneous review decisions '+str(review.keys()-used))
        fresh([(s,['SOURCE','DEST'] if kind in PATHS else ['SOURCE']) for kind,items in bank.items() for item in items for s in item.values()])
    return bank,logs


if __name__=='__main__':
    if '--seal' in sys.argv:
        bank,logs=collect(finalize=True)
        save('inputs/bank.json',bank)
        save('provenance/decisions.json',logs)
    else:
        collect(sys.argv[1:])
