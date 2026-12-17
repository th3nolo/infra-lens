"""Experimental caller/callee check. No access to project data beyond the one returned reply."""
from dataclasses import dataclass
import json
from pathlib import Path
import re

from interpret import interpret, normalize, project, valid
from select_tool import choose


@dataclass(frozen=True)
class Config:
    one_hop_role_check: bool = False

    def __post_init__(self):
        if type(self.one_hop_role_check) is not bool:
            raise TypeError("one_hop_role_check must be a JSON boolean")

    @classmethod
    def read(cls, filename=None):
        path = Path(filename) if filename else Path(__file__).resolve().parents[1] / "config.json"
        return cls(**json.loads(path.read_text(encoding="utf-8")))


def plan_for(question, guarded_plan, config=Config()):
    if config.one_hop_role_check:
        return choose(question, guarded_plan)[0]
    return guarded_plan


UP, DOWN = "upstream", "downstream"
# The subject is replaced before folding punctuation. No identifier-specific rules.
ATOM = "namedservicehere"
ADV = r"(?:(?:directly|directamente|itself|straight|direct|mismo|misma|directas?|directos?|de forma directa|de manera directa|sin intermediarios) )*"
VERB = r"(?:calls?|invokes?|uses?|contacts?|queries|accesses|consume[sd]?|depends? (?:on|upon)|rel(?:y|ies) on|talks? to|sends? (?:requests?|calls?) to)"
ESV = r"(?:llama|invoca|usa|utiliza|necesita|consume|consulta|contacta|requiere|accede|depende|recurre)"
CALL = r"(?:calls?|requests?|traffic|invocations?|peticiones|solicitudes|llamadas|trafico|invocaciones)"
VIA = r"(?:(?:the |el |la )?(?:service|component|servicio|componente) )?"
T = VIA + ATOM
DEPTH = re.compile(r"\b(?:direct(?:ly|amente|os?|as?)?|immediate\w*|inmediat\w*|(?:one|single|first|1) (?:hop|step)|un (?:solo )?salto|primer salto|sin intermediari\w*|without (?:any |an? )?intermediar\w*|no intermediate\w*|straight|adyacentes?|adjacent)\b")
ALL = re.compile(r"\b(?:indirect\w*|transitiv\w*|every hop|any (?:distance|depth)|a cualquier (?:profundidad|distancia)|all (?:levels|hops)|todos los (?:saltos|niveles)|toda la cadena|full chain|entire chain|beyond the first|sin limite|one or more hops?|varios saltos|end to end)\b")
PATH = re.compile(r"\b(?:shortest|path|paths|route|routes|camino|caminos|ruta|rutas|trayecto|recorrido|itinerario|fewest|secuencia|sequence)\b")
REL = re.compile(r"\b(?:neighbors?|neighbours?|vecin\w*|depend\w*|call\w*|consum\w*|llam\w*|upstream|downstream|invok\w*|invoc\w*|incoming|outgoing|salientes?|entrantes?|services?|servicios?|uses?|usa\w*|utiliza\w*|contact\w*|connect\w*)\b")
NEG = re.compile(r"\b(?:except|excluding|exclude|not|neither|either|both|ambos|ambas|excepto|exclu\w*|nunca|ni|salvo|no (?!intermediate))\b")
ROLE_WORDS = (
    (UP, r"upstream|incoming|inbound|callers?|dependents?|consumers?|entrantes?|aguas arriba|dependientes|llamantes|consumidores"),
    (DOWN, r"downstream|outgoing|outbound|callees?|targets?|salientes?|aguas abajo"),
)
# Each pattern ties a predicate to the named subject. Nouns in a later
# qualification such as "including inferred calls" cannot reverse that role.
LOCAL = (
    (UP, rf"(?:call|calls|invoke|invokes|use|uses|consume|consumes|contact|contacts|access|accesses) {ADV}{T}"),
    (UP, rf"(?:depend[s]?|rely|relies) {ADV}(?:on|upon) {ADV}{T}"),
    (UP, rf"(?:dependency|dependence|reliance) (?:on|upon) {T}"),
    (UP, rf"(?:llaman?|invocan?|usan?|utilizan?|consumen?|contactan?|necesitan?|requieren?|acceden?) {ADV}(?:a |al )?{T}"),
    (UP, rf"(?:dependen|depende|dependencia) {ADV}de[l]? {T}"),
    (UP, rf"{ATOM} (?:is |gets |es ){ADV}(?:called|used|invoked|consumed|consulted|llamad[oa]|invocad[oa]|utilizad[oa]|usad[oa]) (?:by|por)"),
    (UP, rf"{CALL} {ADV}(?:to|hacia|a|al|destinadas a|dirigidas a) {T}"),
    (UP, rf"{ATOM} {ADV}(?:receives|recibe|accepts|acepta) (?:direct |directas )?{CALL}"),
    (DOWN, rf"(?:dependencies|dependencias) {ADV}(?:of|de|del) {T}"),
    (DOWN, rf"{ATOM} (?:s )?{ADV}(?:dependencies|dependencias)"),
    (DOWN, rf"{ATOM} {ADV}{VERB}"),
    (DOWN, rf"{ATOM} {ADV}(?:depends?|relies) {ADV}(?:on|upon)"),
    (DOWN, rf"{ATOM} {ADV}{ESV}"),
    (DOWN, rf"(?:called|used|invoked|consumed|contacted|llamad\w*|invocad\w*|usad\w*|utilizad\w*|consumid\w*) {ADV}(?:by|por) {T}"),
    (DOWN, rf"{CALL} {ADV}(?:from|sent by|de|del|desde|enviadas por|procedentes de) {T}"),
    (DOWN, rf"(?:de que|de cuales|de quien|a que|a cuales|a quien|que|cuales) (?:\w+ ){{0,5}}{ESV} {ADV}{T}"),
    (DOWN, rf"(?:does|can|will) {T} {ADV}(?:call|invoke|use|contact|access|depend|query|consume|reach|need|rely)"),
    (DOWN, rf"{ATOM} {ADV}(?:sends|envia|hace|realiza) (?:direct |directas )?{CALL}"),
    (DOWN, rf"{CALL} (?:que |that ){T} (?:makes|sends|envia|hace|realiza)"),
)


def literal(name):
    if not isinstance(name, str) or not name.strip():
        return None
    return re.compile(r"(?<![\w./:-])" + re.escape(name) + r"(?![\w:-]|[./]\w)")


def with_anchor(question, subject):
    pattern = literal(subject)
    if pattern is None or ATOM in normalize(question) or len(pattern.findall(question)) != 1:
        return None
    return normalize(pattern.sub(" " + ATOM + " ", question))


def resolve(question, subject):
    """Return a directed role or None. Contradictions and missing role cues fail closed."""
    q = with_anchor(question, subject)
    if not q or NEG.search(q) or PATH.search(q):
        return None
    if re.search(r"\b(?:and|or|y|o) (?:calls?|called|uses?|used|invokes?|is called|are called|depend\w*|llam\w*|usa\w*|invoc\w*|recibe\w*|envia\w*|vice versa|viceversa)\b", q):
        return None
    if re.search(rf"\b{ATOM} (?:and|or|y|o) (?!include|incluye|show|mark|marca|label|indica)", q):
        return None
    if re.search(rf"(?<!a )(?<!de )\bquien {ESV} {ADV}{T}\b", q):
        return None
    if re.search(r"\b(?:and|or|y|o) (?:are |is |son |es )?(?:receiv\w*|recib\w*|called|invoked|used|depend\w*)\b", q):
        return None
    if re.search(rf"\b(?:and|or|y|o) {T}\b", q):
        return None
    roles = {role for role, expr in ROLE_WORDS if re.search(r"\b(?:" + expr + r")\b", q)}
    # Singular Spanish inversion has different semantics from a plural verb
    # with the target as its object. Never use a bare, ambiguous "llama X".
    if re.search(rf"\b(?:a |de )?(?:que|cuales|quien\w*) (?:\w+ ){{0,4}}{ESV} {ADV}{T}\b", q):
        roles.add(DOWN)
        q = re.sub(rf"\b{ESV} {ADV}(?={T}\b)", "inversion ", q)
    for direction, pattern in LOCAL:
        if re.search(r"\b(?:" + pattern + r")\b", q):
            roles.add(direction)
    if len(roles) != 1:
        return None
    return next(iter(roles))


def abstain(reason):
    return (dict(status="unavailable", values=[], inferred=[]),
            dict(action="withheld", reason=reason))


def interpret_checked(question, plan, reply, draft, config=Config()):
    """Apply the research interpreter to an existing plan. Never dispatch or edit the plan."""
    if not config.one_hop_role_check or not valid(draft) or not plan:
        return interpret(question, plan, reply, draft)
    args = plan.get("arguments", {})
    tool = plan["name"]
    q = normalize(question)
    if tool != "infra_blast_radius":
        if tool == "infra_path":
            a, b = args.get("from"), args.get("to")
            if a != b and all(literal(x) and literal(x).search(question) for x in (a, b)):
                if PATH.search(q) or re.search(r"\b(?:between|entre|from .+ to|de .+ a|desde .+ hasta)\b", q):
                    return interpret(question, plan, reply, draft)
        if DEPTH.search(q) and REL.search(q) and not ALL.search(q):
            return abstain("no_neighborhood_evidence")
        return interpret(question, plan, reply, draft)
    subject = args.get("nodeId")
    q = with_anchor(question, subject)
    if not q:
        return abstain("subject_not_unique")
    if ALL.search(q):
        return interpret(question, plan, reply, draft)
    if not DEPTH.search(q):
        return abstain("unclear_depth")
    way = resolve(question, subject)
    if way is None:
        return abstain("unclear_role")
    try:
        answer = project(reply, subject, args.get("view") or args.get("env") or "prod", way, "direct")
    except (ValueError, KeyError, TypeError, AttributeError) as exc:
        return abstain(str(exc))
    return answer, dict(action="validated", direction=way, depth="direct", role_checked=True)
