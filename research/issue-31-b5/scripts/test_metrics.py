"""Counterexamples for outcome definitions and decision boundaries, without a client."""
from copy import deepcopy
import unittest
from metrics import classify, inference, METRICS
from decision import decision,summarize


def example(cohort,kind,status,values,answer,error=""):
    k=dict(cohort=cohort,kind=kind,truth=dict(status=status,values=values,inferred=[],hops=[]),
           environment="prod",args=["x","y"])
    raw=dict(error=error,plan=dict(name="infra_path"),response={},answer=answer)
    return classify(k,raw)


def outcome(status,values=None):
    return dict(status=status,values=values or [],inferred=[])


class Checks(unittest.TestCase):
    def test_invalid_is_not_abstention(self):
        m=example("neighbors","incoming","answer",["a"],None,"invalid_arguments")
        self.assertEqual((m["abstained"],m["wrong"],m["unsupported"],m["invalid"]),(0,0,0,1))

    def test_wrong_and_unsupported(self):
        m=example("neighbors","incoming","answer",["a"],outcome("answer",["b"]))
        self.assertEqual((m["wrong"],m["unsupported"],m["wrong_unsupported"]),(1,1,1))
        m=example("neighbors","incoming","answer",["a"],outcome("answer",["a"]))
        self.assertEqual((m["wrong"],m["unsupported"],m["correct"]),(0,1,0))

    def test_wrong_negative(self):
        m=example("paths","path","answer",["a","b"],outcome("no_path"))
        self.assertEqual((m["wrong"],m["unsupported"],m["other_incorrect"]),(1,0,1))

    def test_abstention(self):
        for group,status,ok in [("absent","unavailable",1),("paths","no_path",0)]:
            m=example(group,"disconnected",status,[],outcome("unavailable"))
            self.assertEqual((m["correct_abstention"],m["abstained"],m["unsupported"],m["wrong"]),(ok,1,0,0))

    def test_exact(self):
        for val in (0,-2,2):
            s=inference(((2,val),)*20)
            self.assertEqual(s["p"],1 if val==0 else 2/(2**20))
            self.assertEqual(s["lo"],val*50)
            self.assertEqual(s["hi"],val*50)
        self.assertEqual(inference(((2,1),(6,-1)))["p"],1)
        self.assertEqual(inference(((2,1),(6,0)))["delta"],12.5)

    def test_no_ties_or_tradeoffs(self):
        def m(ok,unsafe=False):
            row=dict.fromkeys(METRICS,0)
            row.update(grounded=int(ok),supported=int(ok),correct=int(ok),unsupported=int(unsafe),
                       abstained=int(not ok and not unsafe),sufficient=int(ok),proof=[])
            return row
        rows=[dict(cohort="neighbors",kind="incoming" if i%4<2 else "outgoing",language=["en","es"][i%2],
                   graph=str(i//2),environment="prod",B=m(False),S=m(i!=0,i==0),R=m(True)) for i in range(40)]
        for i in range(56):
            rows.append(dict(cohort="paths",kind="edge",language="en",graph=str(i//2),environment="prod",B=m(True),S=m(True),R=m(True)))
        primary=dict(delta=5,p=.049,lo=.0001)
        def failed(p=primary,ok=True):
            return {g["id"] for g in decision(rows,summarize(rows),p,ok) if not g["passed"]}
        self.assertFalse(failed())
        self.assertEqual(failed(dict(primary,p=.05)),{"2b"})
        self.assertEqual(failed(dict(primary,lo=0)),{"2c"})
        self.assertIn("1",failed(ok=False))
        rows[0]["S"]=m(True)
        self.assertIn("4",failed())
        rows[-1]["R"]=m(False)
        self.assertTrue({"6a","7a","7b"}<=failed())
        rows[1]["R"]=m(False,True)
        self.assertTrue({"5a","5b","6b"}<=failed())


if __name__=="__main__":unittest.main()
