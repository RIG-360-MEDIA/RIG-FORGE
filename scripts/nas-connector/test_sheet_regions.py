"""Plan ST6.03.01: python test_sheet_regions.py (no dependencies).

Twelve sheet layouts seen in the office's spreadsheets, each with the header
and region boundaries written by hand. Threshold: 12 of 12 (HARD for E10).
"""
import unittest

from sheets import Grid, detect_regions


def regions(rows, merged=(), formulas=None, name="Sheet1"):
    return detect_regions(Grid(name, rows, list(merged), formulas or {}))


def bounds(r):
    return (r.top, r.left, r.bottom, r.right)


class SheetRegions(unittest.TestCase):
    def test_01_simple_header_and_rows(self):
        [r] = regions([["Plot", "Area", "FAR"], ["A-1", 450, 1.8], ["A-2", 520.5, 2.0]])
        self.assertEqual(bounds(r), (0, 0, 2, 2))
        self.assertEqual([c.header for c in r.columns], ["Plot", "Area", "FAR"])
        self.assertEqual(r.data_rows, (1, 2))
        self.assertEqual([c.type for c in r.columns], ["text", "number", "number"])

    def test_02_merged_two_level_header(self):
        rows = [["Floor", "Area (sq m)", None, "Remarks"],
                [None, "Proposed", "Permissible", None],
                ["Ground", 210, 225, "ok"],
                ["First", 210, 225, ""]]
        [r] = regions(rows, merged=[(0, 1, 0, 2), (0, 0, 1, 0), (0, 3, 1, 3)])
        self.assertEqual(r.header_rows, (0, 1))
        self.assertEqual([c.header for c in r.columns],
                         ["Floor", "Area (sq m) / Proposed", "Area (sq m) / Permissible", "Remarks"])
        self.assertEqual(r.columns[1].unit, "sq m")
        self.assertEqual(r.data_rows, (2, 3))

    def test_03_two_tables_one_above_the_other(self):
        rows = [["Plot", "Area"], ["A-1", 450], [None, None], ["Floor", "Height"], ["G", 3.6], ["F1", 3.3]]
        a, b = regions(rows)
        self.assertEqual(bounds(a), (0, 0, 1, 1))
        self.assertEqual(bounds(b), (3, 0, 5, 1))
        self.assertEqual([c.header for c in b.columns], ["Floor", "Height"])

    def test_04_two_tables_side_by_side(self):
        rows = [["Plot", "Area", None, "Floor", "Height"], ["A-1", 450, None, "G", 3.6], ["A-2", 500, None, "F1", 3.3]]
        a, b = regions(rows)
        self.assertEqual(bounds(a), (0, 0, 2, 1))
        self.assertEqual(bounds(b), (0, 3, 2, 4))

    def test_05_totals_row(self):
        [r] = regions([["Floor", "Area"], ["G", 210], ["F1", 190], ["Total", 400]])
        self.assertEqual(r.total_rows, (3,))
        self.assertEqual(r.data_rows, (1, 2, 3))

    def test_06_hindi_headers(self):
        [r] = regions([["भूखंड संख्या", "क्षेत्रफल (वर्ग मीटर)", "एफ.ए.आर."], ["12", 300, 1.5], ["13", 320, 1.5], ["कुल", 620, None]])
        self.assertEqual([c.header for c in r.columns], ["भूखंड संख्या", "क्षेत्रफल (वर्ग मीटर)", "एफ.ए.आर."])
        self.assertEqual(r.columns[1].unit, "sq m")
        self.assertEqual(r.total_rows, (3,))

    def test_07_area_statement_label_value_layout(self):
        rows = [["AREA STATEMENT", None], ["Plot area", "450 sq m"], ["Permissible FAR", 1.8],
                ["Proposed built-up area", 790.5], ["Ground coverage", "55%"]]
        [r] = regions(rows)
        self.assertEqual(r.title, "AREA STATEMENT")
        self.assertEqual(r.kind, "key_value")
        self.assertEqual(r.header_rows, ())
        self.assertEqual(bounds(r), (0, 0, 4, 1))
        self.assertEqual(r.data_rows, (1, 2, 3, 4))

    def test_08_units_row_under_the_header(self):
        [r] = regions([["Plot", "Area", "Height"], [None, "sq m", "m"], ["A-1", 450, 12], ["A-2", 500, 15]])
        self.assertEqual(r.unit_row, 1)
        self.assertEqual([c.unit for c in r.columns], [None, "sq m", "m"])
        self.assertEqual(r.data_rows, (2, 3))

    def test_09_numbers_written_as_text(self):
        [r] = regions([["Item", "Amount (Rs)"], ["Fee", "1,50,000"], ["GST", "27,000.50"]])
        self.assertEqual(r.columns[1].type, "number")
        self.assertEqual(r.columns[1].unit, "Rs")

    def test_10_formula_cells_keep_value_and_formula(self):
        from sheets import typed_cells

        [r] = regions([["Floor", "Area"], ["G", 210], ["F1", 190], ["Total", 400]], formulas={(3, 1): "=SUM(B2:B3)"})
        cells = {(c.row, c.col): c for c in typed_cells(r)}
        self.assertEqual(cells[(3, 1)].value, 400)
        self.assertEqual(cells[(3, 1)].formula, "=SUM(B2:B3)")

    def test_11_no_header_all_numbers(self):
        [r] = regions([[1, 2, 3], [4, 5, 6]])
        self.assertEqual(r.header_rows, ())
        self.assertEqual([c.header for c in r.columns], ["Column A", "Column B", "Column C"])
        self.assertEqual(r.data_rows, (0, 1))

    def test_12_empty_sheet_has_no_region(self):
        self.assertEqual(regions([]), [])
        self.assertEqual(regions([[None, ""], ["", None]]), [])


if __name__ == "__main__":
    unittest.main()
