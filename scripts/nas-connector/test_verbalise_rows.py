"""Plan ST6.03 (E10 arms V and V+T): python test_verbalise_rows.py (no dependencies).

RAGONITE: verbalised rows with headers repeated beat packed text; a whole-
table parent point is returned by parent expansion."""
import unittest

from sheets import Grid, detect_regions, table_parent, verbalise_rows


def region(rows, merged=(), name="Area"):
    return detect_regions(Grid(name, rows, list(merged), {}))[0]


class VerbaliseRows(unittest.TestCase):
    def test_row_repeats_headers_units_and_sheet(self):
        r = region([["Plot", "Area", "FAR"], [None, "sq m", None], ["A-1", 450, 1.8], ["A-2", 520.5, 2.0]])
        rows = verbalise_rows(r, "Site 12 area statement.xlsx")
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0].text, "Site 12 area statement.xlsx, sheet Area, row 3: Plot = A-1; Area = 450 sq m; FAR = 1.8")
        self.assertEqual(rows[1].text.split(": ", 1)[1], "Plot = A-2; Area = 520.5 sq m; FAR = 2")
        self.assertEqual(rows[0].kind, "sheet_row")

    def test_merged_header_path_in_the_row(self):
        r = region([["Floor", "Area (sq m)", None], [None, "Proposed", "Permissible"], ["Ground", 210, 225]],
                   merged=[(0, 1, 0, 2), (0, 0, 1, 0)])
        [row] = verbalise_rows(r, "f.xlsx")
        self.assertIn("Area (sq m) / Proposed = 210 sq m", row.text)
        self.assertIn("Area (sq m) / Permissible = 225 sq m", row.text)

    def test_empty_cells_are_left_out_and_totals_marked(self):
        r = region([["Floor", "Area", "Note"], ["G", 210, None], ["Total", 210, None]])
        rows = verbalise_rows(r, "f.xlsx")
        self.assertEqual(rows[0].text.split(": ", 1)[1], "Floor = G; Area = 210")
        self.assertIn("(total)", rows[1].text)

    def test_key_value_sheet_reads_as_label_value(self):
        r = region([["AREA STATEMENT", None], ["Plot area", "450 sq m"], ["Permissible FAR", 1.8]])
        rows = verbalise_rows(r, "as.xlsx")
        self.assertEqual(rows[0].text, "as.xlsx, sheet Area, AREA STATEMENT, row 2: Plot area = 450 sq m")
        self.assertEqual(rows[1].text.split(": ", 1)[1], "Permissible FAR = 1.8")

    def test_parent_point_holds_the_whole_table_and_rows_point_to_it(self):
        r = region([["Plot", "Area"], ["A-1", 450], ["A-2", 500]])
        parent = table_parent(r, "f.xlsx")
        rows = verbalise_rows(r, "f.xlsx")
        self.assertTrue(all(x.parent_id == parent.parent_id for x in rows))
        self.assertEqual(parent.kind, "table")
        self.assertIn("Plot | Area", parent.text)
        self.assertIn("A-2 | 500", parent.text)

    def test_row_cap_is_logged_not_silent(self):
        r = region([["n", "v"]] + [[f"r{i}", i] for i in range(50)])
        rows = verbalise_rows(r, "big.csv", max_rows=10)
        self.assertEqual(len(rows), 10)
        self.assertEqual(table_parent(r, "big.csv", max_rows=10).capped_rows, 40)


if __name__ == "__main__":
    unittest.main()
