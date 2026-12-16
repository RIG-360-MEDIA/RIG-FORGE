"""Forge Document JSON schema (forge-doc/1) and a validator.

A Forge Document is one registry document read page by page. Every block carries an anchor
(pdf = registry id, page, bbox in PDF points) so any answer can point at the exact box.
bbox unit is ALWAYS PDF points (1/72 in), origin top-left of the page as rendered (rotation applied).
"""
from __future__ import annotations

SCHEMA_VERSION = "forge-doc/1"
READERS = ["textlayer", "kruti", "ocr-dots", "none"]
BLOCK_TYPES = ["heading", "paragraph", "list_item", "table", "table_row", "caption", "footnote",
               "page_header", "page_footer", "figure"]

_BBOX = {"type": "array", "items": {"type": "number"}, "minItems": 4, "maxItems": 4}
_NBBOX = {"anyOf": [_BBOX, {"type": "null"}]}
_CELL = {
    "type": "object", "required": ["text", "bbox"],
    "properties": {"text": {"type": "string"}, "bbox": _NBBOX,
                   "rowspan": {"type": "integer", "minimum": 1}, "colspan": {"type": "integer", "minimum": 1}},
}
_ROWS = {"type": "array", "items": {"type": "array", "items": _CELL}}
_ANCHOR = {"type": "object", "required": ["pdf", "page", "bbox"],
           "properties": {"pdf": {"type": "string"}, "page": {"type": "integer", "minimum": 1}, "bbox": _BBOX}}
_BLOCK = {
    "type": "object",
    "required": ["id", "type", "text", "bbox", "reading_order", "level", "confidence", "anchor"],
    "properties": {
        "id": {"type": "string"}, "type": {"enum": BLOCK_TYPES}, "text": {"type": "string"}, "bbox": _BBOX,
        "reading_order": {"type": "integer", "minimum": 0},
        "level": {"anyOf": [{"type": "integer", "minimum": 1, "maximum": 6}, {"type": "null"}]},
        "confidence": {"anyOf": [{"type": "number", "minimum": 0, "maximum": 1}, {"type": "null"}]},
        "anchor": _ANCHOR,
        "table": {"type": "object", "required": ["header_rows", "body_rows", "n_cols", "header_inferred"],
                  "properties": {"header_rows": _ROWS, "body_rows": _ROWS, "n_cols": {"type": "integer", "minimum": 0},
                                 "header_inferred": {"type": "boolean"}}},
        "source": {"type": "object"},
    },
    "allOf": [{"if": {"properties": {"type": {"const": "table"}}}, "then": {"required": ["table"]}}],
}
_QUALITY = {
    "type": "object",
    "required": ["char_error_proxy", "garbled", "parse_error", "duplicated_lines_removed", "needs_retry"],
    "properties": {
        "char_error_proxy": {"type": "number", "minimum": 0, "maximum": 1},
        "garbled": {"type": "boolean"},
        "parse_error": {"anyOf": [{"type": "string"}, {"type": "null"}]},
        "duplicated_lines_removed": {"type": "integer", "minimum": 0},
        "needs_retry": {"type": "boolean"},
        "retry_reasons": {"type": "array", "items": {"type": "string"}},
        "notes": {"type": "array", "items": {"type": "string"}},
    },
}
_PAGE = {
    "type": "object", "required": ["page", "width", "height", "reader", "blocks", "quality"],
    "properties": {"page": {"type": "integer", "minimum": 1}, "width": {"type": "number", "exclusiveMinimum": 0},
                   "height": {"type": "number", "exclusiveMinimum": 0}, "reader": {"enum": READERS},
                   "blocks": {"type": "array", "items": _BLOCK}, "quality": _QUALITY},
}
DOCUMENT_SCHEMA = {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "title": "Forge Document", "type": "object",
    "required": ["schema_version", "doc_id", "bbox_unit", "page_count", "pages"],
    "properties": {
        "schema_version": {"const": SCHEMA_VERSION}, "doc_id": {"type": "string", "minLength": 1},
        "bbox_unit": {"const": "pt"}, "page_count": {"type": "integer", "minimum": 0},
        "pages": {"type": "array", "items": _PAGE},
        "stats": {"type": "object"}, "source": {"type": "object"},
    },
}


def validate_document(doc: dict) -> list:
    """Return a list of error strings (empty = valid). Schema plus structural invariants."""
    import jsonschema
    errs = [f"{'/'.join(map(str, e.absolute_path))}: {e.message[:120]}"
            for e in jsonschema.Draft202012Validator(DOCUMENT_SCHEMA).iter_errors(doc)][:20]
    if errs:
        return errs
    if doc["page_count"] != len(doc["pages"]):
        errs.append("page_count != len(pages)")
    seen = set()
    for pg in doc["pages"]:
        if pg["page"] in seen:
            errs.append(f"duplicate page {pg['page']}")
        seen.add(pg["page"])
        ids = [b["id"] for b in pg["blocks"]]
        if len(set(ids)) != len(ids):
            errs.append(f"p{pg['page']}: duplicate block ids")
        if [b["reading_order"] for b in pg["blocks"]] != list(range(len(pg["blocks"]))):
            errs.append(f"p{pg['page']}: reading_order not 0..n-1 in order")
        for b in pg["blocks"]:
            if b["anchor"]["page"] != pg["page"] or b["anchor"]["pdf"] != doc["doc_id"]:
                errs.append(f"{b['id']}: anchor does not match page/doc")
    return errs[:20]


def anchors_outside(doc: dict, tol: float = 2.0) -> list:
    """Blocks whose bbox leaves the page rectangle by more than tol points, or is inverted."""
    bad = []
    for pg in doc["pages"]:
        w, h = pg["width"], pg["height"]
        for b in pg["blocks"]:
            x0, y0, x1, y1 = b["bbox"]
            if x1 < x0 or y1 < y0 or x0 < -tol or y0 < -tol or x1 > w + tol or y1 > h + tol:
                bad.append((pg["page"], b["id"], b["bbox"]))
    return bad
