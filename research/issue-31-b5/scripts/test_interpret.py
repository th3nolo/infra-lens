from interpret import *
from copy import deepcopy
def tests():
    total=0
    def check(c):
        nonlocal total
        if not c:raise AssertionError(total+1)
        total+=1
    q='Name the direct upstream neighbors of zebra.'
    plan={'name':'infra_blast_radius','arguments':{'nodeId':'zebra'}}
    def row(n,via,hop,way,infer=False):
        edge=[n,via] if way=='upstream' else [via,n]
        d=dict(id=n,via=via,hop=hop,direction=way,edge=dict(zip(['from','to'],edge)))
        if infer:d.update(inferred=True,reason='Unconfirmed association')
        else:d.update(evidence=dict(file='x.txt',line=2,excerpt='observation'))
        return d
    z=dict(found=True,viewKey='prod',origin=dict(id='zebra'),
           directImpacted=[row('emu','zebra',1,'upstream'),row('gnu','zebra',1,'downstream',True)],
           transitiveImpacted=[row('bat','emu',2,'upstream',True),row('lion','gnu',2,'downstream')])
    for qq,v,inf in [(q,['emu'],[]),('Quiero todos los nodos aguas arriba de zebra a cualquier profundidad.',['bat','emu'],['bat']),
            ('Lista los destinos directos aguas abajo de zebra.',['gnu'],['gnu']),
            ('What are the downstream dependencies of zebra, direct and indirect?',['gnu','lion'],['gnu'])]:
        out,meta=interpret(qq,plan,z,INVALID)
        check(out==dict(status='answer',values=v,inferred=inf) and meta['action']=='validated')
    for qq,w,h in [('Who calls zebra directly?','upstream','direct'),('Which services does zebra call directly?','downstream','direct'),
        ('¿Qué servicios dependen directamente de zebra?','upstream','direct'),('¿A qué servicios llama zebra directamente?','downstream','direct')]:
        check(scope(qq,'zebra')==(w,h))
    for bucket,field,value in [('directImpacted','direction','downstream'),('directImpacted','via','bad'),
           ('directImpacted','inferred',True),('directImpacted','evidence',None),
           ('directImpacted','hop',True),('directImpacted','edge',{'from':'zebra','to':'emu'}),
           ('transitiveImpacted','reason',' '),('transitiveImpacted','via','gnu'),('transitiveImpacted','via','typo'),
           ('transitiveImpacted','hop',3),('transitiveImpacted','hop',1),('transitiveImpacted','inferred','false'),
           ('transitiveImpacted','inferred',False),('transitiveImpacted','id','zebra')]:
        u=deepcopy(z);u[bucket][0][field]=value
        out,meta=interpret(q,plan,u,dict(status='answer',values=['emu'],inferred=[]))
        check(out==INVALID and meta['action']=='withheld')
    for patch in [dict(viewKey='test'),dict(origin=dict(id='dog')),dict(found=False),dict(impactedNodeIds=[])]:
        check(interpret(q,plan,dict(z,**patch),INVALID)[1]['action']=='withheld')
    check(interpret('Who owns zebra?',plan,z,INVALID)[1]['action']=='unrecognized')
    check(interpret('Who calls zebra directly?',dict(plan,name='infra_search'),z,INVALID)[1]['action']=='other_tool')
    check(interpret(q,plan,z,None)[0] is None)
    check(scope('List the direct upstream and downstream endpoints of zebra','zebra') is None)
    return total
if __name__=='__main__':print(tests(),'checks passed')
