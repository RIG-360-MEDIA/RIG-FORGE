"""Identity and financial documents recognised by their TEXT (gap A1).

The file-name rule (id_documents.py) misses scans named "scan001.pdf". This
reads the extracted (or OCR) text of the first pages and decides whether the
document IS an identity or financial document, from signals that appear on
the document itself:

  Aadhaar   : the UIDAI / "Government of India" header or "Aadhaar"/"आधार"
              near a checksum-valid 12-digit number
  PAN card  : "Income Tax Department" / "Permanent Account Number" with a
              PAN-shaped number
  Passport  : "Republic of India" + "Passport" + a passport-shaped number
  ITR-V / Form 16 / salary slip / bank statement: their printed titles
              together with a PAN or an account number

A document that merely mentions a PAN (an invoice, a contract) is NOT an
identity document: its numbers are masked at read time instead. Same rules
as lib/privacy/id-content.ts; the test cases are shared in spirit.
"""
import re

_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")

_D = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
    [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
    [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
    [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
]
_P = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
    [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
    [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
]


def verhoeff_valid(digits: str) -> bool:
    if not digits.isdigit():
        return False
    c = 0
    for i, ch in enumerate(reversed(digits)):
        c = _D[c][_P[i % 8][int(ch)]]
    return c == 0


_AADHAAR_NUM = re.compile(r"(?<!\d)([2-9]\d{3})[ .-]?(\d{4})[ .-]?(\d{4})(?!\d)")
_PAN_NUM = re.compile(r"\b[A-Z]{3}[PCHFATBLJG][A-Z]\d{4}[A-Z]\b")
_PASSPORT_NUM = re.compile(r"\b[A-PR-WY][1-9]\d{6}\b")

# Strong: the document names Aadhaar itself. In Hindi "आधार" alone also means
# "basis" ("के आधार पर"), so only "आधार संख्या/कार्ड/नंबर" counts as strong.
_AADHAAR_STRONG = re.compile(r"unique\s+identification\s+authority|uidai|\baadh?aa?r\b|mera\s+aadhaar|आधार\s*(?:संख्या|कार्ड|नं|नंबर|न०)|मेरा\s+आधार", re.I)
# Weak: a government header, or the bare Hindi word.
_AADHAAR_WEAK = re.compile(r"आधार|भारत\s+सरकार|government\s+of\s+india", re.I)
_AADHAAR_PERSON = re.compile(r"\b(dob|date\s+of\s+birth|year\s+of\s+birth|male|female|vid\b)|जन्म\s+तिथि|पुरुष|महिला", re.I)
_PAN_HEAD = re.compile(r"income\s+tax\s+department|permanent\s+account\s+number|आयकर\s+विभाग|स्थायी\s+लेखा\s+संख्या", re.I)
_PASSPORT_HEAD = re.compile(r"republic\s+of\s+india|भारत\s+गणराज्य", re.I)
_PASSPORT_WORD = re.compile(r"passport|पासपोर्ट", re.I)
_FINANCIAL_TITLE = re.compile(
    r"indian\s+income\s+tax\s+return\s+acknowledgement|itr-?v\b|form\s+no\.?\s*16\b|certificate\s+under\s+section\s+203|"
    r"salary\s+slip|pay\s*slip|statement\s+of\s+account|account\s+statement",
    re.I,
)
_ACCOUNT_NUM = re.compile(r"(?:a/c|account\s*(?:no|number)|acct)[^\d\n]{0,20}\d[\d -]{7,20}\d", re.I)


def identity_reason(text: str):
    """Why this text is an identity or financial document, or None."""
    if not text:
        return None
    head = text[:6000].translate(_DIGITS)
    aadhaar_nums = [m for m in _AADHAAR_NUM.finditer(head) if verhoeff_valid(m.group(1) + m.group(2) + m.group(3))]
    grouped = [m for m in aadhaar_nums if len(m.group(0)) > 12]
    person = _AADHAAR_PERSON.search(head)
    if aadhaar_nums and _AADHAAR_STRONG.search(head) and (person or grouped):
        return "aadhaar"
    # A weak header needs both the card layout (4-4-4 number) and a person's details.
    if grouped and _AADHAAR_WEAK.search(head) and person:
        return "aadhaar"
    if _PAN_NUM.search(head) and _PAN_HEAD.search(head):
        return "pan_card"
    if _PASSPORT_HEAD.search(head) and _PASSPORT_WORD.search(head) and _PASSPORT_NUM.search(head):
        return "passport"
    if _FINANCIAL_TITLE.search(head) and (_PAN_NUM.search(head) or _ACCOUNT_NUM.search(head)):
        return "financial_document"
    return None
