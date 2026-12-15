"""Plan ST6.05.01: python test_project_master_load.py (no dependencies)."""
import os
import tempfile
import unittest

import nas_projects as P

CSV = """code,name,client,site,plot_numbers,survey_numbers,years,aliases
TRJ-2019-014,Sahastradhara Residency,Doon Homes,Sahastradhara Road Dehradun,12;13,221/4,2019;2020,सहस्त्रधारा रेजीडेंसी;Sahasradhara Residency;SR Dehradun
TRJ-2021-003,Hotel Ganga View,ABC Hotels Pvt Ltd,Rishikesh,,45/2,2021,गंगा व्यू होटल;Ganga View
TRJ-2022-007,Sharma Residence,R. Sharma,Vasant Vihar,B-41,,2022,
"""


class MasterLoad(unittest.TestCase):
    def test_every_row_loaded_with_aliases(self):
        projects = P.load_master(CSV)
        self.assertEqual([p.code for p in projects], ["TRJ-2019-014", "TRJ-2021-003", "TRJ-2022-007"])
        sr = projects[0]
        self.assertEqual(sr.plot_numbers, ("12", "13"))
        self.assertIn("सहस्त्रधारा रेजीडेंसी", sr.aliases)
        with tempfile.TemporaryDirectory() as d:
            st = P.ProjectStore(os.path.join(d, "state.db"))
            report = st.load(projects)
            st.load(projects)  # re-runnable
            self.assertEqual(report, {"rows": 3, "loaded": 3, "with_aliases": 2, "alias_share": 0.667, "complete": False})
            self.assertEqual(len(st.all()), 3)
            self.assertEqual(st.all()[0].aliases, sr.aliases)
            st.db.close()

    def test_bad_rows_are_refused_not_skipped(self):
        with self.assertRaises(ValueError):
            P.load_master("code,name\n,No code\n")
        with self.assertRaises(ValueError):
            P.load_master("name,client\nX,Y\n")


if __name__ == "__main__":
    unittest.main()
