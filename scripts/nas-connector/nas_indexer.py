"""
Whole-NAS content indexer for Forge's RAG, running on TRIJYA-3.

Forge only content-indexes files uploaded through Forge (and the bylaws
folder). Most files reach the NAS over SMB, so they were never searchable by
content. This daemon walks every NAS share, finds the files whose text can be
indexed (PDF, Word, Excel, plain text), and indexes new and changed ones into
the same Qdrant collection Forge searches, in exactly Forge's format:

  - passages cut like lib/rag/chunk.ts (1,200 characters, 150 overlap,
    paragraph-aware) and near-empty ones dropped (MIN_CHUNK_LETTERS),
  - the same deterministic point ids (sha256 of org:server:path:chunkIndex),
    so a file indexed here and later re-indexed by Forge (an upload) simply
    overwrites the same points,
  - the same payload fields Forge reads.

It runs next to the NAS and the GPU, so nothing large travels to Render:
files are read over the LAN, PDFs go through the connector's own extractor
(text layer, OCR for unreadable pages), embeddings come from the connector's
/embed (one model on the GPU, shared with live search), and points go to the
Qdrant on this box.

Change detection is by size + modified time per file (state in SQLite, see
STATE_DB), with a content hash so a touched-but-unchanged file is not
re-embedded. A file that disappears from a COMPLETE walk has its points
removed. Bylaws files are left to the bylaws pipeline; backup and recycle-bin
folders are skipped. Failed files are retried with backoff.

Run: .venv/bin/python nas_indexer.py   (see run-indexer.sh; logs to indexer.log)
"""
import hashlib
import io
import json
import os
import re
import sqlite3
import sys
import tempfile
import time
import unicodedata

from id_documents import is_identity_document
from id_content import identity_reason
import dedupe
import deletes
import file_rescue
from docx_clean import docx_text, flags_text

ID_DOC_MAX_PASSAGES = 10  # longer documents with an ID page are kept, masked
import urllib.error
import urllib.request
from collections import deque

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

# OCR is the expensive part. General NAS PDFs are mostly drawings and reports;
# cap OCR well below the bylaws pipeline's 300 pages. Must be set before the
# connector module is imported (it reads these at import time).
os.environ.setdefault("NAS_OCR_MAX_PAGES", os.environ.get("NAS_INDEXER_OCR_MAX_PAGES", "20"))
os.environ.setdefault("NAS_OCR_NICE", "15")

import connector  # noqa: E402  (SMB config, _connect, _extract_pdf, DENY_DIR)

ORG = os.environ.get("NAS_INDEXER_ORG", "trijya")
COLLECTION = os.environ.get("NAS_INDEXER_COLLECTION", "nas_documents_e5")
MODEL = os.environ.get("NAS_INDEXER_MODEL", "intfloat/multilingual-e5-large")
DIM = int(os.environ.get("NAS_INDEXER_DIM", "1024"))
PASSAGE_PREFIX = os.environ.get("NAS_INDEXER_PASSAGE_PREFIX", "passage: ")
CONNECTOR_URL = os.environ.get("NAS_INDEXER_CONNECTOR", "http://127.0.0.1:8787").rstrip("/")
QDRANT_URL = os.environ.get("NAS_INDEXER_QDRANT", "http://127.0.0.1:6333").rstrip("/")
QDRANT_KEY_FILE = os.path.expanduser(os.environ.get("NAS_INDEXER_QDRANT_KEY_FILE", "~/qdrant/api-key"))
STATE_DB = os.path.expanduser(os.environ.get("NAS_INDEXER_DB", "~/nas-indexer/state.db"))
STATUS_FILE = os.path.expanduser(os.environ.get("NAS_INDEXER_STATUS", "~/nas-indexer/status.json"))
WALK_EVERY = int(os.environ.get("NAS_INDEXER_WALK_EVERY", str(2 * 3600)))  # seconds between full walks
MAX_FILE_MB = int(os.environ.get("NAS_INDEXER_MAX_FILE_MB", "300"))
MAX_TEXT_CHARS = int(os.environ.get("NAS_INDEXER_MAX_TEXT_CHARS", "5000000"))  # = Forge RAG_MAX_TEXT_CHARS
MAX_ATTEMPTS = int(os.environ.get("NAS_INDEXER_MAX_ATTEMPTS", "4"))
# Gap E5: an over-size PDF is streamed to a temporary file and read page by
# page (never held in memory) up to this size; larger files are skipped.
HUGE_PDF_MAX_MB = int(os.environ.get("NAS_INDEXER_HUGE_PDF_MAX_MB", "2048"))
DEDUPE = os.environ.get("NAS_INDEXER_DEDUPE", "1") != "0"  # gap C7
# Gap E5: GAVE_UP and SKIPPED rows are re-queued once per value of this (bump it when the
# extraction code changes in a way that may read them now).
RESCUE_GENERATION = "2026-12-08-e5b"
WALK_MAX_RECONNECTS = int(os.environ.get("NAS_INDEXER_WALK_MAX_RECONNECTS", "50"))  # per share per walk (A13)
EMBED_BATCH = 64
UPSERT_BATCH = 256

# Hybrid collections (dense + sparse "bm25"): see the guard below. Same names as lib/rag/index-guard.ts.
WRITE_SPARSE = os.environ.get("RAG_INDEX_WRITE_SPARSE", "").strip().lower() in ("1", "true")
SPARSE_AVGDL = os.environ.get("RAG_INDEX_SPARSE_AVGDL", "").strip()
RAG_CORE_URL = os.environ.get("RAG_CORE_URL", "http://127.0.0.1:8790").rstrip("/")
SPARSE_BATCH = 64
INFO_TTL = 300  # seconds a collection's vector config is cached

# Text formats only. Images and drawings carry no indexable text.
EXTS = {"pdf", "doc", "docx", "xlsx", "xls", "txt", "csv", "tsv", "md", "rtf"}
# The bylaws folder belongs to the bylaws pipeline (its own collection),
# matched like lib/nas/bylaws-crawl.ts isBylawsPath: "utility data/By_Laws" at
# the share root (optionally under "Trijya Projects"). The rest of "utility
# data" is ordinary NAS content and is indexed here.
BYLAWS = re.compile(r"(?i)^/(trijya[\s_-]*projects?/+)?utility[\s_-]*data/+bye?[\s_-]*laws?(/|$)")

# Not documents: software installers and drivers copied onto the NAS, and the
# readme / licence / log files that come with them or that AutoCAD and Revit
# write next to drawings. Measured on WD (Oct 2026): ~1,500 of 27,000 text
# files were installer/driver content.
JUNK_DIR = re.compile(r"(?i)^(softwares?|drivers?|.*\bdriver\b.*|setup|installers?|program files.*|appdata|x64|x86|_?getintopc.*|"
                      r"libraries)$")  # "Libraries": Revit's bundled family/type catalogues under user profiles
JUNK_FILE = re.compile(r"(?i)^(readme|read me|license|licence|eula|.*licenseagreement.*|audit report|verifydbxml|changelog|version|third.?party.*|"
                       r"free download sketchup.*|.*\.log)(\s*\(\d+\))?\.(txt|rtf|md)$")

TARGET_CHARS, OVERLAP_CHARS = 1200, 150
MIN_CHUNK_LETTERS = int(os.environ.get("RAG_MIN_CHUNK_LETTERS", "40"))


def log(msg):
    print(time.strftime("%Y-%m-%d %H:%M:%S"), msg, flush=True)


# ── Forge-compatible chunking and ids ─────────────────────────────────────────

_JOINERS = {"\u094d", "\u200d", "\u200c"}  # virama, ZWJ, ZWNJ: the next letter belongs to this cluster


def boundary_at_or_before(s, idx):
    """Gap E4 (port of lib/rag/chunk.ts boundaryAtOrBefore, without a grapheme
    library): move a cut back so a chunk never starts with a combining mark
    (Devanagari vowel sign, nukta, virama) or right after a virama/joiner."""
    if idx <= 0:
        return 0
    if idx >= len(s):
        return len(s)
    i = idx
    while i > 0 and (unicodedata.category(s[i])[0] == "M" or s[i - 1] in _JOINERS):
        i -= 1
    return i


def chunk_text(text, target=TARGET_CHARS, overlap=OVERLAP_CHARS):
    """Port of lib/rag/chunk.ts chunkText (NFC, cluster-safe cuts: gap E4)."""
    clean = unicodedata.normalize("NFC", text).replace("\r\n", "\n").strip()
    if not clean:
        return []
    target = max(1, int(target))
    overlap = min(max(0, int(overlap)), target - 1)
    paragraphs = [p.strip() for p in re.split(r"\n{2,}", clean)]
    pieces = []
    for p in paragraphs:
        if not p:
            continue
        if len(p) <= target:
            pieces.append(p)
            continue
        i = 0
        while i < len(p):
            end = boundary_at_or_before(p, i + target)
            if end <= i:
                end = min(len(p), i + target)
            pieces.append(p[i:end])
            if end >= len(p):
                break
            nxt = boundary_at_or_before(p, end - overlap)
            i = nxt if nxt > i else end
    chunks, buf = [], ""
    for piece in pieces:
        candidate = f"{buf}\n\n{piece}" if buf else piece
        if len(candidate) > target and buf:
            chunks.append(buf)
            tail = buf[boundary_at_or_before(buf, max(0, len(buf) - overlap)):]
            buf = f"{tail}\n\n{piece}"
        else:
            buf = candidate
    if buf.strip():
        chunks.append(buf.strip())
    return chunks


def letter_count(text):
    """Letters in any script, including combining marks (Devanagari vowel signs)."""
    return sum(1 for ch in text if unicodedata.category(ch)[0] in ("L", "M"))


def substantive(chunks):
    return [c for c in chunks if letter_count(c) >= MIN_CHUNK_LETTERS]


def point_id(server, path, index):
    """Same as lib/rag/qdrant.ts pointId."""
    h = hashlib.sha256(f"{ORG}:{server}:{path}:{index}".encode()).hexdigest()
    return f"{h[0:8]}-{h[8:12]}-{h[12:16]}-{h[16:20]}-{h[20:32]}"


# ── HTTP helpers ─────────────────────────────────────────────────────────────

_QKEY = None


def _qkey():
    global _QKEY
    if _QKEY is None:
        _QKEY = open(QDRANT_KEY_FILE).read().strip()
    return _QKEY


def _http(method, url, body=None, headers=None, timeout=300):
    data = json.dumps(body).encode() if body is not None else None
    h = {"Content-Type": "application/json", **(headers or {})}
    req = urllib.request.Request(url, data=data, method=method, headers=h)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read() or b"{}")


def qdrant(method, path, body=None):
    return _http(method, QDRANT_URL + path, body, {"api-key": _qkey()})


def embed(texts):
    out = []
    for i in range(0, len(texts), EMBED_BATCH):
        batch = [PASSAGE_PREFIX + t for t in texts[i:i + EMBED_BATCH]]
        for attempt in range(5):
            try:
                r = _http("POST", CONNECTOR_URL + "/embed", {"model": MODEL, "texts": batch}, timeout=600)
                break
            except Exception:
                if attempt == 4:
                    raise
                time.sleep(5 * (attempt + 1))
        vecs = r.get("vectors") or []
        if len(vecs) != len(batch) or any(len(v) != DIM for v in vecs):
            raise RuntimeError(f"embedding returned {len(vecs)} vectors, wanted {len(batch)} x {DIM}")
        out.extend(vecs)
    return out


class WriteRefused(RuntimeError):
    """The write would leave points without a vector the collection holds. Nothing was written."""


class SparseWriteFailed(RuntimeError):
    """The sparse-aware path could not build a complete point. Nothing was written."""


_INFO = {}  # collection -> (fetched_at, info)


def collection_info(force=False):
    """The target collection's config, cached for INFO_TTL seconds. A failed read is never cached."""
    hit = _INFO.get(COLLECTION)
    if hit and not force and time.time() - hit[0] < INFO_TTL:
        return hit[1]
    r = qdrant("GET", f"/collections/{COLLECTION}")
    info = r.get("result", r) if isinstance(r, dict) else {}
    _INFO[COLLECTION] = (time.time(), info)
    return info


def sparse_names(info):
    sv = (((info or {}).get("config") or {}).get("params") or {}).get("sparse_vectors")
    return list(sv) if isinstance(sv, dict) else []


def write_plan():
    """("dense", None) | ("sparse", avgdl). Raises WriteRefused / SparseWriteFailed BEFORE anything is written."""
    def refuse(reason):
        log(f"[index-guard] REFUSED write to {COLLECTION}: {reason}")
        raise WriteRefused(f'Index write to "{COLLECTION}" REFUSED: {reason}')
    try:
        info = collection_info()
    except urllib.error.HTTPError as e:
        if e.code == 404:  # not created yet: ensure_collection makes a dense-only one
            return ("dense", None)
        refuse(f"its vector config could not be read (HTTP {e.code}), so a dense-only write cannot be ruled out as damaging")
    except Exception as e:
        refuse(f"its vector config could not be read ({type(e).__name__}: {str(e)[:100]}), so a dense-only write cannot be ruled out as damaging")
    names = sparse_names(info)
    if not names:
        return ("dense", None)
    how = f"it has sparse vector(s) [{', '.join(names)}]"
    if not WRITE_SPARSE:
        refuse(f"{how} and this writer supplies none; a dense-only upsert would silently drop the sparse vector and the registry fields. "
               "Set RAG_INDEX_WRITE_SPARSE=1 (with RAG_INDEX_SPARSE_AVGDL) or use the hybrid build script")
    if names != ["bm25"]:
        refuse(f'{how}; this writer can only supply "bm25"')
    try:
        avgdl = float(SPARSE_AVGDL)
    except ValueError:
        avgdl = 0.0
    if not avgdl > 0:
        log(f"[index-guard] sparse write to {COLLECTION} not possible: RAG_INDEX_SPARSE_AVGDL is not set")
        raise SparseWriteFailed(f'Sparse-aware index write to "{COLLECTION}" failed, nothing written: RAG_INDEX_SPARSE_AVGDL is not set '
                                "(the collection's avgdl, from its build manifest)")
    return ("sparse", avgdl)


def sparse_documents(texts, avgdl):
    """rag-core /v1/sparse, kind=document (the scheme the build script used). Tests replace this."""
    r = _http("POST", RAG_CORE_URL + "/v1/sparse", {"texts": texts, "kind": "document", "avgdl": avgdl}, timeout=60)
    return r.get("vectors")


def text_hash(text):
    """Same as lib/rag/v2/group.ts textHashOf and rag-core collection_build.text_hash."""
    t = re.sub(r"\s+", " ", unicodedata.normalize("NFKC", text or "")).strip().lower()
    return hashlib.sha256(t.encode("utf-8")).hexdigest()


def ensure_collection():
    try:
        collection_info(force=True)
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise
        qdrant("PUT", f"/collections/{COLLECTION}", {"vectors": {"size": DIM, "distance": "Cosine"}})
        log(f"created collection {COLLECTION}")
        collection_info(force=True)
    write_plan()  # refuses (loudly) at start-up when this writer cannot write the collection safely
    # The payload indexes Forge's ensureCollection creates (idempotent).
    for field, schema in (("organizationId", "keyword"), ("server", "keyword"), ("path", "keyword"), ("chunkIndex", "integer")):
        try:
            qdrant("PUT", f"/collections/{COLLECTION}/index?wait=true", {"field_name": field, "field_schema": schema})
        except Exception:
            pass


def _file_filter(server, path, min_index=None):
    must = [
        {"key": "organizationId", "match": {"value": ORG}},
        {"key": "server", "match": {"value": server}},
        {"key": "path", "match": {"value": path}},
    ]
    if min_index is not None:
        must.append({"key": "chunkIndex", "range": {"gte": min_index}})
    return {"must": must}


_CHUNK_KEYS = {"organizationId", "server", "path", "fileName", "chunkIndex", "text", "textHash", "contentFlags"}


def _sparse_for(chunks, avgdl):
    out = []
    try:
        for i in range(0, len(chunks), SPARSE_BATCH):
            part = chunks[i:i + SPARSE_BATCH]
            got = sparse_documents(part, avgdl)
            if not isinstance(got, list) or len(got) != len(part):
                raise RuntimeError(f"rag-core returned {len(got) if isinstance(got, list) else 'no'} vectors for {len(part)} texts")
            for k, v in enumerate(got):
                if not v or not v.get("indices") or len(v["indices"]) != len(v.get("values") or []):
                    raise RuntimeError(f"empty or malformed sparse vector for chunk {i + k}")
            out.extend(got)
    except Exception as e:
        log(f"[index-guard] sparse vectors failed ({len(chunks)} chunks): {e}; nothing written to {COLLECTION}")
        raise SparseWriteFailed(f'Sparse-aware index write to "{COLLECTION}" failed, nothing written: {e}')
    return out


def _existing_payloads(ids):
    found = {}
    try:
        for i in range(0, len(ids), UPSERT_BATCH):
            r = qdrant("POST", f"/collections/{COLLECTION}/points", {"ids": ids[i:i + UPSERT_BATCH], "with_payload": True, "with_vector": False})
            for p in r.get("result", []):
                found[str(p["id"])] = p.get("payload") or {}
    except Exception as e:
        why = f"existing payloads could not be read ({type(e).__name__}); a rewrite would drop the registry fields"
        log(f"[index-guard] {why}; nothing written to {COLLECTION}")
        raise SparseWriteFailed(f'Sparse-aware index write to "{COLLECTION}" failed, nothing written: {why}')
    return found


def upsert(server, path, chunks, vectors, flags=None):
    name = path.rsplit("/", 1)[-1]
    extra = {"contentFlags": flags} if flags else {}  # gap E9: hidden content was removed
    mode, avgdl = write_plan()  # raises before any write when the collection has a sparse vector this writer would drop
    ids = [point_id(server, path, j) for j in range(len(chunks))]
    sparse, existing = None, {}
    if mode == "sparse":
        # Everything that can fail comes first, so a failure writes nothing.
        sparse = _sparse_for(chunks, avgdl)
        existing = _existing_payloads(ids)
    for i in range(0, len(chunks), UPSERT_BATCH):
        pts = []
        for j in range(i, min(i + UPSERT_BATCH, len(chunks))):
            payload = {"organizationId": ORG, "server": server, "path": path, "fileName": name,
                       "chunkIndex": j, "text": chunks[j], **extra}
            if mode == "sparse":
                carried = {k: v for k, v in existing.get(ids[j], {}).items() if k not in _CHUNK_KEYS}
                payload = {**carried, **payload, "textHash": text_hash(chunks[j])}
                vector = {"": vectors[j], "bm25": sparse[j]}
            else:
                vector = vectors[j]
            pts.append({"id": ids[j], "vector": vector, "payload": payload})
        qdrant("PUT", f"/collections/{COLLECTION}/points?wait=true", {"points": pts})


def prune(server, path, keep):
    """Remove this file's points with chunkIndex >= keep (keep=0: all of them)."""
    qdrant("POST", f"/collections/{COLLECTION}/points/delete?wait=true", {"filter": _file_filter(server, path, keep)})


def prune_everywhere(server, path):
    """Gap A13: a deleted file's points go from every collection that may hold
    it (the live one and any extra, e.g. the next index version)."""
    for name in deletes.collections(COLLECTION):
        try:
            qdrant("POST", f"/collections/{name}/points/delete?wait=true", {"filter": _file_filter(server, path)})
        except urllib.error.HTTPError as e:
            if e.code != 404 or name == COLLECTION:  # an extra collection may not exist yet
                raise


def set_copies(c, server, path):
    """Gap C7: payload `copies` on a canonical file's points."""
    return dedupe.refresh_copies_payload(c, qdrant, COLLECTION, ORG, server, path)


# ── Extraction ───────────────────────────────────────────────────────────────

# One SMB session per share, reused for every file. Opening a new session per
# file made the WD NAS refuse connections after a while (Oct 2026: ~1,500
# files failed with ConnectionRefusedError), which can also hit people
# browsing the Files tab at the same time.
_SESSIONS = {}


def _session(server):
    if server not in _SESSIONS:
        _SESSIONS[server] = connector._connect(server)
    return _SESSIONS[server]


def _drop_session(server):
    conn, _ = _SESSIONS.pop(server, (None, None))
    if conn is not None:
        try:
            conn.close()
        except Exception:
            pass


def _fetch(server, path):
    for attempt in range(3):
        try:
            conn, share = _session(server)
            buf = io.BytesIO()
            conn.retrieveFile(share, path, buf)
            return buf.getvalue()
        except Exception:
            _drop_session(server)  # a broken session is replaced, not reused
            if attempt == 2:
                raise
            time.sleep(10 * (attempt + 1))


# Pages larger than about A2 (longest side in points) are drawing sheets. Their
# text layer, if any, is labels; OCR of a whole sheet takes up to a minute and
# yields little, so they are not OCR'd.
DRAWING_SHEET_PT = 1300
OCR_MAX_PAGES = int(os.environ.get("NAS_OCR_MAX_PAGES", "20"))


def _open_pdf(b=None, filename=None):
    """Gap E5: open a PDF; a damaged one is repaired with qpdf (pikepdf) first,
    an encrypted one is opened with the empty password or one from the PDF
    password list. Raises file_rescue.Skip when neither works."""
    import fitz
    try:
        doc = fitz.open(filename) if filename else fitz.open(stream=b, filetype="pdf")
    except Exception as e:
        fixed = file_rescue.repair_pdf(b) if b is not None else None
        if not fixed:
            raise file_rescue.Skip(f"damaged PDF: could not be opened or repaired ({type(e).__name__})")
        try:
            doc = fitz.open(stream=fixed, filetype="pdf")
        except Exception:
            raise file_rescue.Skip(f"damaged PDF: could not be opened or repaired ({type(e).__name__})")
    try:
        return file_rescue.unlock(doc, file_rescue.pdf_passwords())
    except file_rescue.Skip:
        doc.close()
        raise


def _pdf_text(b=None, filename=None):
    """Like the connector's extractor (text layer; OCR for unreadable pages),
    reading bytes already fetched (or a temporary file for a huge PDF), and
    skipping OCR on drawing sheets."""
    doc = _open_pdf(b, filename)
    try:
        if filename:
            return _pdf_pages_streamed(doc)
        pages = [p.get_text() for p in doc]
        bad = {i for i, t in enumerate(pages) if not connector._readable(t)}
        if len(bad) / (len(pages) or 1) < connector.UNREADABLE_DOC_SHARE:
            return "\n\n".join(pages).strip(), None
        ocr_ok = connector._HAVE_OCR and connector._tesseract_available()
        lang = connector._ocr_lang() if ocr_ok else None
        parts, size, ocred, sheets, skipped = [], 0, 0, 0, 0
        for i, t in enumerate(pages):
            if i not in bad:
                piece = t
            else:
                r = doc[i].rect
                if max(r.width, r.height) > DRAWING_SHEET_PT:
                    sheets += 1
                    continue
                if not ocr_ok or ocred >= OCR_MAX_PAGES:
                    skipped += 1
                    continue
                # The connector's OCR (the one the bylaws use): it replaced
                # OCR_ZOOM, which this still read, so every scanned PDF here
                # failed with AttributeError from 12 Nov.
                piece = connector._ocr_page(doc[i], lang)
                ocred += 1
            parts.append(piece)
            size += len(piece)
            if size > MAX_TEXT_CHARS:
                break
        notes = []
        if ocred:
            notes.append(f"{ocred} page(s) OCR'd")
        if sheets:
            notes.append(f"{sheets} drawing sheet(s) without text skipped")
        if skipped:
            notes.append(f"{skipped} unreadable page(s) left out")
        return "\n\n".join(parts).strip(), "; ".join(notes) or None
    finally:
        doc.close()


def _pdf_pages_streamed(doc):
    """Gap E5 (over-size PDFs): text layer page by page, stopping at
    MAX_TEXT_CHARS; no OCR (a 300 MB+ file is almost always drawings or a
    scan set far beyond the OCR cap)."""
    parts, size, n = [], 0, 0
    for page in doc:
        t = page.get_text()
        n += 1
        if connector._readable(t):
            parts.append(t)
            size += len(t)
        if size > MAX_TEXT_CHARS:
            break
    return "\n\n".join(parts).strip(), f"over-size PDF read page by page ({n} of {doc.page_count} pages, text layer only)"


def _decode(b):
    if b.startswith(b"\xff\xfe") or b.startswith(b"\xfe\xff"):
        return b.decode("utf-16", errors="replace")
    try:
        return b.decode("utf-8")
    except UnicodeDecodeError:
        return b.decode("cp1252", errors="replace")


def _sheet_text(b, ext):
    out = []
    if ext == "xlsx":
        import openpyxl
        wb = openpyxl.load_workbook(io.BytesIO(b), read_only=True, data_only=True)
        for ws in wb.worksheets:
            rows = [",".join("" if v is None else str(v) for v in row) for row in ws.iter_rows(values_only=True)]
            rows = [r for r in rows if r.strip(",")]
            if rows:
                out.append(f"# Sheet: {ws.title}\n" + "\n".join(rows))
    else:
        import xlrd
        wb = xlrd.open_workbook(file_contents=b)
        for sh in wb.sheets():
            rows = [",".join(str(c.value) if c.value not in ("", None) else "" for c in sh.row(r)) for r in range(sh.nrows)]
            rows = [r for r in rows if r.strip(",")]
            if rows:
                out.append(f"# Sheet: {sh.name}\n" + "\n".join(rows))
    return "\n\n".join(out)


def _xls_text(b):
    """Old binary Excel; LibreOffice converts what xlrd cannot read."""
    try:
        return _sheet_text(b, "xls")
    except Exception as e:
        if type(e).__name__ != "XLRDError" and not isinstance(e, AssertionError):
            raise
        return _sheet_text(file_rescue.soffice_convert(b, "xls", "xlsx"), "xlsx")


_SAME_KIND = {("text", "txt"), ("text", "csv"), ("text", "tsv"), ("text", "md")}


def extract(server, path, ext):
    """-> (text, note, flags) or raises with a reason (file_rescue.Skip for a
    permanent one). The file's CONTENT picks the reader (gap E5): an .xlsx
    that is an old binary workbook, an .xls that is an HTML table, a .pdf that
    is a macOS resource fork."""
    b = _fetch(server, path)
    kind = file_rescue.real_kind(ext, b)
    note = None if kind == ext or (kind, ext) in _SAME_KIND else f"read as {kind} (named .{ext})"
    flags = None
    if kind == "pdf":
        text, pdf_note = _pdf_text(b)
        note = "; ".join(x for x in (note, pdf_note) if x) or None
    elif kind == "docx":
        text, found = docx_text(b)  # gap E9: hidden text, tracked-change ghosts, comments removed
        flags = flags_text(found)
    elif kind == "doc":
        text, found = docx_text(file_rescue.soffice_convert(b, "doc", "docx"))
        flags = flags_text(found)
    elif kind == "xlsx":
        text = _sheet_text(b, "xlsx")
    elif kind == "xls":
        text = _xls_text(b)
    elif kind == "html":
        text = file_rescue.html_text(b)
    elif kind == "rtf":
        text = file_rescue.rtf_text(b)
    else:
        text = _decode(b)
    return text[:MAX_TEXT_CHARS], note, flags


def extract_huge_pdf(server, path):
    """Gap E5: a PDF over MAX_FILE_MB, streamed to a temporary file and read
    page by page."""
    conn, share = _session(server)
    with tempfile.NamedTemporaryFile(prefix="nas-huge-", suffix=".pdf") as f:
        try:
            conn.retrieveFile(share, path, f)
        except Exception:
            _drop_session(server)
            raise
        f.flush()
        text, note = _pdf_text(filename=f.name)
    return text[:MAX_TEXT_CHARS], note, None


# ── State ────────────────────────────────────────────────────────────────────

def db():
    os.makedirs(os.path.dirname(STATE_DB), exist_ok=True)
    c = sqlite3.connect(STATE_DB, timeout=30)
    c.execute("""CREATE TABLE IF NOT EXISTS files (
        server TEXT, path TEXT, size INTEGER, mtime INTEGER,
        status TEXT,            -- PENDING | INDEXED | NO_TEXT | ID_DOC | DUPLICATE | SKIPPED | FAILED | GAVE_UP
        chunks INTEGER DEFAULT 0, content_hash TEXT, error TEXT,
        attempts INTEGER DEFAULT 0, next_try REAL DEFAULT 0,
        indexed_at REAL, seen_walk INTEGER,
        PRIMARY KEY (server, path))""")
    c.execute("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)")
    if "flags" not in {r[1] for r in c.execute("PRAGMA table_info(files)")}:
        c.execute("ALTER TABLE files ADD COLUMN flags TEXT")  # gap E9: hidden content removed
    c.commit()
    dedupe.ensure_columns(c)
    deletes.ensure_table(c)
    return c


def requeue_gave_up_once(c):
    """Gap E5: files that gave up on older code get one more try on this code
    (attempts set so a single new failure gives up again)."""
    if meta_get(c, "rescue_generation") == RESCUE_GENERATION:
        return 0
    n = c.execute("UPDATE files SET status='PENDING', attempts=?, next_try=0 WHERE status IN ('GAVE_UP','SKIPPED')",
                  (MAX_ATTEMPTS - 1,)).rowcount
    meta_set(c, "rescue_generation", RESCUE_GENERATION)
    log(f"re-queued {n} gave-up file(s) once for {RESCUE_GENERATION}")
    return n


def meta_get(c, k, default=None):
    r = c.execute("SELECT v FROM meta WHERE k=?", (k,)).fetchone()
    return r[0] if r else default


def meta_set(c, k, v):
    c.execute("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", (k, str(v)))
    c.commit()


# ── Walk ─────────────────────────────────────────────────────────────────────

def walk(server, root="/", skip_bylaws=True):
    """All indexable files on a share (under `root`) -> (dict path -> (size,
    mtime), complete). The bylaws job (bylaws_job.py) walks only the bylaws
    folder, with skip_bylaws=False."""
    conn, share = connector._connect(server)
    found, complete = {}, True
    q = deque([root])
    reconnects, failed = 0, []
    try:
        while q:
            p = q.popleft()
            try:
                items = conn.listPath(share, p)
            except Exception as e:
                # Gap A13: one broken SMB session ("Invalid protocol header")
                # used to fail every later folder, so Seagate Download was
                # never walked completely (171 of 171 walks) and deletions
                # there never left the index. Reconnect and retry the folder.
                items = None
                if reconnects < WALK_MAX_RECONNECTS:
                    reconnects += 1
                    try:
                        conn.close()
                    except Exception:
                        pass
                    try:
                        conn, share = connector._connect(server)
                        items = conn.listPath(share, p)
                    except Exception as e2:
                        e = e2
                if items is None:
                    complete = False
                    if len(failed) < 20:
                        failed.append(f"{p} ({type(e).__name__})")
                    continue
            for f in items:
                if f.filename in (".", ".."):
                    continue
                fp = p.rstrip("/") + "/" + f.filename
                if f.isDirectory:
                    if not connector.DENY_DIR.search(f.filename) and not JUNK_DIR.match(f.filename) \
                            and not (skip_bylaws and BYLAWS.search(fp + "/")):
                        q.append(fp)
                    continue
                ext = f.filename.rsplit(".", 1)[-1].lower() if "." in f.filename else ""
                # "~$" = Office lock files; "._" = macOS AppleDouble resource
                # forks (26 of the GAVE_UP "PDFs", gap E5): not documents.
                if ext not in EXTS or f.filename.startswith(("~$", "._")) or JUNK_FILE.match(f.filename) \
                        or (skip_bylaws and BYLAWS.search(fp)):
                    continue
                # Gap A1: identity and financial documents are never indexed. Left
                # out of `found`, so a complete walk also removes any old points.
                if is_identity_document(fp):
                    continue
                found[fp] = (int(f.file_size), int(f.last_write_time or 0))
    finally:
        try:
            conn.close()
        except Exception:
            pass
    if reconnects or failed:
        log(f"walk {server}: {reconnects} reconnect(s); folders not listed: {failed[:5]}")
    return found, complete


def sync_walk(c):
    walk_no = int(meta_get(c, "walk_no", "0")) + 1
    total_new = total_changed = total_gone = 0
    for server in connector.SERVERS:
        t0 = time.time()
        try:
            found, complete = walk(server)
        except Exception as e:
            log(f"walk {server} failed: {type(e).__name__}: {e}")
            continue
        new, changed = record_walk(c, server, found, walk_no)
        gone = 0
        if complete:
            # Only a complete walk proves a file is gone (a folder that failed
            # to list would otherwise look like deleted files). Gap A13.
            gone = remove_missing(c, server, walk_no)
            meta_set(c, f"walk_complete:{server}", json.dumps({"walk": walk_no, "at": int(time.time()), "files": len(found)}))
        c.commit()
        log(f"walk {server}: {len(found)} indexable files, {new} new, {changed} changed, {gone} removed, "
            f"{'complete' if complete else 'INCOMPLETE (no removals)'}, {time.time() - t0:.0f}s")
        total_new += new; total_changed += changed; total_gone += gone
    meta_set(c, "walk_no", walk_no)
    meta_set(c, "last_walk", int(time.time()))
    return total_new, total_changed, total_gone


def record_walk(c, server, found, walk_no):
    """Queue new and changed files; mark every listed file as seen."""
    known = {p: (s, m, st) for p, s, m, st in c.execute("SELECT path, size, mtime, status FROM files WHERE server=?", (server,))}
    new = changed = 0
    for p, (size, mtime) in found.items():
        k = known.get(p)
        if k is None:
            c.execute("INSERT INTO files (server, path, size, mtime, status, seen_walk) VALUES (?,?,?,?, 'PENDING', ?)", (server, p, size, mtime, walk_no))
            new += 1
        elif (k[0], k[1]) != (size, mtime):
            c.execute("UPDATE files SET size=?, mtime=?, status='PENDING', attempts=0, next_try=0, seen_walk=? WHERE server=? AND path=?",
                      (size, mtime, walk_no, server, p))
            changed += 1
        else:
            c.execute("UPDATE files SET seen_walk=? WHERE server=? AND path=?", (walk_no, server, p))
    return new, changed


def remove_missing(c, server, walk_no):
    """Gap A13: tombstone files missing from a complete walk (see deletes.py);
    a removed canonical copy hands over to one of its duplicates (C7)."""
    canon_to_refresh = set()

    def on_removed(srv, path):
        row = c.execute("SELECT status, canonical_server, canonical_path FROM files WHERE server=? AND path=?", (srv, path)).fetchone()
        if row and row[0] == "DUPLICATE" and row[1]:
            canon_to_refresh.add((row[1], row[2]))
        dedupe.requeue_dependants(c, srv, path)

    removed, held, errors = deletes.remove_gone(c, server, walk_no, prune_everywhere, on_removed)
    for e in errors[:20]:
        log(f"remove {server}:{e}")
    if held:
        log(f"walk {server}: removals {held}")
    meta_set(c, f"removal_held:{server}", held or "")
    for cs, cp in canon_to_refresh:
        try:
            set_copies(c, cs, cp)
        except Exception as e:
            log(f"copies payload {cs}:{cp} failed: {e}")
    return removed


# ── Index one file ───────────────────────────────────────────────────────────

BACKOFF = [15 * 60, 3600, 6 * 3600, 24 * 3600]


def _read(server, path, ext, size):
    """-> (text, note, flags). Gap E5: an over-size PDF is read page by page
    from a temporary file; other over-size files are skipped with a reason."""
    if size > MAX_FILE_MB * 1024 * 1024:
        if ext != "pdf" or size > HUGE_PDF_MAX_MB * 1024 * 1024:
            raise file_rescue.Skip(f"file is {size / 1048576:.0f} MB, over the {MAX_FILE_MB} MB limit"
                                   + ("" if ext == "pdf" else " (only PDFs are read page by page)"))
        return extract_huge_pdf(server, path)
    return extract(server, path, ext)


def _refresh_old_canonical(c, old, new=None):
    if old and old[0] and tuple(old) != tuple(new or ()):
        try:
            set_copies(c, old[0], old[1])
        except Exception as e:
            log(f"copies payload {old[0]}:{old[1]} failed: {e}")


def index_one(c, server, path, size):
    ext = path.rsplit(".", 1)[-1].lower()
    if size == 0:
        c.execute("UPDATE files SET status='INDEXED', chunks=0, error='empty file', attempts=0 WHERE server=? AND path=?", (server, path))
        c.commit()
        return "empty file"
    row = c.execute("SELECT content_hash, chunks, status, canonical_server, canonical_path FROM files WHERE server=? AND path=?",
                    (server, path)).fetchone()
    old_canon = (row[3], row[4]) if row and row[2] == "DUPLICATE" else None
    try:
        text, note, flags = _read(server, path, ext, size)
        h = hashlib.sha256(text.encode("utf-8", errors="replace")).hexdigest()
        if row and row[0] == h:
            # Same text as before: keep NO_TEXT for a file that had no readable
            # passage (E6), and ID_DOC / DUPLICATE as they were (A1, C7).
            c.execute("UPDATE files SET status=CASE WHEN status IN ('ID_DOC','DUPLICATE') THEN status "
                      "WHEN coalesce(chunks,0)=0 THEN 'NO_TEXT' ELSE 'INDEXED' END, "
                      "error=CASE WHEN coalesce(chunks,0)=0 THEN error ELSE NULL END, attempts=0 WHERE server=? AND path=?", (server, path))
            c.commit()
            return "unchanged"
        # New text: this file is no longer the indexed copy its duplicates point at (C7).
        requeued = dedupe.requeue_dependants(c, server, path)
        chunks = substantive(chunk_text(text))
        # Gap A1: a short document whose text is an ID card, PAN card, passport
        # or ITR/Form 16/statement is never embedded (named like "scan001.pdf",
        # the name rule misses it). Long documents with an ID page are kept;
        # their numbers are masked when read.
        reason = identity_reason("\n".join(chunks[:3])) if 0 < len(chunks) <= ID_DOC_MAX_PASSAGES else None
        if reason:
            prune(server, path, 0)
            c.execute("UPDATE files SET status='ID_DOC', chunks=0, content_hash=?, error=?, attempts=0, next_try=0, indexed_at=?, "
                      "canonical_server=NULL, canonical_path=NULL WHERE server=? AND path=?",
                      (h, f"identity document by content ({reason}); not indexed", time.time(), server, path))
            c.commit()
            _refresh_old_canonical(c, old_canon)
            return "identity document (not indexed)"
        # Gap A1: in a longer document, a passage that IS an ID page (an
        # owner's Aadhaar in a PMAY or RERA file) is dropped; the rest stays.
        chunks = [ch for ch in chunks if not identity_reason(ch)]
        # Gap C7: the same text is already indexed from another copy.
        canon = dedupe.find_canonical(c, h, server, path) if DEDUPE and chunks else None
        if canon:
            prune(server, path, 0)
            dedupe.mark_duplicate(c, server, path, h, canon, time.time())
            c.execute("UPDATE files SET flags=? WHERE server=? AND path=?", (flags, server, path))
            c.commit()
            set_copies(c, canon[0], canon[1])
            _refresh_old_canonical(c, old_canon, canon)
            return f"duplicate of {canon[0]}:{canon[1]}"
        if chunks:
            upsert(server, path, chunks, embed(chunks), flags)
        prune(server, path, len(chunks))
        if not chunks:
            # Gap E6: no readable passage is not "indexed". NO_TEXT rows are
            # listed for review (a scan needing OCR, a broken font map) and are
            # not retried until the file changes.
            c.execute("UPDATE files SET status='NO_TEXT', chunks=0, content_hash=?, error=?, attempts=0, next_try=0, indexed_at=?, "
                      "flags=?, canonical_server=NULL, canonical_path=NULL WHERE server=? AND path=?",
                      (h, "no passage had enough readable text; needs OCR or review", time.time(), flags, server, path))
            c.commit()
            _refresh_old_canonical(c, old_canon)
            return "no readable text"
        c.execute("UPDATE files SET status='INDEXED', chunks=?, content_hash=?, error=?, attempts=0, next_try=0, indexed_at=?, "
                  "flags=?, canonical_server=NULL, canonical_path=NULL WHERE server=? AND path=?",
                  (len(chunks), h, note, time.time(), flags, server, path))
        c.commit()
        _refresh_old_canonical(c, old_canon)
        extra = f", hidden content removed ({flags})" if flags else ""
        return f"{len(chunks)} passages{extra}" + (f"; {requeued} copies re-queued" if requeued else "")
    except file_rescue.Skip as e:
        # Gap E5: a permanent, known reason. Not retried until the file changes;
        # nothing from an older readable version stays searchable.
        try:
            prune(server, path, 0)
        except Exception as pe:
            log(f"prune {server}:{path} failed: {pe}")
        dedupe.requeue_dependants(c, server, path)
        c.execute("UPDATE files SET status='SKIPPED', chunks=0, error=?, attempts=0, next_try=0, indexed_at=?, "
                  "canonical_server=NULL, canonical_path=NULL WHERE server=? AND path=?", (str(e)[:300], time.time(), server, path))
        c.commit()
        _refresh_old_canonical(c, old_canon)
        return f"skipped ({str(e)[:80]})"
    except Exception as e:
        reason = f"{type(e).__name__}: {str(e)[:300]}"
        a = (c.execute("SELECT attempts FROM files WHERE server=? AND path=?", (server, path)).fetchone() or [0])[0] + 1
        status = "GAVE_UP" if a >= MAX_ATTEMPTS else "FAILED"
        c.execute("UPDATE files SET status=?, error=?, attempts=?, next_try=? WHERE server=? AND path=?",
                  (status, reason, a, time.time() + BACKOFF[min(a - 1, len(BACKOFF) - 1)], server, path))
        c.commit()
        return f"failed ({reason[:80]})"


def write_status(c, extra=None):
    counts = dict(c.execute("SELECT status, count(*) FROM files GROUP BY status").fetchall())
    passages = c.execute("SELECT coalesce(sum(chunks),0) FROM files WHERE status='INDEXED'").fetchone()[0]
    week = time.time() - 7 * 86400
    held = {k.split(":", 1)[1]: v for k, v in c.execute("SELECT k, v FROM meta WHERE k LIKE 'removal_held:%' AND v<>''")}
    s = {"updated": int(time.time()), "collection": COLLECTION, "files": counts, "passages": passages,
         "last_walk": int(meta_get(c, "last_walk", "0")),
         "duplicates": dedupe.counts(c),
         "tombstones": {"total": c.execute("SELECT count(*) FROM tombstones").fetchone()[0],
                        "last7d": c.execute("SELECT count(*) FROM tombstones WHERE removed_at>?", (week,)).fetchone()[0]},
         "hiddenContentFiles": c.execute("SELECT count(*) FROM files WHERE flags IS NOT NULL AND flags<>''").fetchone()[0],
         **({"removalsHeld": held} if held else {}), **(extra or {})}
    tmp = STATUS_FILE + ".tmp"
    with open(tmp, "w") as f:
        json.dump(s, f)
    os.replace(tmp, STATUS_FILE)


def dedupe_existing(c, apply):
    """Gap C7 for files indexed before dedupe existed: print counts; with
    apply, delete the copies' points and mark them DUPLICATE."""
    groups = dedupe.plan(c)
    copies = sum(len(g[2]) for g in groups)
    passages = 0
    for _, _, cps in groups:
        for s_, p_ in cps:
            passages += (c.execute("SELECT coalesce(chunks,0) FROM files WHERE server=? AND path=?", (s_, p_)).fetchone() or [0])[0]
    summary = {"groups": len(groups), "copies": copies, "passagesToRemove": passages,
               "crossDrive": sum(1 for _, cn, cps in groups if any(s_ != cn[0] for s_, _ in cps))}
    log(f"dedupe plan: {json.dumps(summary)}")
    if not apply:
        return summary
    collapsed, done, errors = dedupe.apply_plan(c, groups, lambda s_, p_: prune(s_, p_, 0),
                                                lambda s_, p_: set_copies(c, s_, p_), time.time())
    for e in errors[:20]:
        log(f"dedupe error {e}")
    log(f"dedupe applied: {collapsed} copies collapsed into {done} canonical files, {len(errors)} errors")
    write_status(c)
    return {**summary, "collapsed": collapsed, "done": done, "errors": len(errors)}


def main():
    import argparse
    ap = argparse.ArgumentParser(description="Whole-NAS content indexer")
    ap.add_argument("--walk-only", action="store_true", help="walk the shares, update the queue, print counts, exit")
    ap.add_argument("--max-files", type=int, default=0, help="index at most N files, then exit (testing)")
    ap.add_argument("--dedupe", choices=("plan", "apply"), help="gap C7: collapse duplicates already indexed (plan = counts only)")
    args = ap.parse_args()

    c = db()
    ensure_collection()
    log(f"indexer up: org={ORG} collection={COLLECTION} model={MODEL} exts={sorted(EXTS)}")
    if args.dedupe:
        dedupe_existing(c, apply=args.dedupe == "apply")
        return
    requeue_gave_up_once(c)
    if args.walk_only:
        sync_walk(c)
        write_status(c)
        log(json.dumps(json.load(open(STATUS_FILE))))
        return
    done_since = 0
    while True:
        if args.max_files and done_since >= args.max_files:
            write_status(c)
            return
        if time.time() - int(meta_get(c, "last_walk", "0")) >= WALK_EVERY:
            n, ch, g = sync_walk(c)
            write_status(c)
        row = c.execute(
            "SELECT server, path, size FROM files WHERE status IN ('PENDING','FAILED') AND next_try<=? "
            "ORDER BY status='FAILED', size LIMIT 1", (time.time(),)).fetchone()
        if not row:
            write_status(c, {"idle": True})
            time.sleep(60)
            continue
        server, path, size = row
        t0 = time.time()
        result = index_one(c, server, path, size)
        done_since += 1
        log(f"{server}:{path} ({size / 1048576:.1f} MB): {result} in {time.time() - t0:.1f}s")
        if done_since % 25 == 0:
            write_status(c)


if __name__ == "__main__":
    main()
