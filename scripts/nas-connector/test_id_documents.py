"""Gap A1: python test_id_documents.py (no dependencies). Same cases as tests/unit/sensitive.test.ts."""
import unittest

from id_documents import is_identity_document


class IdDocuments(unittest.TestCase):
    def test_identity_documents(self):
        for n in [
            "/HR/Rahul/Aadhaar card.pdf", "aadhar_front.jpg", "PAN Card Scan.pdf", "pan_copy.pdf",
            "Passport-2021.pdf", "ITR-V 2024-25.pdf", "Form16_FY24.pdf", "Salary Slip Oct.pdf",
            "bank statement march.pdf", "/HR/Aadhaar/scan001.pdf", "आधार.pdf", "Driving Licence.jpg",
            "adharcard.pdf", "Adhar Card Front.jpg", "Panjwani adhar card.pdf", "eaadhaar_rahul.pdf",
        ]:
            self.assertTrue(is_identity_document(n), n)

    def test_ordinary_files(self):
        for n in [
            "MDDA Building Bye-laws 2025.pdf", "Panel layout.dwg", "Pantry detail.pdf", "company.pdf",
            "Japan visit.pdf", "Expansion plan.pdf", "Litre.xlsx",
            "/Projects/SAHASTRADHARA RESORT/site plan.pdf", "Shastradhara estimate.xlsx", "sahastradharaheights.pdf",
        ]:
            self.assertFalse(is_identity_document(n), n)


if __name__ == "__main__":
    unittest.main()
