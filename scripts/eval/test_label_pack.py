"""python test_label_pack.py: label agreement (red team 9 Dec, MAJOR 6) and adjudication blinding."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from label_pack import same  # noqa: E402
from adjudicate import blinded, writer_label  # noqa: E402

G = lambda ans, kind="text": {"type": kind, "expected_behaviour": "answer", "expected": {"answer": ans}}
L = lambda v: {"behaviour": "answer", "value": v}


class Agreement(unittest.TestCase):
    def test_contradictory_text_never_agrees(self):
        self.assertFalse(same(G("permitted"), L("not permitted")))
        self.assertFalse(same(G("Not permitted in the green belt"), L("Permitted in the green belt")))
        self.assertFalse(same(G("English version prevails"), L("English text of the bye-laws")))
        self.assertFalse(same(G("Not permitted within 10 km"), L("Permitted beyond 10 km")))
        self.assertFalse(same(G("No, the English text prevails"), L("No")))

    def test_identical_text_agrees(self):
        self.assertTrue(same(G("English"), L(" english ")))

    def test_numbers_and_yes_no_unchanged(self):
        num = {"type": "numeric", "expected_behaviour": "answer", "expected": {"value": "1.75"}}
        self.assertTrue(same(num, L("1.75")))
        self.assertFalse(same(num, L("2.0")))
        self.assertTrue(same(G("Yes, with conditions", "boolean"), L("yes")))
        self.assertFalse(same(G("No", "boolean"), L("yes")))


class Blinding(unittest.TestCase):
    def test_writer_and_labeller_labels_look_alike(self):
        g = {"id": "x", "expected_behaviour": "answer", "expected": {"value": "6", "unit": "m"},
             "source": {"file": "a.pdf", "page": 3}, "evidence": [{"file": "a.pdf", "page": 3, "quote": "front 6 m"}]}
        lab = {"id": "x", "behaviour": "answer", "value": "6", "unit": "m", "file": "a.pdf", "page": 3, "quote": "front 6 m",
               "citations": [], "confidence": "medium", "notes": "the table is hard to read", "category": "setback"}
        self.assertEqual(sorted(blinded(writer_label(g))), sorted(blinded(lab)))
        for k in ("confidence", "notes", "category", "citations"):
            self.assertNotIn(k, blinded(lab))



class Apply(unittest.TestCase):
    def test_variants_follow_their_base(self):
        from adjudicate import apply_decisions
        gold = [{"id": "t1", "type": "text", "expected": {"answer": "permitted"}, "expected_behaviour": "answer"},
                {"id": "t2", "type": "text", "expected": {"answer": "x"}, "expected_behaviour": "answer"},
                {"id": "n1", "type": "numeric", "expected": {"value": "2", "numbers": [2]}}]
        variants = [{"id": "t1--hi", "expected": gold[0]["expected"]}, {"id": "t2--rom", "expected": {}}, {"id": "n1--typo", "expected": gold[2]["expected"]}]
        key = {"t1": {"id": "t1", "writer": "A"}, "t2": {"id": "t2", "writer": "B"}}
        adj = {"t1": {"id": "t1", "final": "B", "same_meaning": False}, "t2": {"id": "t2", "final": "UNCLEAR"}}
        blind = {"t1": {"behaviour": "answer", "value": "not permitted", "file": "a.pdf", "page": 1, "quote": "q"}, "t2": {}}
        g, v, counts = apply_decisions(gold, variants, key, adj, blind)
        self.assertEqual([x["id"] for x in g], ["t1", "n1"])
        self.assertEqual(g[0]["expected"]["answer"], "not permitted")
        self.assertEqual([x["id"] for x in v], ["t1--hi", "n1--typo"])
        self.assertEqual(v[0]["expected"]["answer"], "not permitted")
        self.assertEqual(g[1]["expected"]["numbers"], [2])
        self.assertEqual(counts, {"kept": 0, "rewritten": 1, "dropped": 1, "variants_dropped": 1})



class Review(unittest.TestCase):
    """Independent review 9 Dec: a rewritten gold drops the writer's figures; an unknown verdict is dropped."""

    def test_rewrite_drops_writer_numbers(self):
        from adjudicate import rewrite
        g = {"id": "x", "type": "numeric", "expected": {"value": "2", "numbers": [2], "unit": "ratio"}}
        out = rewrite(g, {"behaviour": "answer", "value": "1.75", "file": "a.pdf", "page": 1, "quote": "FAR 1.75"})
        self.assertNotIn("numbers", out["expected"])
        self.assertEqual(out["expected"]["value"], "1.75")

    def test_unknown_final_is_dropped(self):
        from adjudicate import decide
        how, item = decide("x", {"id": "x"}, {"x": {"writer": "A"}}, {"x": {"final": "NEITHER"}}, {"x": {}})
        self.assertEqual((how, item), ("dropped", None))


if __name__ == "__main__":
    unittest.main()
