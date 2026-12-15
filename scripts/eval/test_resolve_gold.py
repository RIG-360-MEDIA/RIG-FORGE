"""python test_resolve_gold.py: the gold resolver maps evidence units (file, page, quote) to
point ids of a collection (05 section 2.3), copy-aware (plan ST0.04.01)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

ROW_HEAD = "Table 3.1 Ground coverage and FAR for residential plots. Plot area (sq m) | Ground coverage (%) | F.A.R. | Front setback (m)"
PAGE4 = ("3.1.4 Residential plots in plains. The following norms apply to plotted residential development "
         "in all development areas notified under the Act, subject to the conditions in 3.1.5.")


def pt(pid, file, idx, text, page=None, page_end=None, doc="d1"):
    return {"id": pid, "fileName": file, "docId": doc, "chunkIndex": idx, "text": text, "page": page, "pageEnd": page_end}


def points():
    long_rule = ("Every building above 15 m in height shall obtain a fire safety certificate from the "
                 "Fire Service Department before the occupancy certificate is issued by the Authority.")
    return [
        pt("p1", "up.pdf", 0, PAGE4, 4, 4),
        pt("p2", "up.pdf", 1, ROW_HEAD, 5, 5),
        pt("p3", "up.pdf", 2, "| Up to 150 | 65 | 1.75 | 3.0 |\n| 150 to 300 | 60 | 2.0 | 4.5 |\n| 300 to 500 | 55 | 2.25 | 6.0 |", 5, 5),
        # A sentence split across two chunks of page 9.
        pt("p4", "up.pdf", 3, "Explanation. The ground coverage of a plot shall be computed on the net plot area after leaving the "
                              "road widening, and the permissible floor area ratio shall", 9, 9),
        pt("p5", "up.pdf", 4, "be computed on the gross plot area including the area surrendered free of cost for road widening.", 9, 9),
        pt("p6", "up.pdf", 5, long_rule, 18, 18),
        # The same document under another state's file name (a byte copy): same text, other file.
        pt("c6", "up-copy-in-uk-folder.pdf", 5, long_rule, 18, 18, doc="d2"),
        # Hindi page with Devanagari digits.
        pt("h1", "up-hindi.pdf", 0, "भूखण्ड क्षेत्रफल ३०० से ५०० वर्ग मीटर तक भू-आच्छादन ५५ प्रतिशत तथा एफ.ए.आर. २.२५ होगा।", 7, 7, doc="d3"),
        # OCR-garbled page 12.
        pt("g1", "up.pdf", 6, "Tne rnaximum heiqht of a bui1ding in hil1 areas sha11 not exceed 12 rn incIuding the parapet waII.", 12, 12),
        pt("x1", "other.pdf", 0, "Parking shall be provided at 1 ECS per 100 sq m of built-up area.", 3, 3, doc="d4"),
    ]


def unit(file, page, quote, kind="sentence"):
    return {"file": file, "page": page, "quote": quote, "kind": kind}


class Resolve(unittest.TestCase):
    def setUp(self):
        from resolve_gold import Collection
        self.c = Collection(points())

    def resolve(self, ev, same_content=()):
        from resolve_gold import resolve_unit
        return resolve_unit(ev, self.c, list(same_content))

    def test_normalise(self):
        from resolve_gold import norm
        self.assertEqual(norm("F.A.R. २.२५ होगा"), "far225होगा")
        self.assertEqual(norm("Up to  150 | 65"), "upto15065")

    def test_intact(self):
        r = self.resolve(unit("up.pdf", 18, "shall obtain a fire safety certificate from the Fire Service Department"))
        self.assertEqual(r["class"], "intact")
        self.assertIn("p6", r["point_ids"])
        self.assertGreaterEqual(r["best_similarity"], 88)

    def test_copy_cluster_joins_the_gold_unit(self):
        r = self.resolve(unit("up.pdf", 18, "shall obtain a fire safety certificate from the Fire Service Department"))
        self.assertEqual(set(r["point_ids"]), {"p6", "c6"})
        self.assertEqual(r["clusters"]["p6"], r["clusters"]["c6"])   # one credit per cluster in nDCG

    def test_found_only_in_a_listed_copy(self):
        r = self.resolve(unit("gone.pdf", 18, "shall obtain a fire safety certificate from the Fire Service Department"),
                         same_content=["up-copy-in-uk-folder.pdf"])
        self.assertEqual(r["class"], "copy")
        self.assertIn("c6", r["point_ids"])

    def test_split_across_two_chunks(self):
        q = "the permissible floor area ratio shall be computed on the gross plot area including the area surrendered"
        r = self.resolve(unit("up.pdf", 9, q))
        self.assertEqual(r["class"], "split")
        self.assertEqual(set(r["point_ids"]), {"p4", "p5"})

    def test_devanagari_digits(self):
        r = self.resolve(unit("up-hindi.pdf", 7, "300 से 500 वर्ग मीटर तक भू-आच्छादन 55 प्रतिशत तथा एफ.ए.आर. 2.25"))
        self.assertEqual(r["class"], "intact")
        self.assertEqual(r["point_ids"], ["h1"])

    def test_table_row_with_headers_in_previous_chunk(self):
        r = self.resolve(unit("up.pdf", 5, "150 to 300 60 2.0 4.5", kind="table_row"))
        self.assertEqual(r["class"], "intact")
        self.assertEqual(r["point_ids"], ["p3"])                      # the row's chunk, not the header chunk

    def test_garbled_ocr_is_text_absent(self):
        from resolve_gold import norm, partial_ratio
        q = "The maximum height of a building in hill areas shall not exceed 12 m including the parapet wall."
        sim = partial_ratio(norm(q), norm(points()[8]["text"]))
        self.assertTrue(70 <= sim < 88, sim)
        r = self.resolve(unit("up.pdf", 12, q))
        self.assertEqual(r["class"], "text-absent")
        self.assertEqual(r["point_ids"], [])
        self.assertTrue(70 <= r["best_similarity"] < 88)

    def test_page_restriction(self):
        # The quote exists, but on page 18, not on the cited page 4: not a gold unit of page 4.
        r = self.resolve(unit("up.pdf", 4, "shall obtain a fire safety certificate from the Fire Service Department"))
        self.assertEqual(r["class"], "text-absent")
        self.assertEqual(r.get("off_page_hit"), True)

    def test_file_not_in_collection(self):
        r = self.resolve(unit("missing.pdf", 1, "anything at all that is long enough"))
        self.assertEqual(r["class"], "text-absent")
        self.assertEqual(r["reason"], "file-absent")

    def test_item_rows_and_summary(self):
        from resolve_gold import resolve_items, summary
        items = [{"id": "up-a", "evidence": [unit("up.pdf", 18, "shall obtain a fire safety certificate from the Fire Service Department")],
                  "source": {"file": "up.pdf", "same_content": []}},
                 {"id": "up-b", "evidence": [unit("up.pdf", 12, "The maximum height of a building in hill areas shall not exceed 12 m")]},
                 {"id": "up-c", "expected_behaviour": "abstain"}]
        rows = list(resolve_items(items, self.c, "test"))
        self.assertEqual([(r["item_id"], r["unit"]) for r in rows], [("up-a", 0), ("up-b", 0)])
        self.assertEqual(rows[0]["collection"], "test")
        s = summary(rows)
        self.assertEqual(s["units"], 2)
        self.assertEqual(s["classes"], {"intact": 1, "text-absent": 1})


if __name__ == "__main__":
    unittest.main()
