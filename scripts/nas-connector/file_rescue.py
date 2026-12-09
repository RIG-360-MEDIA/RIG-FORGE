"""
Gap E5: files the indexer could not read get a handler per failure class
instead of four blind retries and GAVE_UP.

Measured on TRIJYA-3, 8 Dec 2026 (142 GAVE_UP + 2 FAILED, sniffed by content):
  45 PDFs encrypted with a user password (an empty password does not open them),
  26 "PDFs" that are macOS AppleDouble files ("._name.pdf" resource forks),
  25 .xlsx files that are really old binary Excel (OLE2) files,
  10 .xls files that are really HTML tables (Excel "Save as Web Page"),
  16 failed on old code (connector.OCR_ZOOM, removed 12 Nov),
   8 over the 300 MB limit, and a handful of misnamed PDFs, JPEGs and text.

So the file's CONTENT decides the reader, not its extension (`sniff`,
`real_kind`), and a file that cannot be read for a known, permanent reason is
skipped with that reason (`Skip`, status SKIPPED) rather than retried forever.
Standard library only; PyMuPDF, pikepdf, xlrd, openpyxl and LibreOffice are
used when present.
"""
import html
import io
import os
import re
import shutil
import subprocess
import tempfile
import zipfile
from html.parser import HTMLParser


class Skip(Exception):
    """A permanent reason the file cannot be indexed (status SKIPPED; tried
    again only when the file changes)."""


# ── What a file really is ────────────────────────────────────────────────────

def sniff(b):
    """Content type from the first bytes: pdf | zip | ole | html | rtf | image |
    appledouble | empty | text | binary."""
    if not b or not b.strip(b"\x00 \t\r\n"):
        return "empty"
    head = b[:1024]
    if head.startswith(b"\x00\x05\x16\x07") or head.startswith(b"\x00\x05\x16\x00"):
        return "appledouble"
    if b"%PDF-" in head:
        return "pdf"
    if head.startswith(b"PK\x03\x04"):
        return "zip"
    if head.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        return "ole"
    if head.startswith(b"{\\rtf"):
        return "rtf"
    if head.startswith((b"\xff\xd8\xff", b"\x89PNG", b"GIF8", b"II*\x00", b"MM\x00*", b"BM")):
        return "image"
    low = head.lstrip(b"\xef\xbb\xbf \t\r\n").lower()
    if low.startswith((b"<html", b"<!doctype html", b"<table", b"<?xml", b"mime-version")) or b"<html" in low[:512]:
        return "html"
    if b"\x00" in head and not (head.startswith(b"\xff\xfe") or head.startswith(b"\xfe\xff")):
        return "binary"
    return "text"


def zip_kind(b):
    """docx | xlsx | zip (another zip)."""
    try:
        with zipfile.ZipFile(io.BytesIO(b)) as z:
            names = set(z.namelist())
    except zipfile.BadZipFile:
        return "zip"
    if "word/document.xml" in names:
        return "docx"
    if "xl/workbook.xml" in names:
        return "xlsx"
    return "zip"


def real_kind(ext, b):
    """The reader to use: pdf | docx | xlsx | xls | doc | html | text | rtf.
    Raises Skip for content that is not a document."""
    k = sniff(b)
    if k == "pdf":
        return "pdf"
    if k == "zip":
        z = zip_kind(b)
        if z == "zip":
            raise Skip("a zip archive, not a Word or Excel file")
        return z
    if k == "ole":
        # A password-protected .docx/.xlsx is stored as an OLE container with
        # an EncryptionInfo stream (24 of the 25 "old Excel" .xlsx files).
        if _ENCRYPTED_OOXML in b:
            raise Skip("password-protected (encrypted) Office file: save an unprotected copy to index it")
        if ext in ("doc", "docx", "rtf"):
            return "doc"
        return "xls"
    if k == "html":
        return "html"
    if k == "rtf":
        return "rtf"
    if k == "text":
        return "text" if ext not in ("pdf", "docx", "xlsx") or _mostly_text(b) else _bad(ext, k)
    if k == "appledouble":
        raise Skip("macOS resource-fork file (AppleDouble, '._' copy), not a document")
    if k == "empty":
        raise Skip("file content is empty (all zero bytes)")
    if k == "image":
        raise Skip(f"an image saved with a .{ext} name, not a document")
    raise Skip(f"not a readable .{ext} file (unknown binary content)")


_ENCRYPTED_OOXML = "EncryptionInfo".encode("utf-16-le")  # OLE directory entry name


def _bad(ext, k):
    raise Skip(f"not a readable .{ext} file ({k} content)")


def _mostly_text(b):
    sample = b[:4096]
    printable = sum(1 for ch in sample if ch >= 32 or ch in (9, 10, 13))
    return printable / max(1, len(sample)) > 0.95


# ── Readers for misnamed or old formats ──────────────────────────────────────

class _HtmlText(HTMLParser):
    """Visible text of an HTML page; table rows as comma-joined cells (like the
    indexer's sheet text). Script and style content is dropped."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.lines, self.row, self.cell, self.buf = [], None, None, []
        self._skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "head"):
            self._skip += 1
        elif tag == "tr":
            self.row = []
        elif tag in ("td", "th"):
            self.cell = []
        elif tag in ("br", "p", "div", "li") and self.cell is None:
            self._flush()

    def handle_endtag(self, tag):
        if tag in ("script", "style", "head"):
            self._skip = max(0, self._skip - 1)
        elif tag in ("td", "th") and self.cell is not None:
            if self.row is not None:
                self.row.append(" ".join("".join(self.cell).split()))
            self.cell = None
        elif tag == "tr" and self.row is not None:
            if any(c for c in self.row):
                self.lines.append(",".join(self.row))
            self.row = None
        elif tag in ("p", "div", "li", "table"):
            self._flush()

    def handle_data(self, data):
        if self._skip:
            return
        if self.cell is not None:
            self.cell.append(data)
        else:
            self.buf.append(data)

    def _flush(self):
        t = " ".join("".join(self.buf).split())
        if t:
            self.lines.append(t)
        self.buf = []

    def text(self):
        self._flush()
        return "\n".join(self.lines)


def html_text(b):
    s = _decode(b)
    m = re.search(r'charset=["\']?([A-Za-z0-9_-]+)', s[:2048])
    if m and m.group(1).lower() not in ("utf-8", "utf8"):
        try:
            s = b.decode(m.group(1), errors="replace")
        except LookupError:
            pass
    p = _HtmlText()
    p.feed(s)
    p.close()
    return html.unescape(p.text())


def rtf_text(b):
    """Plain text of an RTF file: control words and groups removed (no tables
    layout). Good enough to make its words searchable."""
    s = _decode(b)
    out, stack, skip = [], [], False
    i, n = 0, len(s)
    while i < n:
        ch = s[i]
        if ch == "{":
            stack.append(skip)
            i += 1
            m = _RTF_WORD.match(s, i + 1) if s.startswith("\\", i) else None
            if (m and m.group(1) in _RTF_SKIP) or s.startswith("\\*", i):
                skip = True
            continue
        if ch == "}":
            skip = stack.pop() if stack else False
            i += 1
            continue
        if ch == "\\":
            if s.startswith("\\'", i) and i + 4 <= n:
                if not skip:
                    out.append(bytes([int(s[i + 2:i + 4], 16)]).decode("cp1252", errors="replace"))
                i += 4
                continue
            if i + 1 < n and s[i + 1] in "\\{}":
                if not skip:
                    out.append(s[i + 1])
                i += 2
                continue
            m = _RTF_WORD.match(s, i + 1)
            if not m:
                i += 2
                continue
            word, arg = m.group(1), m.group(2)
            if not skip:
                if word in ("par", "line", "row"):
                    out.append("\n")
                elif word in ("tab", "cell"):
                    out.append("\t")
                elif word == "u" and arg:
                    out.append(chr(int(arg) % 65536))
            i = m.end()
            if word == "u" and i < n and s[i] == "?":
                i += 1  # the replacement character after \uN
            continue
        if ch not in "\r\n" and not skip:
            out.append(ch)
        i += 1
    return "\n".join(line.strip() for line in "".join(out).splitlines() if line.strip())


_RTF_WORD = re.compile(r"([a-zA-Z]+)(-?\d+)? ?")
_RTF_SKIP = {"fonttbl", "colortbl", "stylesheet", "info", "pict", "object", "listtable", "listoverridetable",
             "rsidtbl", "generator", "themedata", "colorschememapping", "datastore", "latentstyles"}


def _decode(b):
    if b.startswith(b"\xff\xfe") or b.startswith(b"\xfe\xff"):
        return b.decode("utf-16", errors="replace")
    try:
        return b.decode("utf-8-sig")
    except UnicodeDecodeError:
        return b.decode("cp1252", errors="replace")


# Where scripts/ops/install-libreoffice.sh puts LibreOffice (no sudo needed).
DEFAULT_SOFFICE = "~/opt/libreoffice/current/program/soffice"


def soffice():
    """Path of LibreOffice's soffice, or None. Looked up in this order: the
    NAS_INDEXER_SOFFICE setting, the folder install-libreoffice.sh uses, then
    the PATH. An explicit setting that points nowhere is an error to see, not a
    reason to fall back silently."""
    explicit = os.environ.get("NAS_INDEXER_SOFFICE")
    if explicit:
        path = os.path.expanduser(explicit)
        return path if os.access(path, os.X_OK) else None
    default = os.path.expanduser(DEFAULT_SOFFICE)
    if os.access(default, os.X_OK):
        return default
    return shutil.which("soffice") or shutil.which("libreoffice")


def soffice_convert(b, src_ext, to, timeout=180):
    """Convert with LibreOffice headless (doc -> docx, xls -> xlsx). Raises Skip
    when LibreOffice is not installed."""
    exe = soffice()
    if not exe:
        raise Skip(f"old .{src_ext} binary file: needs LibreOffice to convert (not found on this box: run scripts/ops/install-libreoffice.sh)")
    with tempfile.TemporaryDirectory(prefix="rescue-") as d:
        src = os.path.join(d, f"in.{src_ext}")
        with open(src, "wb") as f:
            f.write(b)
        subprocess.run([exe, "--headless", "--norestore", f"-env:UserInstallation=file://{d}/profile",
                        "--convert-to", to, "--outdir", d, src],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=timeout, check=False)
        out = os.path.join(d, f"in.{to}")
        if not os.path.exists(out):
            raise RuntimeError(f"LibreOffice could not convert the .{src_ext} file")
        with open(out, "rb") as f:
            return f.read()


# ── PDFs ─────────────────────────────────────────────────────────────────────

def pdf_passwords(path=None):
    """Extra passwords to try on encrypted PDFs, one per line (admin-supplied,
    NAS_INDEXER_PDF_PASSWORDS_FILE). The empty password is always tried."""
    path = os.path.expanduser(path or os.environ.get("NAS_INDEXER_PDF_PASSWORDS_FILE", "~/nas-indexer/pdf-passwords.txt"))
    try:
        with open(path, encoding="utf-8") as f:
            return [line.rstrip("\n") for line in f if line.strip()]
    except OSError:
        return []


def unlock(doc, passwords=()):
    """Open an encrypted PyMuPDF document (= qpdf --decrypt). Raises Skip when
    no known password opens it."""
    if not doc.needs_pass:
        return doc
    for pw in ("", *passwords):
        if doc.authenticate(pw):
            return doc
    raise Skip("encrypted PDF: needs a password (add it to the PDF password list to index it)")


def repair_pdf(b):
    """Rewrite a damaged PDF with qpdf (pikepdf's bundled library, or the qpdf
    command). Returns new bytes, or None when neither can repair it."""
    start = b.find(b"%PDF-", 0, 4096)
    if start > 0:
        b = b[start:]  # junk before the header (mail or web download wrappers)
    try:
        import pikepdf
        with pikepdf.open(io.BytesIO(b), attempt_recovery=True) as p:
            out = io.BytesIO()
            p.save(out)
            return out.getvalue()
    except ImportError:
        pass
    except Exception:
        return None
    exe = shutil.which("qpdf")
    if not exe:
        return b if start > 0 else None
    with tempfile.TemporaryDirectory(prefix="rescue-") as d:
        src, dst = os.path.join(d, "in.pdf"), os.path.join(d, "out.pdf")
        with open(src, "wb") as f:
            f.write(b)
        r = subprocess.run([exe, src, dst], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=300, check=False)
        if r.returncode in (0, 3) and os.path.exists(dst):  # 3 = repaired with warnings
            with open(dst, "rb") as f:
                return f.read()
    return None


# ── Failure classes (report and retry policy) ────────────────────────────────

CLASSES = ("encrypted", "damaged_pdf", "bad_office_zip", "old_xls", "oversize", "not_a_document",
           "needs_converter", "stale_code", "nas_unreachable", "other")


def failure_class(error, path=""):
    """Class of a recorded error (for the weekly report and the retry policy)."""
    e = (error or "").lower()
    ext = path.rsplit(".", 1)[-1].lower() if "." in path else ""
    if "encrypted" in e or "password" in e:
        return "encrypted"
    if "libreoffice" in e or "converter" in e:
        return "needs_converter"
    if "resource-fork" in e or "not a document" in e or "an image saved" in e or "unknown binary" in e \
            or "zip archive" in e or "content is empty" in e or "not a readable" in e:
        return "not_a_document"
    if "over the" in e and "mb" in e:
        return "oversize"
    if "pdf could not be opened" in e or "filedataerror" in e or "damaged" in e:
        return "damaged_pdf"
    if "badzipfile" in e or "not a zip file" in e:
        return "bad_office_zip"
    if "xlrderror" in e or "bof record" in e or (ext == "xls" and "assertion" in e):
        return "old_xls"
    if "attributeerror" in e and "connector" in e:
        return "stale_code"
    if "connect failed" in e or "connectionrefused" in e or "timed out" in e or "smb" in e:
        return "nas_unreachable"
    return "other"
