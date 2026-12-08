"""Gap E4: python test_chunk_text.py. The box chunker never starts a chunk with
a combining mark and normalises to NFC. Loads chunk_text from nas_indexer.py
without importing the module (it needs the NAS connector at import)."""
import re
import unicodedata
import unittest

_SRC = open("nas_indexer.py", encoding="utf-8").read()
_NS = {"re": re, "unicodedata": unicodedata, "TARGET_CHARS": 1200, "OVERLAP_CHARS": 150}
_start = _SRC.index("_JOINERS =")
_end = _SRC.index("\n\n\n", _SRC.index("def chunk_text"))
exec(_SRC[_start:_end], _NS)
chunk_text = _NS["chunk_text"]


class ChunkText(unittest.TestCase):
    def test_no_chunk_starts_with_a_mark(self):
        text = "आवासीय भवनों के लिए न्यूनतम क्षेत्रफल। " * 60
        for target in (77, 91, 120, 250):
            for c in chunk_text(text, target, 19):
                self.assertNotEqual(unicodedata.category(c[0])[0], "M", f"target {target}: {c[:4]!r}")

    def test_nfc_and_nothing_lost(self):
        decomposed = unicodedata.normalize("NFD", "ज़मीन")
        self.assertEqual(chunk_text(decomposed)[0], unicodedata.normalize("NFC", decomposed))
        joined = "".join(c.replace("\n", "") for c in chunk_text("a" * 5000, 100, 0))
        self.assertEqual(len(joined), 5000)


if __name__ == "__main__":
    unittest.main()
