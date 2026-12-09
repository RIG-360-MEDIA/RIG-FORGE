"""Gap E5: python test_file_rescue.py. The file's content picks the reader;
permanent failures are skipped with a reason. Samples mirror the 144 files
that gave up on TRIJYA-3 (8 Dec 2026)."""
import io
import os
import sys
import tempfile
import unittest
import zipfile
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import file_rescue as fr  # noqa: E402

OLE = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 504
APPLEDOUBLE = b"\x00\x05\x16\x07\x00\x02\x00\x00Mac OS X        " + b"\x00" * 64
EXCEL_HTML = (b'<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"><style>td{}</style></head>'
              b"<body><table><tr><td>Plot area</td><td>FAR</td></tr><tr><td>&gt;2000</td><td>1.5</td></tr>"
              b"<tr><td></td><td></td></tr></table></body></html>")


def zip_with(name):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr(name, "<x/>")
    return buf.getvalue()


class Sniff(unittest.TestCase):
    def test_kinds(self):
        self.assertEqual(fr.sniff(b"%PDF-1.7\n..."), "pdf")
        self.assertEqual(fr.sniff(b"garbage\r\n%PDF-1.4\n"), "pdf")  # junk before the header
        self.assertEqual(fr.sniff(OLE), "ole")
        self.assertEqual(fr.sniff(APPLEDOUBLE), "appledouble")
        self.assertEqual(fr.sniff(EXCEL_HTML), "html")
        self.assertEqual(fr.sniff(b"\xff\xd8\xff\xe0\x00\x10JFIF"), "image")
        self.assertEqual(fr.sniff(b"\x00" * 100), "empty")
        self.assertEqual(fr.sniff(b"Account,Amount\n1,2\n"), "text")
        self.assertEqual(fr.sniff(b"{\\rtf1\\ansi hello}"), "rtf")
        self.assertEqual(fr.sniff(zip_with("word/document.xml")), "zip")

    def test_real_kind_by_content(self):
        self.assertEqual(fr.real_kind("xlsx", OLE), "xls")          # 25 such .xlsx files
        self.assertEqual(fr.real_kind("docx", OLE), "doc")
        self.assertEqual(fr.real_kind("xls", EXCEL_HTML), "html")   # 10 such .xls files
        self.assertEqual(fr.real_kind("xls", zip_with("xl/workbook.xml")), "xlsx")
        self.assertEqual(fr.real_kind("docx", b"%PDF-1.5\n"), "pdf")
        self.assertEqual(fr.real_kind("xls", b"%PDF-1.5\n"), "pdf")
        self.assertEqual(fr.real_kind("xls", b"Account,Amount\n1,2\n"), "text")
        self.assertEqual(fr.real_kind("txt", b"plain"), "text")

    def test_password_protected_office_file(self):
        b = OLE + "EncryptionInfo".encode("utf-16-le") + b"\x00" * 64
        with self.assertRaises(fr.Skip) as cm:
            fr.real_kind("xlsx", b)
        self.assertIn("password-protected", str(cm.exception))
        self.assertEqual(fr.failure_class(str(cm.exception), "/a.xlsx"), "encrypted")

    def test_not_documents_are_skipped_with_reason(self):
        for ext, b, words in (("pdf", APPLEDOUBLE, "resource-fork"), ("xls", b"\xff\xd8\xff\xe0\x00", "image"),
                              ("pdf", b"\x00" * 10, "empty"), ("docx", zip_with("other.txt"), "zip archive"),
                              ("docx", b"\x10Kanch\x00\x00\x01\x02", "unknown binary")):
            with self.assertRaises(fr.Skip) as cm:
                fr.real_kind(ext, b)
            self.assertIn(words, str(cm.exception))


class Readers(unittest.TestCase):
    def test_html_table_rows(self):
        text = fr.html_text(EXCEL_HTML)
        self.assertEqual(text, "Plot area,FAR\n>2000,1.5")

    def test_html_script_dropped(self):
        self.assertEqual(fr.html_text(b"<html><script>evil()</script><p>Hi</p></html>"), "Hi")

    def test_rtf(self):
        self.assertEqual(fr.rtf_text(b"{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}\\f0 Setback\\par 3 m\\'b2}"), "Setback\n3 m²")

    def test_soffice_missing_is_a_skip(self):
        # An explicit setting that points nowhere gives None (no silent fallback),
        # so this holds whether or not LibreOffice is installed here.
        with mock.patch.dict(os.environ, {"NAS_INDEXER_SOFFICE": "/nonexistent/soffice"}):
            self.assertIsNone(fr.soffice())
            with self.assertRaises(fr.Skip) as cm:
                fr.soffice_convert(OLE, "doc", "docx")
        self.assertIn("LibreOffice", str(cm.exception))

    def test_soffice_setting_wins_over_default_and_path(self):
        with tempfile.TemporaryDirectory() as d:
            exe = os.path.join(d, "soffice")
            open(exe, "w").write("#!/bin/sh")
            os.chmod(exe, 0o755)
            with mock.patch.dict(os.environ, {"NAS_INDEXER_SOFFICE": exe}):
                self.assertEqual(fr.soffice(), exe)

    def test_soffice_default_install_folder_is_used(self):
        with tempfile.TemporaryDirectory() as d:
            exe = os.path.join(d, "soffice")
            open(exe, "w").write("#!/bin/sh")
            os.chmod(exe, 0o755)
            env = {k: v for k, v in os.environ.items() if k != "NAS_INDEXER_SOFFICE"}
            with mock.patch.dict(os.environ, env, clear=True), mock.patch.object(fr, "DEFAULT_SOFFICE", exe):
                self.assertEqual(fr.soffice(), exe)


class Pdf(unittest.TestCase):
    class Doc:
        def __init__(self, pw):
            self.pw, self.needs_pass = pw, pw is not None

        def authenticate(self, pw):
            return pw == self.pw

    def test_unlock_empty_and_listed_password(self):
        self.assertTrue(fr.unlock(self.Doc("")))
        self.assertTrue(fr.unlock(self.Doc("trijya123"), ["x", "trijya123"]))
        self.assertTrue(fr.unlock(self.Doc(None)))

    def test_unlock_unknown_password_skips(self):
        with self.assertRaises(fr.Skip) as cm:
            fr.unlock(self.Doc("secret"), ["x"])
        self.assertIn("password", str(cm.exception))

    def test_password_file(self):
        import tempfile
        with tempfile.NamedTemporaryFile("w", delete=False, suffix=".txt", encoding="utf-8") as f:
            f.write("one\n\ntwo\n")
        try:
            self.assertEqual(fr.pdf_passwords(f.name), ["one", "two"])
        finally:
            os.unlink(f.name)
        self.assertEqual(fr.pdf_passwords("/nonexistent/file"), [])

    def test_repair_strips_leading_junk_or_gives_none(self):
        try:
            import pikepdf  # noqa: F401
            self.skipTest("pikepdf installed: covered on the box")
        except ImportError:
            pass
        out = fr.repair_pdf(b"junk%PDF-1.4\n%%EOF")
        if out is not None:  # without qpdf the junk is cut off
            self.assertTrue(out.startswith(b"%PDF-"))


class Classes(unittest.TestCase):
    def test_measured_errors(self):
        cases = {
            "ValueError: document closed or encrypted": "encrypted",
            "encrypted PDF: needs a password (add it to the PDF password list to index it)": "encrypted",
            "RuntimeError: PDF could not be opened: FileDataError": "damaged_pdf",
            "damaged PDF: could not be opened or repaired (FileDataError)": "damaged_pdf",
            "BadZipFile: File is not a zip file": "bad_office_zip",
            "XLRDError: Unsupported format, or corrupt file: Expected BOF record; found b'<html'": "old_xls",
            "file is 412 MB, over the 300 MB limit": "oversize",
            "AttributeError: module 'connector' has no attribute 'OCR_ZOOM'": "stale_code",
            "macOS resource-fork file (AppleDouble, '._' copy), not a document": "not_a_document",
            "old .doc binary file: needs LibreOffice to convert (not installed on this box)": "needs_converter",
            "HTTPException: 502: WD: connect failed (OSError)": "nas_unreachable",
            "something new": "other",
        }
        for err, cls in cases.items():
            self.assertEqual(fr.failure_class(err, "/x/y.pdf"), cls, err)
        self.assertEqual(fr.failure_class("AssertionError: ", "/a/b.xls"), "old_xls")
        self.assertTrue(set(cases.values()) <= set(fr.CLASSES))


if __name__ == "__main__":
    unittest.main()
