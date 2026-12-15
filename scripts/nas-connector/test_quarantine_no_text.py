"""Plan ST6.06.04: python test_quarantine_no_text.py (no dependencies).
ID documents found by name or by (OCR) text go to nas_quarantine with path,
hash, detector and reason only: no text, no vectors. A read-only scan of a
collection's points alerts on any ID passage."""
import os
import sqlite3
import tempfile
import unittest

import quarantine as Q
from test_id_content import GROUPED

AADHAAR_OCR = f"GOVERNMENT OF INDIA\nTest Person\nDOB : 01/01/1990\nMALE\n{GROUPED}\nAadhaar"


class QuarantineNoText(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.db_path = os.path.join(self.dir.name, "state.db")
        self.q = Q.Quarantine(self.db_path)

    def tearDown(self):
        self.q.db.close()
        self.dir.cleanup()

    def test_schema_has_no_text_column(self):
        cols = [r[1] for r in self.q.db.execute("PRAGMA table_info(nas_quarantine)")]
        self.assertEqual(cols, ["server", "path", "sha256", "detector", "reason", "quarantined_at"])

    def test_ocr_text_of_an_id_scan_is_quarantined_without_its_text(self):
        blocked = Q.gate(self.q, "nas1", "/Scans/scan001.pdf", "ab" * 32, AADHAAR_OCR, reader="ocr")
        self.assertEqual(blocked, "content:aadhaar")
        self.q.db.close()
        raw = open(self.db_path, "rb").read()
        self.assertNotIn(GROUPED.split()[0].encode(), raw)
        self.assertNotIn(b"Test Person", raw)
        self.q = Q.Quarantine(self.db_path)
        self.assertEqual(self.q.count(), 1)
        self.assertTrue(self.q.is_quarantined("nas1", "/Scans/scan001.pdf"))

    def test_name_rule_first_and_clean_files_pass(self):
        self.assertEqual(Q.gate(self.q, "nas1", "/HR/Aadhaar card.pdf", "cd" * 32, "", reader="pdf"), "name")
        self.assertIsNone(Q.gate(self.q, "nas1", "/Projects/A-101.pdf", "ef" * 32, "Ground floor plan FAR 1.8", reader="docling"))
        self.assertEqual(self.q.count(), 1)

    def test_scan_finds_an_id_passage_in_a_collection(self):
        points = [{"id": 1, "payload": {"server": "s", "path": "/a.pdf", "text": "Plot 12, FAR 1.8"}},
                  {"id": 2, "payload": {"server": "s", "path": "/b.pdf", "text": AADHAAR_OCR}},
                  {"id": 3, "payload": {"server": "s", "path": "/HR/passport copy.pdf", "text": "scan"}}]
        hits = Q.scan_points(points)
        self.assertEqual([h[0] for h in hits], [2, 3])
        self.assertNotIn("Test Person", repr(hits))


if __name__ == "__main__":
    unittest.main()
