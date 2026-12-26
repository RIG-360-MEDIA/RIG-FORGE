"""Papers about a person's identity or money are never loaded: known by their name, their folder, or the words on the page.

The recognisers of the ingest service do most of it. Here are only the shapes they do not know."""

from __future__ import annotations

import re
from collections.abc import Sequence

from forge_ingest.vendor.id_content import identity_reason
from forge_ingest.vendor.id_documents import is_identity_document

_NAMES = re.compile("|".join((
    r"(?<![a-z])pan[ _.-]*(card|no|number|copy|scan)(?![a-z])",
    r"/pan([ _-]*\(?\d*\)?)\.[a-z]+$",  # a file that is called nothing but PAN
    r"(?<![a-z])(driving|dl)[ _.-]*(licen[cs]e|copy)",
    r"(?<![a-z])(passbook|pass[ _-]book|kyc|itr)(?![a-z])",
    r"cancel+ed[ _.-]*(cheque|check)",
    r"bank[ _.-]*(statement|details|passbook)",
    r"voter[ _.-]*(id|card)",
)), re.I)
# Papers about a person's pay, keys or application. They often lie in folders that are open to everybody.
_PRIVATE = re.compile("|".join((
    r"(?<![a-z])(salar(y|ies)|pay[ _-]*(slips?|roll)|wages?[ _-]*(sheet|slip|register))(?![a-z])",
    r"(?<![a-z])(pass[ _-]*words?|login[ _-]*(details?|ids?)|user[ _-]*ids?[ _-]*(and|&)[ _-]*pass.*)(?![a-z])",
    r"(?<![a-z])(resumes?|résumés?|bio[ _-]*data|curriculum[ _-]*vitae|resignations?|appointment[ _-]*letters?|increment[ _-]*(letters?|sheets?)|experience[ _-]*(letters?|certificates?))(?![a-z])",
)), re.I)
# Pages without any of these words are not looked at more closely.
_WORTH = re.compile(r"aadh|adhar|uidai|आधार|भारत\s+सरकार|government\s+of\s+india|income\s+tax|permanent\s+account|आयकर|स्थायी|passport|पासपोर्ट|itr|form\s+no|section\s+203|"
                    r"salary|pay\s*slip|account|licen[cs]e|election\s+commission|निर्वाचन|cheque", re.I)
_LICENCE = re.compile(r"driving\s+licen[cs]e|licen[cs]e\s+to\s+drive|authori[sz]ation\s+to\s+drive", re.I)
_LICENCE_NUMBER = re.compile(r"\b[A-Z]{2}[ -]?\d{2}[ /-]?(19|20)\d{2}[ -]?\d{7}\b")
_VOTER = re.compile(r"election\s+commission\s+of\s+india|भारत\s+निर्वाचन\s+आयोग", re.I)
_VOTER_NUMBER = re.compile(r"\b[A-Z]{3}\d{7}\b")
_CHEQUE = re.compile(r"or\s+bearer|payable\s+at\s+par|pass\s*book|savings\s+(bank\s+)?account", re.I)
_BANK_CODE = re.compile(r"\b[A-Z]{4}0[A-Z0-9]{6}\b")
FEW_PAGES = 4


def by_name(path: str) -> bool:
    return is_identity_document(path) or bool(_NAMES.search(path) or _PRIVATE.search(path))


def by_words(text: str) -> bool:
    if not text or not _WORTH.search(text):
        return False
    head = text[:6000]
    return bool(identity_reason(text) or (_LICENCE.search(head) and _LICENCE_NUMBER.search(head))
                or (_VOTER.search(head) and _VOTER_NUMBER.search(head)) or (_CHEQUE.search(head) and _BANK_CODE.search(head)))


def look(texts: Sequence[str]) -> tuple[bool, set[int]]:
    """(is the whole file such a paper?, places of the pages that are). A long file only loses those pages."""
    found = {n for n, text in enumerate(texts) if by_words(text)}
    written = sum(bool(text.strip()) for text in texts)
    return bool(found) and (len(texts) <= FEW_PAGES or 2 * len(found) >= written), found
