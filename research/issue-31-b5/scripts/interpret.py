"""Evidence-constrained interpreter, usable without the evaluation harness."""
import re,unicodedata
INVALID={'status':'unavailable','values':[],'inferred':[]}
def valid(d):
    return isinstance(d,dict) and set(d)=={'status','values','inferred'} and d['status'] in ('answer','unavailable','no_path') and all(isinstance(d[k],list) and all(isinstance(v,str) for v in d[k]) for k in ('values','inferred'))
def normalize(q):
    n=''.join(c for c in unicodedata.normalize('NFKD',q.casefold()) if not unicodedata.combining(c))
    return ' '.join(re.findall(r'\w+',n))
def scope(question,node):
    """Recognize an explicit target, direction and reach. Pass all other requests through."""
    if not isinstance(node,str) or not node.strip():return
    pattern=r'(?<!\w)'+re.escape(node)+r'(?!\w)'
    if len(re.findall(pattern,question))!=1:return
    q=normalize(re.sub(pattern,' anchorpoint ',question))
    def has(expr):return re.search(r'\b(?:'+expr+r')\b',q) is not None
    if has('owner|owners|ownership|responsable|dueno|titular|propietario|severity|severidad|latencia|latency|shortest|path between|ruta entre'):return
    if has(r'indirect\w*|transitiv\w*|all hops|every hop|any depth|any distance|full chain|entire chain|whole chain|beyond the first|every level|all levels|end to end|todos los (?:niveles|saltos)|toda la cadena|cadena completa|cualquier (?:distancia|profundidad)|sin limite|varios saltos|one or more hops?'):
        depth='all'
    elif has(r'direct(?:ly|amente|os?|as?)?|immediate\w*|inmediat\w*|one hop|single hop|first hop|1 hop|un (?:solo )?salto|primer salto|sin intermediari\w*|without (?:a |an )?intermediar\w*|no intermediate\w*'):
        depth='direct'
    else:return
    up=has('upstream|aguas arriba|incoming|entrantes?|inbound')
    down=has('downstream|aguas abajo|outgoing|salientes?|outbound')
    if up and down:return
    if up or down:return ('upstream' if up else 'downstream',depth)
    # Lexical relations around the named subject, including the reversed word order in questions.
    left,right=q.split('anchorpoint',1)
    incoming=has(r'callers?|dependents?|consumers?|dependientes|llamantes|consumidores|clientes de|users of|affected by|afectad\w*|impactad\w*|if anchorpoint (?:fails|breaks|goes down)|si (?:falla|fallara|cae|cayera) anchorpoint')
    outgoing=has(r'callees?|targets of|dependencies of|dependencias de|invocad\w* por|llamad\w* por|used by|called by|invoked by|utilizad\w* por|usad\w* por|does anchorpoint|on which .{0,50}does anchorpoint')
    verb=r'(?:calls?|uses?|invokes?|access(?:es)?|contacts?|rely|relies|depends?|needs?|requiere\w*|usan?|utilizan?|llaman?|invocan?|consumen?|dependen?|necesitan?|acceden?|consumes?)'
    if re.search(r'\b'+verb+r'\b',right) and not re.search(r'\b(?:fails?|failure|falla|fallo)\b',right):
        outgoing=True
    if re.search(r'\b'+verb+r'\b',left) and not outgoing:
        if re.search(r'\b(?:de que|a que|en que|que .{0,45}(?:usa|utiliza|invoca|llama|consume|necesita|requiere)|cuales .{0,45}(?:usa|utiliza|invoca|llama|consume|necesita|requiere))\b',left) and not re.search(r'\b(?:dependen|llaman|invocan|usan|necesitan|utilizan|consumen)\b',left):
            outgoing=True
        else:incoming=True
    if incoming!=outgoing:return ('upstream' if incoming else 'downstream',depth)
def require(condition,reason):
    if not condition:raise ValueError(reason)
def nonempty(x):
    return isinstance(x,str) and bool(x.strip())
def project(payload,source,view,direction,depth):
    require(isinstance(payload,dict) and payload.get('found') is True,'missing_origin')
    require(payload.get('viewKey')==view and (payload.get('origin') or {}).get('id')==source,'scope_mismatch')
    steps={};ids=set()
    for key,first in [('directImpacted',True),('transitiveImpacted',False)]:
        bucket=payload.get(key)
        require(isinstance(bucket,list),'missing_rows')
        for row in bucket:
            require(isinstance(row,dict),'bad_row')
            node=row.get('id')
            require(nonempty(node) and node!=source and node not in ids,'duplicate_or_origin')
            ids.add(node)
            for alt,r in enumerate([row]+([row['alternateHop']] if 'alternateHop' in row else [])):
                require(isinstance(r,dict),'bad_hop')
                way=r.get('direction');hop=r.get('hop');via=r.get('via')
                require(way in ('upstream','downstream') and (node,way) not in steps,'bad_direction')
                require(type(hop) is int and hop>0 and (alt or first==(hop==1)),'bad_depth')
                require(nonempty(via) and via!=node and ((hop==1)==(via==source)),'bad_via')
                edge=r.get('edge') or {}
                ends=(node,via) if way=='upstream' else (via,node)
                require((edge.get('from'),edge.get('to'))==ends,'reversed_edge')
                flag=r.get('inferred',False)
                require(type(flag) is bool,'bad_flag')
                if flag:
                    require(nonempty(r.get('reason')) and not r.get('evidence'),'inference_without_reason_or_conflict')
                else:
                    ev=r.get('evidence') or {}
                    require(nonempty(ev.get('file')) and type(ev.get('line')) is int and ev['line']>0 and nonempty(ev.get('excerpt')) and ev.get('kind') not in ('absent','inferred'),'no_declaration')
                steps[node,way]=(hop,via,flag)
    for (node,way),(hop,via,flag) in steps.items():
        if hop>1:require(steps.get((via,way),(None,))[0]==hop-1,'missing_predecessor')
    if 'impactedNodeIds' in payload:
        require(set(payload['impactedNodeIds'])==ids|{source} and len(payload['impactedNodeIds'])==len(ids)+1,'incomplete_rows')
    values=sorted(n for (n,way),(h,v,f) in steps.items() if direction==way and (h==1 or depth=='all'))
    require(len(values)>0,'no_matching_neighbors')
    return dict(status='answer',values=values,inferred=[n for n in values if steps[n,direction][2]])
def interpret(q,plan,payload,draft):
    if not valid(draft):return draft,dict(action='invalid_draft')
    if not plan or plan.get('name')!='infra_blast_radius':return draft,dict(action='other_tool')
    args=plan.get('arguments',{})
    target=args.get('nodeId')
    detected=scope(q,target)
    if not detected:return draft,dict(action='unrecognized')
    way,depth=detected
    meta=dict(direction=way,depth=depth)
    try:
        result=project(payload,target,args.get('view') or args.get('env') or 'prod',way,depth)
        return result,dict(**meta,action='validated')
    except (ValueError,KeyError,AttributeError,TypeError) as exc:
        return dict(INVALID),dict(**meta,action='withheld',reason=str(exc))
