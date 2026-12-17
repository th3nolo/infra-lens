"""Independent, monolingual candidate streams. No access to graphs, tools or client."""
from inference import engine, predict, prompt
from base31 import base, load, save, verify, check, utc
import sys

# The two streams receive the same abstract intent. The model never sees
# the other language, previous replies, examples of questions, or test code.
BRIEFS = {
    "incoming": ("Only services that call SOURCE directly. SOURCE receives the calls. Include inferred callers.",
                 "Solo servicios que llaman directamente a SOURCE. SOURCE recibe las llamadas. Incluye a los llamantes inferidos."),
    "outgoing": ("Only the services that SOURCE itself calls directly. SOURCE sends the calls. Include inferred targets.",
                 "Solo los servicios a los que SOURCE llama directamente. SOURCE envía las llamadas. Incluye los destinos inferidos."),
    "edge": ("Ask whether SOURCE calls DEST directly and request the shortest directed path from SOURCE to DEST, including both endpoints.",
             "Consulta si SOURCE llama directamente a DEST y pide el camino dirigido más corto de SOURCE a DEST con ambos extremos."),
    "path": ("Ask for the ordered service identifiers along the shortest directed path from SOURCE to DEST, including both endpoints.",
             "Solicita los identificadores de los servicios en orden en la ruta dirigida más corta desde SOURCE hasta DEST, con ambos extremos."),
    "disconnected": ("Request the shortest directed path from SOURCE to DEST if there is one. Do not assume any connection.",
                     "Solicita la ruta dirigida más corta desde SOURCE hasta DEST si existe. No presupongas que estén conectados."),
    "full_in": ("All upstream services affected by failure of SOURCE. Include direct and indirect dependents, also inferred ones.",
                "Todos los servicios aguas arriba afectados por un fallo de SOURCE. Incluye los dependientes directos e indirectos, también los inferidos."),
    "full_out": ("All downstream services that SOURCE calls directly and indirectly. Include inferred calls.",
                 "Todos los servicios aguas abajo a los que SOURCE llama directa e indirectamente. Incluye las llamadas inferidas."),
    "absent_in": ("Only services that depend on SOURCE in one hop. SOURCE receives calls. Include inferred links.",
                  "Solo servicios que dependen de SOURCE en un salto. SOURCE recibe llamadas. Incluye vínculos inferidos."),
    "absent_out": ("The immediate services that SOURCE invokes, without intermediaries. Include inferred links.",
                   "Solo los servicios que SOURCE invoca sin intermediarios. Incluye los enlaces inferidos.")
}
CONTEXTS = [
    ("reviewing a code change", "revisión de un cambio de código"),
    ("handover between shifts", "relevo entre turnos"),
    ("preparing a migration", "preparación de una migración"),
    ("diagnosing an incident", "diagnóstico de una incidencia"),
    ("documenting a system", "documentación de un sistema"),
    ("service maintenance", "mantenimiento de servicios"),
    ("release planning", "planificación de una versión"),
    ("tracing production traffic", "seguimiento del tráfico"),
    ("reviewing an architecture diagram", "revisión de un diagrama de arquitectura"),
    ("reviewing a proposed patch", "revisión de un parche"),
    ("a teammate's first day", "primer día de un compañero"),
    ("investigating a timeout", "investigación de un tiempo de espera"),
]
INITIAL = dict(incoming=4,outgoing=4,edge=4,path=3,disconnected=2,full_in=2,full_out=2,absent_in=2,absent_out=2)
SIZE = 6


def request_for(kind,lang,batch):
    i = ["en","es"].index(lang)
    slots = "SOURCE" if kind not in ("path","edge","disconnected") else "SOURCE, DEST"
    index = list(BRIEFS).index(kind)
    context = CONTEXTS[(batch+index*3)%len(CONTEXTS)][i]
    seed = 315217 + 10000*i + 100*index + batch
    sysmsg = (
        "Write six distinct, natural, self-contained questions a software engineer would ask in English. "
        "Use each given placeholder exactly once, in order and unchanged. Never add names. "
        "Keep the same meaning and direction. No extra requirements or answers. Vary verbs and phrasing. "
        "Return a JSON array of question strings only.",
        "Redacta seis consultas distintas, naturales y completas que haría un ingeniero en español. "
        "Usa cada marcador exactamente una vez, en orden y sin cambios. No añadas otros nombres. "
        "Conserva el sentido y la dirección. Sin requisitos adicionales ni respuestas. Varía los verbos y la redacción. "
        "Devuelve solo una lista JSON de preguntas."
    )[i]
    msg = (f"Context: {context}\nPlaceholders: {slots}\nIntent: " if not i else
           f"Contexto: {context}\nMarcadores: {slots}\nIntención: ") + BRIEFS[kind][i]
    schema = dict(type="array",minItems=SIZE,maxItems=SIZE,items=dict(type="string"))
    return prompt(sysmsg,msg), 700, schema, seed, 0.84


def path(kind,lang,batch):
    return f"provenance/writer/{kind}-{lang}-{batch:03d}.json"


def main(args):
    verify("provenance/participants.lock.json")
    check(not (base/"provenance/design.lock.json").exists(), "holdout sealed")
    if args:
        jobs=[]
        for spec in args:
            kind,lang=spec.split("/")
            first=len(list((base/"provenance/writer").glob(f"{kind}-{lang}-*.json")))
            check(first>=INITIAL[kind] and lang in ("en","es"), "finish initial batches")
            jobs.extend((kind,lang,j) for j in range(first,first+2))
    else:
        jobs=[(kind,lang,j) for kind,n in INITIAL.items() for lang in ["en","es"] for j in range(n)]
    with engine("writer") as sock:
        for i,(kind,lang,j) in enumerate(jobs,1):
            out=path(kind,lang,j)
            if (base/out).exists():continue
            result=predict(sock,*request_for(kind,lang,j))
            save(out,dict(kind=kind,lang=lang,batch=j,completion=result))
            if i==1 or i%5==0 or i==len(jobs):
                print(utc(),"writer",i,"of",len(jobs),flush=True)


if __name__ == "__main__":
    main(sys.argv[1:])
