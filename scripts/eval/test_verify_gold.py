"""python test_verify_gold.py: the gold quote check accepts true quotes despite
PDF text quirks and rejects quotes or figures that are not on the page."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from verify_gold import found, norm, value_in  # noqa: E402

PAGE = """3.1.4 Ground coverage and F.A.R.
Plot area (sq m)   Ground coverage (%)   F.A.R.
Up to 150          65                    1.75
150 to 300         60                    2.0
भूखण्ड क्षेत्रफल ३०० से ५०० तक  ५५  २.२५"""


class Check(unittest.TestCase):
    def test_exact_and_whitespace(self):
        self.assertTrue(found("150 to 300 60 2.0", PAGE))
        self.assertTrue(found("Ground  coverage and\nF.A.R.", PAGE))

    def test_devanagari_digits(self):
        self.assertTrue(found("300 से 500 तक 55 2.25", PAGE))
        self.assertEqual(norm("२.२५"), "2.25")

    def test_wrong_quote_rejected(self):
        self.assertFalse(found("150 to 300 60 2.5 for commercial plots in hills", PAGE))
        self.assertFalse(found("Up to 200 70 1.5", PAGE))

    def test_spacing_inside_words(self):
        self.assertTrue(found("Ground cover age (%)", PAGE.replace("coverage", "cover age")))
        self.assertTrue(found("Groundcoverage(%)", PAGE))

    def test_value_in_quote(self):
        self.assertTrue(value_in("2.0", ["150 to 300 60 2.0"]))
        self.assertTrue(value_in("2", ["150 to 300 60 2.0"]))
        self.assertTrue(value_in("2.25", ["३०० से ५०० तक ५५ २.२५"]))
        self.assertFalse(value_in("2.5", ["150 to 300 60 2.0"]))
        self.assertFalse(value_in("", ["x"]))


# ── Gold schema v2 (plan ST0.03.03): defects G1-G6 as mandatory fields ───────

def v2_item(**over):
    """A valid v2 numeric item; tests change one field at a time."""
    it = {
        "id": "up-fact-fire-cert-height", "type": "numeric", "category": "fact", "language": "en",
        "question": "Above what height does a building need a fire certificate?",
        "case": {"state": "Uttar Pradesh"}, "expected_behaviour": "answer",
        "expected": {"value": "15", "unit": "m", "answer": "Above 15 m.", "alternatives": [15], "computed": False},
        "source": {"file": "up.pdf", "page": 18, "legal_status": "notified", "legal_status_basis": "page"},
        "evidence": [{"file": "up.pdf", "page": 18, "quote": "buildings above 15 m height shall obtain a fire certificate"}],
        "ambiguous": False, "wording": "page", "overlap": 0.2,
        "labelling": {"method": "two-blind-agents+adjudicator", "labeller_ids": ["L1", "L2"], "adjudicated": False, "page_image_checked": True},
        "author": "gold-labeller", "created": "2026-12-15",
    }
    for k, v in over.items():
        it[k] = v
    return it


class SchemaV2(unittest.TestCase):
    def setUp(self):
        from gold_v2 import violations
        self.v = violations

    def codes(self, it):
        return {c for c, _ in self.v(it)}

    def test_valid_item_has_no_violation(self):
        self.assertEqual(self.v(v2_item()), [])

    def test_g1_reference_answer_required_for_every_behaviour(self):
        it = v2_item(type="clarify", expected_behaviour="clarify", expected={"answer": ""}, missing_parameters=["plot_area"])
        self.assertIn("G1", self.codes(it))
        it = v2_item(type="abstain", expected_behaviour="abstain", expected={"library_has_nothing": True})
        self.assertIn("G1", self.codes(it))

    def test_g2_abstain_needs_evidence_of_absence(self):
        base = {"answer": "Abstain: the bye-laws publish no circle rates."}
        it = v2_item(type="abstain", expected_behaviour="abstain", expected=dict(base))
        self.assertIn("G2", self.codes(it))
        ok1 = v2_item(type="abstain", expected_behaviour="abstain", expected=dict(base, abstain_evidence=[{"family": "UP bye-laws 2025", "why": "defines Rc, gives no rate"}]))
        ok2 = v2_item(type="abstain", expected_behaviour="abstain", expected=dict(base, library_has_nothing=True))
        self.assertNotIn("G2", self.codes(ok1))
        self.assertNotIn("G2", self.codes(ok2))
        fp = v2_item(type="abstain", expected_behaviour="false_premise", expected=dict(base))
        self.assertIn("G2", self.codes(fp))

    def test_g3_legal_status_required(self):
        it = v2_item(source={"file": "up.pdf", "page": 18})
        self.assertIn("G3", self.codes(it))
        it = v2_item(source={"file": "up.pdf", "page": 18, "legal_status": "maybe", "legal_status_basis": "page"})
        self.assertIn("G3", self.codes(it))

    def test_g4_ambiguous_only_on_clarify_items(self):
        self.assertIn("G4", self.codes(v2_item(ambiguous=True)))
        self.assertIn("G4", self.codes(v2_item(ambiguous=None)))
        ok = v2_item(type="clarify", expected_behaviour="clarify", ambiguous=True, missing_parameters=["road_width"],
                     expected={"answer": "Ask for the road width: 1.5 below 9 m, 2.0 from 9 m."})
        self.assertNotIn("G4", self.codes(ok))

    def test_g5_alternatives_and_parts(self):
        exp = dict(v2_item()["expected"])
        del exp["alternatives"]
        self.assertIn("G5", self.codes(v2_item(expected=exp)))
        mixed = v2_item(expected={"value": "Kerala 2 m; TN 1.5 m", "unit": "mixed", "answer": "Kerala 2 m, TN 1.5 m.", "alternatives": [2], "computed": False})
        self.assertIn("G5", self.codes(mixed))
        parts = [{"label": "Kerala", "value": "2", "unit": "m", "alternatives": [2]}, {"label": "Tamil Nadu", "value": "1.5", "unit": "m", "alternatives": [1.5]}]
        ok = v2_item(expected={"value": "Kerala 2 m; TN 1.5 m", "unit": "mixed", "answer": "Kerala 2 m, TN 1.5 m.", "parts": parts, "computed": False})
        self.assertNotIn("G5", self.codes(ok))

    def test_g6_clarify_lists_missing_parameters(self):
        it = v2_item(type="clarify", expected_behaviour="clarify", ambiguous=True, expected={"answer": "Ask for the plot area."})
        self.assertIn("G6", self.codes(it))

    def test_unit_enum_and_aliases(self):
        from gold_v2 import normalise_unit
        self.assertEqual(normalise_unit("sq.yd"), "sq yd")
        self.assertEqual(normalise_unit("percent of circle rate of the plot"), "percent")
        self.assertEqual(normalise_unit("ECS per 100 sqm covered area"), "ECS per 100 sqm")
        self.assertEqual(normalise_unit("FAR as printed (3.00)"), "ratio")
        self.assertIsNone(normalise_unit("bananas"))
        self.assertIn("S4", self.codes(v2_item(expected=dict(v2_item()["expected"], unit="bananas"))))

    def test_trap_resolution_required(self):
        it = v2_item(type="trap", expected_behaviour="trap", expected={"answer": "Abstain: no in-force table."})
        self.assertIn("S6", self.codes(it))

    def test_wording_overlap_and_labelling(self):
        self.assertIn("LEX", self.codes(v2_item(wording="architect")))
        self.assertIn("LEX", self.codes(v2_item(overlap=None)))
        self.assertIn("LAB", self.codes(v2_item(labelling={"method": "one-agent", "labeller_ids": ["L1"], "page_image_checked": True})))
        self.assertIn("LAB", self.codes(v2_item(labelling={"method": "two-blind-agents+adjudicator", "labeller_ids": ["L1", "L1"], "page_image_checked": True})))
        self.assertIn("LAB", self.codes(v2_item(labelling={"method": "two-blind-agents+adjudicator", "labeller_ids": ["L1", "L2"], "page_image_checked": False})))

    def test_overlap_is_token_jaccard(self):
        from gold_v2 import token_overlap
        self.assertEqual(token_overlap("FAR for 200 sq m", "the FAR for 200 sq m plots"), round(5 / 7, 3))
        self.assertEqual(token_overlap("एफएआर १.७५", "एफएआर 1.75"), 1.0)
        self.assertEqual(token_overlap("", "x"), 0.0)

    def test_schema_file_and_unit_file_agree(self):
        import json
        here = os.path.dirname(os.path.abspath(__file__))
        schema = json.load(open(os.path.join(here, "..", "..", "eval", "gold-schema-v2.json"), encoding="utf-8"))
        units = json.load(open(os.path.join(here, "..", "..", "eval", "units-v2.json"), encoding="utf-8"))
        unit_enum = schema["$defs"]["unit"]["enum"]
        self.assertEqual(sorted(unit_enum), sorted(units["units"]))
        for alias, target in units["aliases"].items():
            self.assertIn(target, units["units"], alias)


class AutoV11(unittest.TestCase):
    """gold_v11.py auto: only script-fillable fields, every change logged."""

    def run_auto(self, it):
        from gold_v11 import auto_fields
        log = []
        return auto_fields(it, log), log

    def test_far_printed_x100_and_unit_alias(self):
        it = {"id": "wes-goa-spc-far", "type": "numeric", "category": "table_conditions", "expected_behaviour": "answer",
              "question": "Goa SPC FAR?", "expected": {"value": "300", "unit": "ratio", "answer": "FAR 300 (3.0)"},
              "evidence": [{"file": "g.pdf", "page": 80, "quote": "SPC 300"}], "source": {"file": "g.pdf", "page": 80, "status": "notified"}}
        out, log = self.run_auto(it)
        self.assertEqual(out["expected"]["alternatives"], [300.0, 3.0])
        self.assertEqual(out["source"]["legal_status"], "notified")
        self.assertEqual(out["source"]["legal_status_basis"], "registry")
        self.assertNotIn("alternatives", it["expected"])          # input not changed
        yd = dict(it, expected={"value": "125 sq.yd", "unit": "sq yd", "answer": "125 sq yd"})
        out, _ = self.run_auto(yd)
        self.assertEqual(out["expected"]["unit"], "sq yd")
        self.assertEqual(out["expected"]["alternatives"], [125.0])
        self.assertTrue(any(r["field"] == "overlap" for r in log))

    def test_guidance_source_left_for_labellers(self):
        it = {"id": "wes-cg-r1-min-plot", "type": "numeric", "category": "fact", "expected_behaviour": "answer", "question": "q?",
              "expected": {"value": "100", "unit": "sqm", "answer": "100 sq m"}, "source": {"file": "tbp.pdf", "page": 3, "status": "guidance"}}
        out, _ = self.run_auto(it)
        self.assertNotIn("legal_status", out["source"])

    def test_false_premise_clarify_and_legacy_labelling(self):
        from gold_v2 import violations
        fp = {"id": "eas-fp-x", "type": "abstain", "category": "false_premise", "expected_behaviour": "abstain", "question": "q?"}
        out, _ = self.run_auto(fp)
        self.assertEqual(out["expected_behaviour"], "false_premise")
        cl = {"id": "uka-clar-x", "type": "clarify", "category": "underspecified", "expected_behaviour": "clarify", "question": "q?",
              "missing": ["plot_area"], "expected": {"answer": "Ask for the plot area."}, "language": "en"}
        out, _ = self.run_auto(cl)
        self.assertEqual(out["missing_parameters"], ["plot_area"])
        self.assertTrue(out["ambiguous"])
        self.assertIn("LAB", {c for c, _ in violations(out)})
        self.assertNotIn("LAB", {c for c, _ in violations(out, legacy_ok=True)})
        self.assertEqual([c for c, _ in violations(out, legacy_ok=True)], [])


# The CI eval step runs this file; the gold resolver's tests (plan ST0.04.01)
# ride along until the workflow lists test_resolve_gold.py itself.
from test_resolve_gold import Resolve  # noqa: E402,F401


if __name__ == "__main__":
    unittest.main()
