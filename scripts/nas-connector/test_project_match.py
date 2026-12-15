"""Plan ST6.05.03: python test_project_match.py (no dependencies; uses
rapidfuzz when installed, the same scores from difflib otherwise)."""
import unittest

import nas_projects as P
from test_project_master_load import CSV

PROJECTS = P.load_master(CSV)


def top(text):
    m = P.match(text, PROJECTS)
    return m[0].code if m else None


class ProjectMatch(unittest.TestCase):
    def test_code_in_a_title_block(self):
        self.assertEqual(top("PROJECT NO: TRJ-2021-003  DRG NO A-101"), "TRJ-2021-003")

    def test_folder_name_with_romanised_spelling_and_typo(self):
        self.assertEqual(top("/Trijya Projects/2019/Sahasradhara Residancy/Drawings"), "TRJ-2019-014")
        self.assertEqual(top("Sahastradhara Residency - working drawings"), "TRJ-2019-014")

    def test_hindi_alias(self):
        self.assertEqual(top("परियोजना: सहस्त्रधारा रेजीडेंसी, देहरादून"), "TRJ-2019-014")
        self.assertEqual(top("गंगा व्यू होटल के लिए नक्शा"), "TRJ-2021-003")

    def test_unrelated_text_matches_nothing(self):
        self.assertIsNone(top("Minutes of the society meeting about parking"))
        self.assertIsNone(top("Sharma"))  # a surname alone is not a project

    def test_matches_are_proposals_only(self):
        m = P.match("Hotel Ganga View Rishikesh", PROJECTS)[0]
        self.assertEqual((m.code, m.status), ("TRJ-2021-003", "proposed"))
        self.assertGreaterEqual(m.score, P.THRESHOLD)

    def test_bulk_approval_needs_a_checked_sample(self):
        self.assertFalse(P.bulk_approval_allowed(checked=49, wrong=0))
        self.assertTrue(P.bulk_approval_allowed(checked=50, wrong=2))
        self.assertFalse(P.bulk_approval_allowed(checked=50, wrong=3))


if __name__ == "__main__":
    unittest.main()
