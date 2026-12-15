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


if __name__ == "__main__":
    unittest.main()
