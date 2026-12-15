"""Gap A1: python test_id_content.py. Identity documents found by their text, not their name."""
import unittest

from id_content import identity_reason, verhoeff_valid


def synth_aadhaar(eleven="98765432101"):
    for d in range(10):
        if verhoeff_valid(eleven + str(d)):
            return eleven + str(d)
    raise AssertionError


A = synth_aadhaar()
GROUPED = f"{A[:4]} {A[4:8]} {A[8:]}"


class IdContent(unittest.TestCase):
    def test_aadhaar_letter_and_card(self):
        self.assertEqual(identity_reason(f"Government of India\nTest Person\nDOB: 01/01/1990\nMale\n{GROUPED}\nAadhaar - Aam Aadmi ka Adhikar"), "aadhaar")
        self.assertEqual(identity_reason(f"भारत सरकार\nजन्म तिथि: 01/01/1990\nपुरुष\n{GROUPED}"), "aadhaar")
        self.assertEqual(identity_reason(f"Unique Identification Authority of India\nEnrolment No.\n{GROUPED}"), "aadhaar")

    def test_pan_passport_financial(self):
        self.assertEqual(identity_reason("INCOME TAX DEPARTMENT  GOVT. OF INDIA\nPermanent Account Number\nABCPE1234F\nTEST PERSON"), "pan_card")
        self.assertEqual(identity_reason("REPUBLIC OF INDIA\nPassport No. K1234567\nSurname TEST"), "passport")
        self.assertEqual(identity_reason("INDIAN INCOME TAX RETURN ACKNOWLEDGEMENT\nPAN ABCPE1234F\nAssessment Year 2024-25"), "financial_document")
        self.assertEqual(identity_reason("Statement of Account\nAccount No: 123456789012\nOpening balance"), "financial_document")

    def test_ordinary_documents_are_not_identity_documents(self):
        # An invoice with the firm's PAN, a bylaw with Government of India and
        # 12-digit table runs, a contract naming a passport office project.
        self.assertIsNone(identity_reason("TAX INVOICE\nTrijya Design Studio\nPAN: ABCPE1234F\nGSTIN 05ABCPE1234F1Z5\nArchitectural fees"))
        self.assertIsNone(identity_reason(f"Government of India\nNational Building Code 2016\nTable 4 {A} 1.75 2.0\nFAR for residential"))
        self.assertIsNone(identity_reason("Proposal for the Regional Passport Office building, Dehradun. Republic Day parade ground."))
        self.assertIsNone(identity_reason("MDDA Building Bye-laws. Plot 150-250 sq m. FAR 1.70. Coverage 65%."))
        self.assertIsNone(identity_reason(""))
        # Hindi "आधार" meaning "basis", next to a grouped number: not an Aadhaar.
        self.assertIsNone(identity_reason(f"शासनादेश के आधार पर खसरा संख्या {GROUPED} पर भवन मानचित्र स्वीकृत"))


    def test_ocr_readings_of_id_documents(self):
        # Plan ST6.06.04: the gate runs on OCR text of scans that used to be
        # NO_TEXT. OCR spacing, Devanagari digits and dotted groups still match.
        deva = A.translate(str.maketrans("0123456789", "०१२३४५६७८९"))
        self.assertEqual(identity_reason(f"GOVERNMENT OF INDIA\nTest Person\nDOB : 01/01/1990\nMALE\n{deva[:4]} {deva[4:8]} {deva[8:]}\nAadhar"), "aadhaar")
        self.assertEqual(identity_reason(f"Aadhaar\nYear of Birth 1990\n{A[:4]}.{A[4:8]}.{A[8:]}"), "aadhaar")
        self.assertEqual(identity_reason("income tax department\ngovt of india\npermanent account number card\nABCPE1234F"), "pan_card")
        self.assertIsNone(identity_reason("Fe 25 §S Bs = =o = Go oo i= ® cr oc ="))


if __name__ == "__main__":
    unittest.main()
