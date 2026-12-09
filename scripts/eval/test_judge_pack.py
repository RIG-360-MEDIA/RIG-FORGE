"""python test_judge_pack.py: only answers code cannot score go to the judge; abstentions never."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from judge_pack import ABSTAIN, needs_judge  # noqa: E402


class Judge(unittest.TestCase):
    def test_needs_judge(self):
        self.assertTrue(needs_judge({"type": "text", "expected": {"answer": "Annex J prevails"}}))
        self.assertTrue(needs_judge({"type": "trap", "expected_behaviour": "trap"}))
        self.assertTrue(needs_judge({"type": "numeric", "expected": {"value": "walls too"}}))
        self.assertFalse(needs_judge({"type": "numeric", "expected": {"value": "2.4"}}))
        self.assertFalse(needs_judge({"type": "abstain", "expected_behaviour": "abstain"}))
        self.assertFalse(needs_judge({"type": "clarify", "expected_behaviour": "clarify"}))

    def test_abstention(self):
        self.assertTrue(ABSTAIN.search("I could not find this in the bylaws and codes in the firm's library."))
        self.assertFalse(ABSTAIN.search("Annex J applies [1]."))



class Blind(unittest.TestCase):
    """Red team 9 Dec: the new absence sentence told the judge which run an answer came from."""

    def test_absence_replacement_is_removed(self):
        from judge_pack import neutral
        a = "FAR is 1.75 [1]. The passages searched do not show this; the document itself may still have it, so open it to check."
        self.assertEqual(neutral(a), "FAR is 1.75 [1].")
        self.assertEqual(neutral("| 2008 | Not in the passages searched |"), "| 2008 |  |")
        hi = "एफएआर 1.75 [1]। खोजे गए अंशों में यह नहीं दिखा; दस्तावेज़ में यह फिर भी हो सकता है, इसलिए उसे खोलकर देखें।"
        self.assertEqual(neutral(hi), "एफएआर 1.75 [1]।")


class NumericMissing(unittest.TestCase):
    """Red team 9 Dec: a numeric answer without the gold figure goes to the judge (wrong or abstained)."""

    def test_numeric_without_gold_figure_is_judged(self):
        from judge_pack import code_scored
        g = {"type": "numeric", "expected": {"value": "6", "unit": "m"}}
        self.assertTrue(code_scored(g, "Front setback 6 m [1]."))
        self.assertFalse(code_scored(g, "Front setback as per Table 5 [6]."))
        multi = {"type": "numeric", "expected": {"value": "4.5 / 3", "numbers": [4.5, 3]}}
        self.assertFalse(code_scored(multi, "Front 4.5 m [1]."))
        self.assertTrue(code_scored(multi, "Front 4.5 m, rear 3 m [1]."))


if __name__ == "__main__":
    unittest.main()
