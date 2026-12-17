from select_tool import choose
from copy import deepcopy
def tests():
    total=0
    def test(q,args,expected=None,tool='infra_path'):
        nonlocal total
        plan=dict(name=tool,arguments=args)
        original=deepcopy(plan)
        result,reason=choose(q,plan)
        target=original if expected is None else dict(name='infra_blast_radius',arguments=expected)
        if result!=target or original!=plan or (reason=='rerouted')!=(expected is not None):
            raise AssertionError((total+1,result,reason))
        total+=1
    g={'from':'v5','to':''}
    test('Which systems call v5 directly?',g,{'nodeId':'v5'})
    test('¿Qué servicios llama v5 directamente?',dict(g,env='stage'),{'nodeId':'v5','env':'stage'})
    test('List single-hop callers of v5.',{'from':'v5','to':'v5'},{'nodeId':'v5'})
    test('Show all services downstream of v5.',{'from':'','to':'v5','view':'east'},{'nodeId':'v5','view':'east'})
    test('Enumera los vecinos inmediatos de hoja.',{'from':'hoja'},{'nodeId':'hoja'})
    test('List immediate neighbors of a.b.',{'query':'lookup'},{'nodeId':'a.b'},'infra_search')
    test('List callers of "core".',{},dict(nodeId='core'),'infra_nodes')
    test('Which services depend directly on north-hub?',{'from':'north-hub','to':'unknown','maxHops':1},dict(nodeId='north-hub'))
    for phrase in ['Shortest path from v5 to b2','List neighbors between v5 and b2','Which services directly call b2 or v5?','Ruta de v5 a b2']:
        test(phrase,{'from':'v5','to':'b2'})
    for phrase in ['Find a direct path from v5 to itself.', 'From v5 to v5, list the shortest return route.',
                   '¿Hay una ruta directa de v5 a sí mismo?', 'Which services lie on the path to v5?',
                   'Who is the owner of v5?', 'Does v5 call patch directly?', 'List the callers of v5 and z9.',
                   'What are the latency and cost of v5?', 'Which services call v5 via a cycle?','List direct calls from v5 to core.']:
        test(phrase,g)
    test('Which nodes call v5 directly?',{},None,'abstain')
    test('Which nodes call v5 directly?',{'nodeId':'v5'},None,'infra_blast_radius')
    test('List the direct callers of v5.',{'from':False,'to':''})
    if choose('List direct callers of v5.',None)[0] is not None:raise AssertionError('decline')
    return total+1
if __name__=='__main__':print(tests(),'checks passed')
