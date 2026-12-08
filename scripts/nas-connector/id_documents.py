"""Identity and financial documents are never indexed (gap A1, invariant I-3).

Same rule as lib/privacy/sensitive.ts isIdentityDocument (keep the two in
step; test_id_documents.py and tests/unit/sensitive.test.ts use the same
names). Matched on the file name and on every folder in the path, so a scan
named "scan001.pdf" inside an "Aadhaar" folder is caught. A scan with a
generic name in a generic folder is not caught here; the ingest classifier
with OCR (P3) closes that.
"""
import re

_PARTS = [
    # "aadhar"/"aadhaar" anywhere; "adhar" only at a word start, because
    # "Sahastradhara" (a Dehradun locality in 4,000+ project paths) contains it.
    r"aadh?aa?r",
    r"(?<![a-z])adh?aa?r",
    r"adh?aa?r[ _.-]?card",
    r"uidai",
    r"e-?aadhaar",
    r"\bpan[ _.-]?card",
    r"\bpan[ _.-]?(no|number|copy)\b",
    r"passport",
    r"\bitr[ _.-]?(v|[0-9])?\b",
    r"income[ _.-]?tax[ _.-]?return",
    r"form[ _.-]?16",
    r"salary[ _.-]?(slip|certificate|statement)",
    r"pay[ _.-]?slip",
    r"bank[ _.-]?statement",
    r"cancell?ed[ _.-]?cheque",
    r"voter[ _.-]?(id|card)",
    r"\bepic\b",
    r"driving[ _.-]?licen[cs]e",
    r"\bdl[ _.-]?copy\b",
    "आधार",  # aadhaar in Devanagari
    "पैन[ _.-]?कार्ड",  # PAN card
    "पासपोर्ट",  # passport
]
ID_DOC_NAME = re.compile("|".join(_PARTS), re.IGNORECASE)


def is_identity_document(path: str) -> bool:
    if not path:
        return False
    base = re.split(r"[\\/]", path)[-1]
    return bool(ID_DOC_NAME.search(base) or ID_DOC_NAME.search(path))
