from base31 import *
import re,unicodedata
def norm(q):
    return ' '.join(re.findall(r'\w+', ''.join(c for c in unicodedata.normalize('NFKD',q.casefold()) if not unicodedata.combining(c))))
def skeleton(q,args):
    for i,x in enumerate(args):
        q=re.sub(r'\b'+re.escape(x)+r'\b',['ENTITY1','ENTITY2'][i],q,flags=re.I)
    return norm(q)
ref='provenance/reference/'
b1=load(ref+'b1-entities.json')
past=[(x['question'],b1['slots'][x['id']]) for x in load(ref+'b1-questions.json')]
old=load(ref+'pilot-fixture.json')
pilot=load(ref+'pilot-questions.json')
previous=set(b1['ids'])|{n['id'] for n in old['environments']['prod']['nodes']+old['findings']}|{'F404'}
for line in pilot.values():
    for q in line:
        past.append((q,re.findall(r'\b(?:gateway|db|api|audit|F\d+)\b',q)))
b2=load(ref+'b2.json')
previous.update(b2['ids'])
previous.update(s for v in b2['past'].values() for s in v)
past.extend(b2['past'].items())
b3=load(ref+'b3.json')
previous.update(b3['ids'])
previous.update(s for v in b3['past'].values() for s in v)
past.extend(b3['past'].items())
b4=load(ref+'b4.json')
previous.update(b4['ids'])
previous.update(s for v in b4['past'].values() for s in v)
past.extend(b4['past'].items())
originals={norm(q) for q,args in past}
forms={skeleton(q,args) for q,args in past}
def fresh(pairs):
    check(len(pairs)==96,'96 questions')
    new={norm(q) for q,args in pairs}
    patterns={skeleton(q,args) for q,args in pairs}
    check(len(new)==96 and not (new&originals),'old question or repeat')
    check(len(patterns)==96 and not (patterns&forms),str(patterns&forms)+' old wording or repeated')
    return dict(unique=96,normalized_patterns=len(patterns),prior_questions=len(past),prior_patterns=len(forms),question_overlap=0,pattern_overlap=0)
