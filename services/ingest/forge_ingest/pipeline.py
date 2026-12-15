"""One file through the pipeline (plan S3.1 steps a, d-m). Idempotent on the
file's SHA-256 per target collection; resumable (state in SQLite)."""
from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import time
import urllib.parse
import urllib.error
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

from . import PARSER_VERSION
from . import chunk as C
from . import convert, layout, ocr, pdf, projection, store, struct_v2, table_review, tables, triage
from .vendor.id_content import identity_reason
from .vendor.id_documents import is_identity_document

from . import near_dup  # own line: the registry stack (#41) edits the import line above

IMAGE_EXTS = {"jpg", "jpeg", "png", "tif", "tiff"}
OFFICE_EXTS = {"xlsx", "docx", "pptx", "html", "htm"}
CONVERT_OCR_SAMPLE_EVERY = int(os.environ.get("FORGE_INGEST_CONVERT_OCR_EVERY", "10"))
OCR_WORKERS = max(1, int(os.environ.get("FORGE_INGEST_OCR_WORKERS", "4")))


def log(msg: str):
    print(f"{datetime.now().strftime('%Y-%m-%d %H:%M:%S')} {msg}", flush=True)


# ── state ────────────────────────────────────────────────────────────────────

class State:
    def __init__(self, path: str):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        self.db = sqlite3.connect(path, timeout=120)  # shards share it
        self.db.execute("""CREATE TABLE IF NOT EXISTS files (
            server TEXT, path TEXT, sha256 TEXT, status TEXT, chunks INTEGER, error TEXT, updated REAL,
            PRIMARY KEY (server, path))""")
        self.db.commit()

    @property
    def fingerprints(self) -> "near_dup.Registry":
        if not hasattr(self, "_fp"):
            self._fp = near_dup.Registry(self.db)
        return self._fp

    def get(self, server: str, path: str):
        return self.db.execute("SELECT sha256, status, chunks FROM files WHERE server=? AND path=?", (server, path)).fetchone()

    def done_sha(self, sha: str):
        return self.db.execute("SELECT server, path FROM files WHERE sha256=? AND status='done'", (sha,)).fetchone()

    def put(self, server, path, sha, status, chunks=0, error=None):
        self.db.execute("INSERT OR REPLACE INTO files VALUES (?,?,?,?,?,?,?)", (server, path, sha, status, chunks, error, time.time()))
        self.db.commit()

    def counts(self) -> dict:
        return dict(self.db.execute("SELECT status, COUNT(*) FROM files GROUP BY status").fetchall())

    def total_chunks(self) -> int:
        return int(self.db.execute("SELECT COALESCE(SUM(chunks),0) FROM files WHERE status='done'").fetchone()[0])


# ── intake ───────────────────────────────────────────────────────────────────

def sniff(head: bytes) -> str:
    if head.startswith(b"%PDF"):
        return "application/pdf"
    if head.startswith(b"PK\x03\x04"):
        return "application/zip"
    if head.startswith(b"\x89PNG"):
        return "image/png"
    if head.startswith(b"\xff\xd8"):
        return "image/jpeg"
    if head[:4] in (b"II*\x00", b"MM\x00*"):
        return "image/tiff"
    return "application/octet-stream"


def fetch(settings, server: str, path: str, dest_dir: str, attempts: int = 20) -> tuple:
    """Read-only download through the connector, waiting out a connector
    restart (connection refused / 5xx) for up to ~10 minutes. Returns
    (file, sha256, size, mime)."""
    for k in range(attempts):
        try:
            return _fetch_once(settings, server, path, dest_dir)
        except urllib.error.HTTPError as e:
            if e.code < 500 or k == attempts - 1:
                raise
        except urllib.error.URLError:
            if k == attempts - 1:
                raise
        log(f"  connector unavailable; retry {k + 1}/{attempts} in 30s")
        time.sleep(30)
    raise RuntimeError("unreachable")


def _fetch_once(settings, server: str, path: str, dest_dir: str) -> tuple:
    os.makedirs(dest_dir, exist_ok=True)
    ext = path.rsplit(".", 1)[-1].lower() if "." in path else "bin"
    tmp = os.path.join(dest_dir, hashlib.sha1(f"{server}:{path}".encode()).hexdigest() + "." + ext)
    url = f"{settings.connector_url}/download?" + urllib.parse.urlencode({"server": server, "path": path})
    h = hashlib.sha256()
    size = 0
    with urllib.request.urlopen(url, timeout=1800) as r, open(tmp, "wb") as f:
        head = b""
        while True:
            b = r.read(1 << 20)
            if not b:
                break
            if not head:
                head = b[:8]
            h.update(b)
            f.write(b)
            size += len(b)
            if size > settings.max_file_mb * 1024 * 1024:
                raise RuntimeError(f"over {settings.max_file_mb} MB")
    return tmp, h.hexdigest(), size, sniff(head)


# ── PDF ──────────────────────────────────────────────────────────────────────

def _runs(pages: list, size: int) -> list:
    """Contiguous runs of 0-based page indexes, each at most `size` long."""
    out, cur = [], []
    for p in pages:
        if cur and (p != cur[-1] + 1 or len(cur) >= size):
            out.append(cur)
            cur = []
        cur.append(p)
    if cur:
        out.append(cur)
    return out


def _lines_in(page_data, box) -> int:
    if not box:
        return 0
    x0, y0, x1, y1 = box
    inside = [s for s in page_data.spans if x0 - 1 <= (s.x0 + s.x1) / 2 <= x1 + 1 and y0 - 1 <= (s.y0 + s.y1) / 2 <= y1 + 1]
    return len(pdf.lines_of(inside))


def ocr_lang_for(settings, languages: list, pages: list) -> str:
    """English-only OCR (about half the time of hin+eng) for a document the
    registry says is English only and whose text layer has no Devanagari and
    no legacy Hindi font; otherwise the full setting (hin+eng)."""
    if languages != ["en"] or "+" not in settings.ocr_lang:
        return settings.ocr_lang
    if any(triage._DEVA.search(p.text or "") for p in pages):
        return settings.ocr_lang
    if any(s.font and triage.LEGACY_FONT.search(s.font) for p in pages for s in p.spans):
        return settings.ocr_lang
    return "eng"


def triage_pages(pages: list) -> tuple:
    """Route every page (E2). Returns (Kruti fonts, {page: route},
    {page: text for KEEP/CONVERT pages}, page records for the audit)."""
    fonts_named = {s.font for p in pages for s in p.spans if s.font and triage.LEGACY_FONT.search(s.font)}
    kfonts = convert.legacy_fonts_for(pages, fonts_named, convert.kruti_fonts(pages))
    routes, texts, page_rec = {}, {}, []
    for p in pages:
        m = triage.page_metrics(p, kfonts)
        route, why = triage.decide(m)
        rec = {"p": p.index + 1, "r": route, "why": why, "m": {k: v for k, v in m.as_dict().items() if k != "legacy_fonts"}}
        if m.legacy_fonts:
            rec["fonts"] = list(m.legacy_fonts)[:4]
        if route == triage.CONVERT:
            text = convert.page_text(p, kfonts)
            ok, why2 = triage.converted_ok(text)
            rec["convert_check"] = why2
            if not ok:
                route, rec["r"], rec["why"] = triage.OCR, triage.OCR, why2
            else:
                texts[p.index] = text
        elif route == triage.KEEP:
            texts[p.index] = p.text
        routes[p.index] = route
        page_rec.append(rec)
    return kfonts, routes, texts, page_rec


def triage_file(settings, meta: dict, audit_file) -> dict:
    """Triage only (no OCR, layout or writes): the page routes of one file,
    for a whole-corpus page-quality survey that runs in minutes."""
    rec = {"server": meta["server"], "path": meta["path"], "docId": meta.get("id"), "mode": "triage-only"}
    tmp = None
    try:
        if is_identity_document(meta["path"]):
            rec.update(status="skipped", reason="identity document by name")
            return rec
        tmp, sha, size, mime = fetch(settings, meta["server"], meta["path"], os.path.join(settings.work_dir, "tmp"))
        rec.update(sha256=sha, size=size, mime=mime)
        if mime != "application/pdf":
            rec.update(status="not_pdf")
            return rec
        doc = pdf.open_pdf(tmp)
        try:
            pages = [pdf.read_page(doc, i) for i in range(len(doc))]
        finally:
            doc.close()
        kfonts, routes, _, page_rec = triage_pages(pages)
        rec.update(status="done", page_count=len(pages), pages=page_rec, kruti_fonts=sorted(kfonts))
        return rec
    except Exception as e:
        rec.update(status="failed", error=f"{type(e).__name__}: {str(e)[:300]}")
        return rec
    finally:
        if tmp and os.path.exists(tmp):
            os.unlink(tmp)
        if audit_file is not None:
            audit_file.write(json.dumps(rec, ensure_ascii=False) + "\n")
            audit_file.flush()


def process_pdf(settings, path: str, audit: dict, on_pages=None) -> list:
    t = audit["timings"]
    t0 = time.time()
    doc = pdf.open_pdf(path)
    try:
        n = len(doc)
        pages = [pdf.read_page(doc, i) for i in range(n)]
        if on_pages is not None:
            on_pages([p.text for p in pages])   # may raise NearDuplicate before the heavy work
        kfonts, routes, texts, page_rec = triage_pages(pages)
        t["triage"] = round(time.time() - t0, 2)
        log(f"  triage {n} pages in {t['triage']}s: {dict(Counter(routes.values()))}")

        # OCR (scans, broken layers, failed conversions) + sampled check of conversions
        t0 = time.time()
        ocr_blocks = {}
        convert_pages = [i for i, r in routes.items() if r == triage.CONVERT]
        sample = set(convert_pages[::CONVERT_OCR_SAMPLE_EVERY]) if CONVERT_OCR_SAMPLE_EVERY > 0 else set()
        todo = sorted(i for i, r in routes.items() if r == triage.OCR or i in sample)
        lang = ocr_lang_for(settings, audit.get("languages") or [], pages)
        audit["ocr_lang"] = lang
        results = {}
        # pdfium is not thread-safe: render here, OCR (a tesseract process per
        # page, one thread each) in a small pool.
        with ThreadPoolExecutor(max_workers=OCR_WORKERS) as pool:
            for k in range(0, len(todo), OCR_WORKERS * 2):
                batch = todo[k:k + OCR_WORKERS * 2]
                imgs = {i: pdf.render_gray(doc, i, settings.ocr_dpi) for i in batch}
                futs = {i: pool.submit(ocr.ocr_image, imgs[i], lang, settings.tesseract_cmd) for i in batch}
                results.update({i: f.result() for i, f in futs.items()})
                if len(results) % 100 < len(batch):
                    log(f"  ocr {len(results)}/{len(todo)} pages ({lang}), {time.time() - t0:.0f}s")
        for i in todo:
            res = results[i]
            rec = page_rec[i]
            if routes[i] == triage.CONVERT:
                d = ocr.cer(texts[i], res.text)
                rec["convert_vs_ocr_cer"] = round(d, 3)
                if d > 0.6 and res.confidence >= 70:
                    routes[i], rec["r"], rec["why"] = triage.OCR, triage.OCR, f"conversion disagrees with OCR (CER {d:.2f})"
                else:
                    continue
            rec["ocr"] = {"conf": res.confidence, "variant": res.variant, "repeats_cut": res.repeats_cut,
                         "digits_fixed": res.digits_fixed, "catastrophic": res.catastrophic}
            if res.catastrophic:
                routes[i] = rec["r"] = "ocr_failed"
                continue
            kept, dropped = triage.language_lines(res.text)
            rec["ocr"]["lines_dropped"] = dropped
            if triage.text_stats(kept)["letters"] < triage.MIN_TEXT_CHARS:
                # a drawing or photo: OCR finds shapes, not words
                routes[i] = rec["r"] = "ocr_no_text"
                rec["why"] = "OCR found no language (drawing or picture)"
                continue
            texts[i] = kept
            ocr_blocks[i] = layout.text_blocks(kept, i + 1)
        t["ocr"] = round(time.time() - t0, 2)

        # ID pages dropped (A1), on the final text of each page
        for i, text in list(texts.items()):
            why = identity_reason(text)
            if why:
                routes[i] = page_rec[i]["r"] = "id_page"
                page_rec[i]["why"] = f"identity page ({why})"
                texts.pop(i)
                ocr_blocks.pop(i, None)

        # Layout and tables (Docling) over text-layer pages
        t0 = time.time()
        blocks = []
        layout_pages = [i for i, r in routes.items() if r in (triage.KEEP, triage.CONVERT)]
        conv_set = {i for i in layout_pages if routes[i] == triage.CONVERT}

        def cell_text(cell, page_no, height):
            if page_no - 1 in conv_set and getattr(cell, "bbox", None) is not None:
                got = convert.text_in_box(pages[page_no - 1], kfonts, layout._bl_box(cell.bbox, height))
                if got:
                    return got
            return cell.text or ""

        def item_text(item, page_no, height):
            if page_no - 1 in conv_set and item.prov:
                got = convert.text_in_box(pages[page_no - 1], kfonts, layout._bl_box(item.prov[0].bbox, height))
                if got:
                    return got
            return getattr(item, "text", "") or ""

        audit["layout_failures"] = []
        for run in _runs(layout_pages, settings.docling_window):
            try:
                ddoc = layout.convert_pdf_window(path, run[0] + 1, run[-1] + 1, settings.docling_threads)
                got = layout.blocks_from_doc(ddoc, cell_text, item_text)
                got = [b for b in got if (b.page - 1) in set(run)]
                blocks.extend(got)
                log(f"  layout pages {run[0] + 1}-{run[-1] + 1}: {len(got)} blocks, {sum(1 for b in got if b.kind == layout.TABLE)} tables")
            except Exception as e:  # fall back to the page text, recorded
                audit["layout_failures"].append({"pages": [run[0] + 1, run[-1] + 1], "error": f"{type(e).__name__}: {str(e)[:200]}"})
                for i in run:
                    blocks.extend(layout.text_blocks(texts.get(i, ""), i + 1))
        for i, bl in ocr_blocks.items():
            blocks.extend(bl)
        order = {id(b): k for k, b in enumerate(blocks)}
        blocks.sort(key=lambda b: (b.page, order[id(b)]))
        t["layout"] = round(time.time() - t0, 2)

        blocks, merges = tables.stitch(blocks)
        tab_rec = []
        for b in blocks:
            if b.kind != layout.TABLE:
                continue
            lines = sum(_lines_in(pages[pg - 1], box) for pg, box in b.table.boxes if 0 < pg <= n)
            b.table.issues = tables.validate(b.table, lines)
            tab_rec.append({"pages": [b.table.page_start, b.table.page_end], "rows": len(b.table.rows), "cols": b.table.ncols,
                            "header_rows": b.table.header_rows, "pieces": b.table.pieces, "issues": b.table.issues,
                            "caption": b.table.caption[:120]})
        audit["pages"] = page_rec
        audit["tables"] = tab_rec
        audit["table_merges"] = merges
        audit["page_count"] = n
        return blocks
    finally:
        doc.close()


def process_image(settings, path: str, audit: dict) -> list:
    t0 = time.time()
    blocks, page_rec = [], []
    for k, img in enumerate(ocr.image_frames(path), 1):
        res = ocr.ocr_image(img, settings.ocr_lang, settings.tesseract_cmd)
        rec = {"p": k, "r": triage.OCR, "why": "image file", "ocr": {"conf": res.confidence, "repeats_cut": res.repeats_cut, "catastrophic": res.catastrophic}}
        kept, rec["ocr"]["lines_dropped"] = triage.language_lines(res.text)
        if res.catastrophic:
            rec["r"] = "ocr_failed"
        elif triage.text_stats(kept)["letters"] < triage.MIN_TEXT_CHARS:
            rec["r"], rec["why"] = "ocr_no_text", "OCR found no language"
        elif identity_reason(kept):
            rec["r"], rec["why"] = "id_page", "identity page"
        else:
            blocks.extend(layout.text_blocks(kept, k))
        page_rec.append(rec)
    audit["pages"], audit["tables"], audit["page_count"] = page_rec, [], len(page_rec)
    audit["timings"]["ocr"] = round(time.time() - t0, 2)
    return blocks


def process_office(settings, path: str, audit: dict) -> list:
    t0 = time.time()
    ddoc = layout.convert_office(path)
    blocks = layout.blocks_from_doc(ddoc)
    blocks, merges = tables.stitch(blocks)
    tab_rec = []
    for b in blocks:
        if b.kind == layout.TABLE:
            b.table.issues = tables.validate(b.table)
            tab_rec.append({"pages": [b.table.page_start, b.table.page_end], "rows": len(b.table.rows), "cols": b.table.ncols,
                            "header_rows": b.table.header_rows, "pieces": b.table.pieces, "issues": b.table.issues, "caption": b.table.caption[:120]})
    text = "\n".join(b.text for b in blocks if b.text)
    if identity_reason(text):
        audit["pages"] = [{"p": 1, "r": "id_page", "why": "identity document by content"}]
        audit["tables"], audit["page_count"] = [], 1
        return []
    audit["pages"] = [{"p": 1, "r": "office", "why": "native Office/HTML parse"}]
    audit["tables"], audit["page_count"], audit["table_merges"] = tab_rec, 1, merges
    audit["timings"]["layout"] = round(time.time() - t0, 2)
    return blocks


# ── one file ─────────────────────────────────────────────────────────────────

def require_projection_for_struct():
    """Struct v2 (plan S2.06) writes only through the projection (one writer, S2.04)."""
    if struct_v2.enabled() and not projection.enabled():
        raise RuntimeError("FORGE_STRUCT_V2=1 needs FORGE_INGEST_PROJECTION=1: struct v2 payloads come only from the registry projection")


def payloads(meta: dict, chunks: list, sha: str, collection: str, org: str, chunker: str = C.CHUNKER_VERSION) -> list:
    now = datetime.now(timezone.utc).isoformat()
    if projection.enabled():  # one writer: the registry projection (plan S2.04)
        return projection.project(meta, chunks, sha, collection, org, PARSER_VERSION, chunker, now)
    name = meta["path"].rsplit("/", 1)[-1]
    out = []
    for c in chunks:
        out.append({
            "organizationId": org, "server": meta["server"], "path": meta["path"], "fileName": name,
            "chunkIndex": c.index, "text": c.text, "contextPrefix": c.prefix, "kind": c.kind,
            "page": c.page, "pageEnd": c.page_end, "clausePath": c.clause_path, "tableId": c.table_id or None,
            "rowIndex": c.row_index if c.row_index >= 0 else None, "rowText": c.row_text or None,
            "docId": meta.get("id"), "sha256": sha, "title": meta.get("title"),
            "jurisdictionState": meta.get("jurisdictionState"), "jurisdictionCity": meta.get("jurisdictionCity"),
            "authority": meta.get("authority"), "docType": meta.get("docType"), "status": meta.get("status"),
            "languages": meta.get("languages") or [], "sensitivity": "none",
            "parserVersion": PARSER_VERSION, "chunker": C.CHUNKER_VERSION, "collection": collection, "ingestedAt": now,
        })
    return out


class NearDuplicate(Exception):
    """The document's text is already read (another copy, another cover)."""

    def __init__(self, of: str):
        super().__init__(of)
        self.of = of


def _near_duplicate_check(state: "State", server: str, path: str, page_texts: list) -> None:
    match = state.fingerprints.claim_or_match(server, path, near_dup.fingerprints(page_texts))
    if match:
        log(f"  near duplicate of {match[0]}:{match[1]} (same page texts): not read again")
        raise NearDuplicate(f"{match[0]}:{match[1]}")


def near_dup_hook(settings, state, server: str, path: str):
    """The page hook for process_pdf: only with FORGE_NEAR_DUP_SKIP (RT-B-03)."""
    if not getattr(settings, "near_dup_skip", False):
        return None
    return lambda texts: _near_duplicate_check(state, server, path, texts)


def run_file(settings, meta: dict, collection: str, qd, embedder, state: State, audit_file, dry: bool = False) -> dict:
    server, path = meta["server"], meta["path"]
    audit = {"server": server, "path": path, "docId": meta.get("id"), "collection": collection, "languages": meta.get("languages") or [],
             "parserVersion": PARSER_VERSION, "chunker": C.CHUNKER_VERSION, "timings": {}, "status": "started"}
    t_all = time.time()
    tmp = None
    try:
        if is_identity_document(path):
            audit.update(status="skipped", reason="identity document by name")
            state.put(server, path, "", "skipped", 0, audit["reason"])
            return audit
        t0 = time.time()
        tmp, sha, size, mime = fetch(settings, server, path, os.path.join(settings.work_dir, "tmp"))
        audit.update(sha256=sha, size=size, mime=mime)
        audit["timings"]["download"] = round(time.time() - t0, 2)
        dup = state.done_sha(sha)
        if dup and (dup[0], dup[1]) != (server, path):
            audit.update(status="duplicate", duplicate_of=f"{dup[0]}:{dup[1]}")
            state.put(server, path, sha, "duplicate", 0, audit["duplicate_of"])
            return audit
        ext = path.rsplit(".", 1)[-1].lower()
        if mime == "application/pdf":
            blocks = process_pdf(settings, tmp, audit, on_pages=near_dup_hook(settings, state, server, path))
        elif ext in IMAGE_EXTS or mime.startswith("image/"):
            blocks = process_image(settings, tmp, audit)
        elif ext in OFFICE_EXTS:
            blocks = process_office(settings, tmp, audit)
        else:
            raise RuntimeError(f"unsupported file type {ext} ({mime})")
        t0 = time.time()
        v2 = struct_v2.enabled()
        if v2:  # struct index v2 (plan S2.06): no prefix from raw titles; payloads and prefix from the projection
            require_projection_for_struct()
            res = struct_v2.chunk_blocks(blocks)
            chunks = res.units
            audit["chunker"] = struct_v2.CHUNKER_VERSION
            audit["table_review"] = table_review.rows(meta.get("id") or "", res.tables, table_review.gold())
        else:
            doc_meta = {"state": meta.get("jurisdictionState"), "authority": meta.get("authority"),
                        "title": triage.clean_title(meta.get("title") or "", meta.get("fileName") or path.rsplit("/", 1)[-1])}
            chunks = C.chunk_blocks(blocks, doc_meta)
        audit["timings"]["chunk"] = round(time.time() - t0, 2)
        audit["chunks"] = dict(Counter(c.kind for c in chunks))
        if dry:
            audit["status"] = "dry"
            audit["sample_chunks"] = [{"kind": c.kind, "prefix": c.prefix, "text": c.text[:300], "page": c.page} for c in chunks[:5]]
            return audit
        org = settings.org
        pls = None
        if v2:  # payloads first: the embedded prefix is the projection's (approved fields only)
            pls = payloads(meta, chunks, sha, collection, org, struct_v2.CHUNKER_VERSION)
            struct_v2.apply_prefixes(chunks, pls)
            audit["struct"] = struct_v2.stats(chunks, res.tables)
        t0 = time.time()
        vectors = embedder.embed([c.embed_text for c in chunks]) if chunks else []
        audit["timings"]["embed"] = round(time.time() - t0, 2)
        t0 = time.time()
        pts = [{"id": store.point_id(org, server, path, c.index), "vector": v, "payload": p}
               for c, v, p in zip(chunks, vectors, pls if v2 else payloads(meta, chunks, sha, collection, org))]
        qd.delete_doc(collection, {"server": server, "path": path})  # a retry never leaves stale chunks
        qd.upsert(collection, pts)
        written = qd.count(collection, {"must": [{"key": "server", "match": {"value": server}}, {"key": "path", "match": {"value": path}}]})
        if written != len(pts):
            raise RuntimeError(f"wrote {written} points, expected {len(pts)}")
        audit["timings"]["write"] = round(time.time() - t0, 2)
        audit.update(status="done", points=len(pts))
        state.put(server, path, sha, "done", len(pts))
        if settings.near_dup_skip:
            state.fingerprints.finish(server, path, "done")
        return audit
    except NearDuplicate as nd:
        audit.update(status="near_duplicate", duplicate_of=nd.of)
        state.put(server, path, audit.get("sha256", ""), "near_duplicate", 0, nd.of)
        return audit
    except Exception as e:
        audit.update(status="failed", error=f"{type(e).__name__}: {str(e)[:300]}")
        state.put(server, path, audit.get("sha256", ""), "failed", 0, audit["error"])
        if settings.near_dup_skip:
            state.fingerprints.finish(server, path, "failed")
        return audit
    finally:
        audit["timings"]["total"] = round(time.time() - t_all, 2)
        if tmp and os.path.exists(tmp):
            os.unlink(tmp)
        if audit_file is not None:
            audit_file.write(json.dumps(audit, ensure_ascii=False) + "\n")
            audit_file.flush()
