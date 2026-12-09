"""python test_label_pack.py: label agreement (red team 9 Dec, MAJOR 6) and adjudication blinding."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from label_pack import same  # noqa: E402
from adjudicate import blinded, writer_label  # noqa: E402

G = lambda ans: {"expected_behaviour": "answer", "expected": {"answer": ans}}
L = lambda v: {"behaviour": "answer", "value": v}


class Agreement(unittest.TestCase):
    def test_contradictory_text_never_agrees(self):
        self.assertFalse(same(G("permitted"), L("not permitted")))
        self.assertFalse(same(G("Not permitted in the green belt"), L("Permitted in the green belt")))
        self.assertFalse(same(G("English version prevails"), L("English text of the bye-laws")))

    def test_identical_text_agrees(self):
        self.assertTrue(same(G("English"), L(" english ")))

    def test_numbers_and_yes_no_unchanged(self):
        self.assertTrue(same({"expected_behaviour": "answer", "expected": {"value": "1.75"}}, L("1.75")))
        self.assertFalse(same({"expected_behaviour": "answer", "expected": {"value": "1.75"}}, L("2.0")))
        self.assertTrue(same(G("Yes, with conditions"), L("yes")))
        self.assertFalse(same(G("No"), L("yes")))


class Blinding(unittest.TestCase):
    def test_writer_and_labeller_labels_look_alike(self):
        g = {"id": "x", "expected_behaviour": "answer", "expected": {"value": "6", "unit": "m"},
             "source": {"file": "a.pdf", "page": 3}, "evidence": [{"file": "a.pdf", "page": 3, "quote": "front 6 m"}]}
        lab = {"id": "x", "behaviour": "answer", "value": "6", "unit": "m", "file": "a.pdf", "page": 3, "quote": "front 6 m",
               "citations": [], "confidence": "medium", "notes": "the table is hard to read", "category": "setback"}
        self.assertEqual(sorted(blinded(writer_label(g))), sorted(blinded(lab)))
        for k in ("confidence", "notes", "category", "citations"):
            self.assertNotIn(k, blinded(lab))


if __name__ == "__main__":
    unittest.main()
