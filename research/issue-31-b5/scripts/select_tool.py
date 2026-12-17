"""Conservative pre-dispatch rule. Only the guarded proposal and raw text enter."""
import re,unicodedata
def fold(s):
    return ' '.join(re.findall(r'\w+', ''.join(c for c in unicodedata.normalize('NFD',s.casefold()) if not unicodedata.combining(c))))
def choose(question,proposal):
    def keep(reason):return proposal,reason
    if not isinstance(proposal,dict) or set(proposal)!={'name','arguments'}:return keep('no_plan')
    tool=proposal['name'];args=proposal['arguments']
    if tool=='infra_blast_radius':return keep('already_neighborhood')
    if tool not in ('infra_path','infra_search','infra_nodes','infra_findings','get_service_internals') or not isinstance(args,dict):return keep('other_or_invalid')
    if tool=='infra_path' and any(not isinstance(args.get(k,''),str) for k in ('from','to')):return keep('invalid_type')
    def literal(x):
        return isinstance(x,str) and re.fullmatch(r'[\w]+(?:[./:-][\w]+)*',x) and re.search(r'(?<!\w)'+re.escape(x)+r'(?!\w)',question)
    given={args[k] for k in ('node','nodeId','from','to') if k in args and literal(args[k])}
    if len(given)>1:return keep('two_endpoints')
    reserved={args[k] for k in ('env','view') if isinstance(args.get(k),str)}
    # Names can be explicitly quoted, mixed letters/digits or compounds.
    tokens=re.findall(r'[\w]+(?:[./:-][\w]+)*',question)
    marked={x for x in tokens if re.search(r'[^\W\d_]',x) and (re.search(r'\d',x) or re.search(r'[_./:-]',x))}
    marked.update(re.findall(r"""["'\x60“]([\w]+(?:[./:-][\w]+)*)["'\x60”]""",question))
    marked-=reserved
    # Common one-hop adjectives are not node designators.
    marked={x for x in marked if x.casefold() not in {'one-hop','single-hop','first-hop','one-step','1-hop','multi-hop','end-to-end','non-stop'}}
    ids=given|marked
    if len(ids)!=1:return keep('ambiguous_subject')
    node=next(iter(ids))
    key=r'(?<!\w)'+re.escape(node)+r'(?!\w)'
    if node in reserved or len(re.findall(key,question))!=1:return keep('ambiguous_subject')
    q=fold(re.sub(key,' componentid ',question))
    def has(expr):return re.search(r'\b(?:'+expr+r')\b',q) is not None
    if has(r'path\w*|route\w*|shortest|trajectory|between|self|itself|cycle|loop|camino\w*|ruta\w*|trayecto\w*|entre|recorrido\w*|vuelve|ciclo|si mism\w*|de vuelta|itinerario\w*|from .{0,60} to .+|desde .{0,60} hasta .+'):
        return keep('path_wording')
    if has(r'owner\w*|responsable\w*|propietari\w*|severity|gravedad|severidad|finding\w*|hallazgo\w*|latency|latencia|cost\w*|precio|p99|compliance'):return keep('nonrelational')
    relation=has(r'call\w*|neighbor\w*|neighbour\w*|depend\w*|use\w*|using|relies|rely|contact\w*|upstream|downstream|outgoing|incoming|consum\w*|affect\w*|impact\w*|invoke\w*|invoc\w*|llam\w*|servicios?|vecin\w*|aguas (?:arriba|abajo)|afect\w*|usan?|usad\w*|utiliz\w*|entrantes?|salientes?|conectad\w*')
    reach=has(r'direct\w*|indirect\w*|immediat\w*|inmediat\w*|transitiv\w*|upstream|downstream|incoming|outgoing|aguas (?:arriba|abajo)|hops?|saltos?|adjacen\w*|adyacente\w*|chain|cadena|intermedia\w*|callers?|dependents?|neighbou?rs?|vecin\w*|depth|profundidad|dependencias|dependientes')
    listing=has(r'which|what|who|list\w*|show|tell|give|identify|name|enumerate|all|every|find|trace|return|display|que|quien\w*|cual\w*|dime|dame|identifica\w*|indica\w*|enumera\w*|muestra\w*|todo\w*|toda\w*|facilita\w*|senala\w*|necesito|ver|detalla\w*')
    if not (listing and relation and reach):return keep('no_listing_intent')
    params={'nodeId':node}
    for k in ('env','view'):
        if k in args and isinstance(args[k],str) and args[k].strip():params[k]=args[k]
    return dict(name='infra_blast_radius',arguments=params),'rerouted'
