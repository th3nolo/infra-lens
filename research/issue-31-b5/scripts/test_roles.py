"""Run without inference, fixtures from either cohort, or any network calls."""
import unittest
from copy import deepcopy
from interpret import interpret
from role_policy import Config, UP, DOWN, resolve, interpret_checked, plan_for


def edge(node, way, inferred=False):
    ends = [node, "demo"] if way == UP else ["demo", node]
    row = dict(id=node, direction=way, via="demo", hop=1, edge=dict(zip(("from", "to"), ends)))
    if inferred:
        row.update(inferred=True, reason="from naming")
    else:
        row["evidence"] = dict(file="map.yml", line=1, excerpt="declaration")
    return row


class RoleTests(unittest.TestCase):
    def setUp(self):
        self.plan = dict(name="infra_blast_radius", arguments=dict(nodeId="demo"))
        self.data = dict(found=True, origin=dict(id="demo"), viewKey="prod",
                         directImpacted=[edge("caller", UP), edge("target", DOWN, True)],
                         transitiveImpacted=[])
        self.draft = dict(status="answer", values=["made-up"], inferred=[])

    def answer(self, q, enabled=True):
        return interpret_checked(q, self.plan, self.data, self.draft, Config(enabled))[0]

    def test_off(self):
        self.assertFalse(Config.read().one_hop_role_check)
        with self.assertRaises(TypeError):
            Config("false")
        q = "List the immediate neighbors of demo."
        self.assertEqual(interpret_checked(q, self.plan, self.data, self.draft),
                         interpret(q, self.plan, self.data, self.draft))
        self.assertEqual(self.answer(q, False), self.draft)
        proposed = dict(name="infra_path", arguments={"from":"demo", "to":""})
        self.assertEqual(plan_for(q, proposed), proposed)
        self.assertEqual(plan_for(q, proposed, Config(True)), self.plan)

    def test_callers(self):
        for q in ["Which services call demo directly? Include inferred calls.",
                  "Who calls demo in one hop?", "Which services depend directly on demo?",
                  "Name the direct dependents of demo.", "Name the incoming one-hop nodes of demo.",
                  "¿Qué servicios llaman a demo directamente?", "¿Quién llama directamente a demo?",
                  "¿Qué servicios dependen de demo sin intermediarios?",
                  "¿Qué servicios tienen una dependencia directa de demo?",
                  "List the services with a direct dependency on demo.",
                  "Which direct callers does demo have?"]:
            with self.subTest(q=q):
                self.assertEqual(self.answer(q), dict(status="answer", values=["caller"], inferred=[]))

    def test_targets(self):
        for q in ["Which services does demo call directly?", "List the direct calls from demo.",
                  "Name services called directly by demo.", "Which services does demo itself use in one hop?",
                  "¿A qué servicios llama demo directamente?", "¿Qué servicios invoca demo en un salto?",
                  "¿De qué servicios depende demo de forma directa?", "Enumera las dependencias directas de demo.",
                  "¿Qué servicios reciben llamadas directamente de demo?",
                  "¿Qué servicios utiliza directamente demo?", "Dime a quién llama demo directamente."]:
            with self.subTest(q=q):
                self.assertEqual(self.answer(q), dict(status="answer", values=["target"], inferred=["target"]))

    def test_unclear(self):
        for q in ["One-hop neighbors of demo?", "List the immediate links involving demo.",
                  "List direct neighbors of demo, both upstream and downstream.",
                  "Which services call demo directly or are called by it?",
                  "¿Qué servicios tienen conexiones directas con demo?",
                  "¿Qué servicios llaman a demo y reciben llamadas directas de él?",
                  "List one-hop neighbors of demo and demo.", "List direct callers of demo-alt.",
                  "Name callers of demo.", "Which services do not call demo directly?",
                  "List direct targets and callers of demo.",
                  "Which immediate peers of demo have dependencies?",
                  "List direct callers of demo and alpha.",
                  "¿Quién llama demo directamente?"]:
            with self.subTest(q=q):
                self.assertEqual(self.answer(q), dict(status="unavailable", values=[], inferred=[]))

    def test_evidence(self):
        for change in ["environment", "origin", "hop", "evidence", "direction", "inferred"]:
            with self.subTest(change=change):
                d=deepcopy(self.data)
                if change=="environment": d["viewKey"]="dev"
                elif change=="origin": d["origin"]["id"]="other"
                elif change=="hop": d["directImpacted"][0]["hop"]=2
                elif change=="evidence": del d["directImpacted"][0]["evidence"]
                elif change=="direction": d["directImpacted"][0]["direction"]=DOWN
                else: del d["directImpacted"][1]["reason"]
                a,_=interpret_checked("List demo's direct callers.",self.plan,d,self.draft,Config(True))
                self.assertEqual(a["status"],"unavailable")

    def test_paths_and_all_hops(self):
        for q,p in [("Is there a direct path from demo to unit?",dict(name="infra_path",arguments={"from":"demo","to":"unit"})),
                    ("List direct and indirect upstream dependencies of demo.", self.plan)]:
            self.assertEqual(interpret_checked(q,p,self.data,self.draft,Config(True)),interpret(q,p,self.data,self.draft))
        p=dict(name="infra_path",arguments={"from":"demo","to":"*"})
        self.assertEqual(interpret_checked("List the direct callers of demo.",p,self.data,self.draft,Config(True))[0]["status"],"unavailable")


if __name__=="__main__":
    unittest.main()
