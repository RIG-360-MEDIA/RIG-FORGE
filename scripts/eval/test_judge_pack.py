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


if __name__ == "__main__":
    unittest.main()
