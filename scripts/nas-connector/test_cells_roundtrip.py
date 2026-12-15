"""Plan ST6.03.02: python test_cells_roundtrip.py (no dependencies).
Typed cells survive the store exactly (value, type, unit, formula)."""
import csv
import io
import os
import tempfile
import unittest

from sheets import Grid, SheetStore, detect_regions, load_csv, typed_cells


class CellsRoundTrip(unittest.TestCase):
    def test_round_trip_is_exact(self):
        g = Grid("Area", [["Floor", "Area (sq m)", "Share", "Approved"], ["G", 210.25, "45%", "2021-03-04"],
                          ["F1", 190, "40%", None], ["Total", 400.25, None, None]], [], {(3, 1): "=SUM(B2:B3)"})
        [r] = detect_regions(g)
        cells = typed_cells(r)
        with tempfile.TemporaryDirectory() as d:
            st = SheetStore(os.path.join(d, "state.db"))
            tid = st.put("nas1", "/p/area.xlsx", r, cells)
            st.put("nas1", "/p/area.xlsx", r, cells)  # re-runnable
            back = st.cells(tid)
            self.assertEqual(back, cells)
            self.assertEqual(st.count_tables(), 1)
            st.db.close()
        by = {(c.row, c.col): c for c in cells}
        self.assertEqual((by[(1, 1)].value, by[(1, 1)].type, by[(1, 1)].unit), (210.25, "number", "sq m"))
        self.assertEqual((by[(1, 2)].value, by[(1, 2)].type), (45.0, "percent"))
        self.assertEqual((by[(1, 3)].value, by[(1, 3)].type), ("2021-03-04", "date"))
        self.assertEqual(by[(3, 1)].formula, "=SUM(B2:B3)")

    def test_csv_loader(self):
        buf = io.StringIO()
        csv.writer(buf).writerows([["Plot", "Area"], ["A-1", "450"], ["A-2", "1,500"]])
        g = load_csv(buf.getvalue(), name="plots.csv")
        [r] = detect_regions(g)
        self.assertEqual([c.value for c in typed_cells(r) if c.col == 1], [450, 1500])

    def test_xlsx_loader_keeps_merged_ranges_and_formulas(self):
        try:
            import openpyxl
        except ImportError:
            self.skipTest("openpyxl not installed (the box has it)")
        from sheets import load_xlsx

        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Area"
        ws.append(["Floor", "Area (sq m)", None])
        ws.append([None, "Proposed", "Permissible"])
        ws.append(["G", 210, 225])
        ws.append(["Total", "=SUM(B3:B3)", 225])
        ws.merge_cells("B1:C1")
        buf = io.BytesIO()
        wb.save(buf)
        [g] = load_xlsx(buf.getvalue())
        self.assertIn((0, 1, 0, 2), g.merged)
        self.assertEqual(g.formulas[(3, 1)], "=SUM(B3:B3)")
        [r] = detect_regions(g)
        self.assertEqual(r.columns[1].header, "Area (sq m) / Proposed")


if __name__ == "__main__":
    unittest.main()
