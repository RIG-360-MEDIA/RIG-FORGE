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
        self.assertTrue(needs_judge({"type": "clarify", "expected_behaviour": "clarify"}))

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


# ── Judge pack v2 (plan ST0.03.05) ───────────────────────────────────────────

import json  # noqa: E402
import tempfile  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.join(HERE, "..", "..")


def _write(path, rows):
    with open(path, "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")


class PackV2(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.gold = os.path.join(self.tmp, "gold.jsonl")
        _write(self.gold, [
            {"id": "up-a", "type": "numeric", "expected_behaviour": "answer", "question": "FAR for 200 sq m?",
             "expected": {"value": "1.75", "unit": "ratio", "answer": "FAR 1.75"}, "evidence": [{"quote": "150-300 1.75"}]},
            {"id": "up-b", "type": "abstain", "expected_behaviour": "abstain", "question": "Circle rate?",
             "expected": {"answer": "Abstain: no rates published.", "library_has_nothing": True}},
            {"id": "up-c", "type": "clarify", "expected_behaviour": "clarify", "question": "Setback for my house?",
             "expected": {"answer": "Ask for the plot area."}, "missing_parameters": ["plot_area"]},
        ])
        # Arm names and answer text that would reveal the arm must not reach the judge.
        self.ra = os.path.join(self.tmp, "armBaseline-rows.jsonl")
        self.rb = os.path.join(self.tmp, "armCandidate-rows.jsonl")
        _write(self.ra, [{"id": "up-a", "answer": "FAR 1.75 [1]."}, {"id": "up-b", "answer": "I could not find this in the bylaws."},
                         {"id": "up-c", "answer": "Which plot area?"}])
        _write(self.rb, [{"id": "up-a", "answer": "FAR 2.0 [1]. The passages searched do not show this; the document itself may still have it, so open it to check."},
                         {"id": "up-b", "answer": ""}, {"id": "up-c", "error": "timeout"}])
        self.out = os.path.join(self.tmp, "pack")

    def run_pack(self, config=None, chain=None):
        from judge_pack import pack_v2
        return pack_v2(self.gold, [f"armBaseline={self.ra}", f"armCandidate={self.rb}"], self.out,
                       config or os.path.join(REPO, "eval", "judge.config.json"),
                       chain or os.path.join(REPO, "eval", "configs", "prod-chain.json"))

    def test_every_written_answer_packed_and_blinded(self):
        manifest = self.run_pack()
        items = [json.loads(l) for l in open(os.path.join(self.out, "items.jsonl"), encoding="utf-8")]
        self.assertEqual(manifest["rows"], 6)
        self.assertEqual(manifest["packed"], 4)                  # every written answer, abstentions included
        self.assertEqual(manifest["not_packed_error_or_empty"], 2)
        self.assertEqual(manifest["packed"] + manifest["not_packed_error_or_empty"], manifest["rows"])
        text = open(os.path.join(self.out, "items.jsonl"), encoding="utf-8").read()
        for leak in ("armBaseline", "armCandidate", "rows.jsonl", "passages searched", '"run"'):
            self.assertNotIn(leak, text)
        self.assertEqual({i["behaviour"] for i in items}, {"answer", "abstain", "clarify"})

    def test_manifest_pins_model_and_prompt(self):
        import hashlib
        manifest = self.run_pack()
        cfg = json.load(open(os.path.join(REPO, "eval", "judge.config.json"), encoding="utf-8"))
        self.assertEqual(manifest["judge_model"], cfg["JUDGE_MODEL"])
        self.assertNotIn(cfg["JUDGE_MODEL"].lower(), ("inherit", "", "session", "default"))
        guide = open(os.path.join(REPO, cfg["JUDGE_PROMPT_FILE"]), "rb").read().replace(b"\r\n", b"\n")
        self.assertEqual(cfg["JUDGE_PROMPT_SHA"], hashlib.sha256(guide).hexdigest())
        self.assertEqual(manifest["judge_prompt_sha"], cfg["JUDGE_PROMPT_SHA"])

    def test_judge_family_equal_to_a_chain_family_is_refused(self):
        from judge_pack import JudgeConfigError
        chain = os.path.join(self.tmp, "chain.json")
        json.dump({"members": [{"provider": "x", "model": "claude-sonnet-5-5", "family": "claude"}]}, open(chain, "w"))
        with self.assertRaises(JudgeConfigError):
            self.run_pack(chain=chain)
        cfg = json.load(open(os.path.join(REPO, "eval", "judge.config.json"), encoding="utf-8"))
        bad = os.path.join(self.tmp, "judge.config.json")
        json.dump(dict(cfg, JUDGE_MODEL="inherit"), open(bad, "w"))
        with self.assertRaises(JudgeConfigError):
            self.run_pack(config=bad)
        json.dump(dict(cfg, JUDGE_PROMPT_SHA="0" * 64), open(bad, "w"))
        with self.assertRaises(JudgeConfigError):
            self.run_pack(config=bad)

    def test_merge_v2_keeps_classes_and_stated_value(self):
        from judge_pack import merge_v2
        self.run_pack()
        items = [json.loads(l) for l in open(os.path.join(self.out, "items.jsonl"), encoding="utf-8")]
        _write(os.path.join(self.out, "verdicts.jsonl"),
               [{"key": i["key"], "verdict": "CORRECT", "stated_value": "1.75", "claims": [], "citations_ok": True, "reason": "r"} for i in items[:-1]]
               + [{"key": items[-1]["key"], "verdict": "maybe"}])
        res = merge_v2(self.out)
        self.assertEqual(res["merged"], 3)
        self.assertEqual(res["rejected"], 1)
        merged = [json.loads(l) for l in open(os.path.join(self.out, "judge.jsonl"), encoding="utf-8")]
        self.assertTrue(all(m["verdict"] == "CORRECT" and m["stated_value"] == "1.75" and m["run"] in ("armBaseline", "armCandidate") for m in merged))


if __name__ == "__main__":
    unittest.main()
