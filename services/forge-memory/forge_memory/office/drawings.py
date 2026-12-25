"""What a CAD drawing really gives: the blocks placed in it and how often, its layers, the titles of its sheets and their scale.

A .dxf file is read directly with ezdxf (MIT). A .dwg file is first turned into .dxf by LibreDWG's dwg2dxf (GPL), which is run as a separate program:
none of its code is here. Its path is in FORGE_DWG2DXF. The work happens in memory (/dev/shm on Linux); the original is only read.

A count is given only when the drawing really gives it: a number of doors needs blocks that say "door" by name, no block placed without a readable
name and no drawing linked from outside. Otherwise the answer is "can not tell": doors may well be drawn as bare lines.
"""

from __future__ import annotations

import io
import os
import re
import signal
import subprocess
import tempfile
import threading
from collections import Counter
from pathlib import Path

MOST_SECONDS = 240  # one drawing
MOST_DXF = 250 << 20  # ezdxf needs about ten times this in memory
MOST_PLACED = 400_000  # block references followed in one drawing, nested ones too
DEEPEST = 6
TITLE_TAGS = {"title": re.compile(r"TITLE|DRAWING.?NAME|DWG.?NAME|SHEET.?NAME", re.I), "number": re.compile(r"(DRG|DWG|DRAWING|SHEET).{0,4}(NO|NUM)", re.I),
              "scale": re.compile(r"SCALE", re.I)}
SCALE_TEXT = re.compile(r"\bSCALE\s*[:\-=]?\s*(1\s*[:/]\s*\d{1,5}|N\.?T\.?S\.?|NOT TO SCALE|AS SHOWN)", re.I)
UNITS = {1: "inches", 2: "feet", 4: "millimetres", 5: "centimetres", 6: "metres"}
# What people ask to count, and the words a block name must hold to be one of them. Whole words only: "ADDRESS" is no "DR".
ASKED = {"door": ("door", "doors", "dr"), "window": ("window", "windows", "win", "wn"), "toilet": ("wc", "toilet", "commode"),
         "column": ("column", "columns", "col"), "chair": ("chair", "chairs"), "table": ("table", "tables"), "car": ("car", "cars", "parking")}


class NotReadable(RuntimeError):
    """The drawing can not be opened; the reason never holds words of it."""


def dwg_to_dxf(data: bytes, seconds: int = 120) -> bytes:
    program = os.environ.get("FORGE_DWG2DXF", "dwg2dxf")
    memory = "/dev/shm" if Path("/dev/shm").is_dir() else None
    with tempfile.TemporaryDirectory(dir=memory) as folder:
        source, target = Path(folder, "in.dwg"), Path(folder, "out.dxf")
        source.write_bytes(data)
        try:
            subprocess.run([program, "-y", "-o", str(target), str(source)], capture_output=True, timeout=seconds, cwd=folder, check=False)
        except (OSError, subprocess.TimeoutExpired) as problem:
            raise NotReadable(type(problem).__name__) from None
        if not target.exists() or target.stat().st_size == 0:
            raise NotReadable("not turned into dxf")
        return target.read_bytes()


def open_dxf(data: bytes) -> object:
    import ezdxf
    from ezdxf import recover

    if len(data) > MOST_DXF:
        raise NotReadable("too large")
    memory = "/dev/shm" if Path("/dev/shm").is_dir() else None
    with tempfile.TemporaryDirectory(dir=memory) as folder:
        file = Path(folder, "in.dxf")
        file.write_bytes(data)
        try:  # much the quicker way; it gives up on a file with faults
            return ezdxf.readfile(file)
        except Exception:  # noqa: BLE001
            pass
    try:
        doc, _ = recover.read(io.BytesIO(data))
    except Exception as problem:  # noqa: BLE001
        raise NotReadable(type(problem).__name__) from None
    return doc


def _name(insert: object) -> str | None:
    """The block's real name; None when the program hid it and it can not be found."""
    name = insert.dxf.get("name", "")
    if not name.startswith("*"):
        return name or None
    try:
        from ezdxf.dynblkhelper import get_dynamic_block_definition

        found = get_dynamic_block_definition(insert)
        return found.name if found is not None and not found.name.startswith("*") else None
    except Exception:  # noqa: BLE001
        return None


def _placed(doc: object) -> tuple[Counter, int, bool]:
    """(how often each block is placed in the drawing itself, blocks without a name, was anything left uncounted?)"""
    counts, unnamed, left, seen = Counter(), 0, False, 0

    def walk(layout: object, depth: int) -> None:
        nonlocal unnamed, left, seen
        for insert in layout.query("INSERT"):
            seen += 1
            if seen > MOST_PLACED or depth > DEEPEST:
                left = True
                return
            times = max(1, insert.dxf.get("row_count", 1)) * max(1, insert.dxf.get("column_count", 1))
            name = _name(insert)
            if name is None:
                unnamed += times
            else:
                counts[name] += times
            block = doc.blocks.get(insert.dxf.get("name", ""))
            if block is not None:
                for _ in range(min(times, 50)):
                    walk(block, depth + 1)

    walk(doc.modelspace(), 0)
    return counts, unnamed, left


def _title_fields(layout: object) -> dict:
    """What the attributes of the title blocks placed here say. Titles typed as loose text are not guessed at: nothing ties a text to its box."""
    fields = {}
    for insert in layout.query("INSERT"):
        for attribute in insert.attribs:
            tag, value = attribute.dxf.tag, attribute.dxf.text.strip()
            for field, pattern in TITLE_TAGS.items():
                if value and pattern.search(tag) and field not in fields:
                    fields[field] = value[:200]
    return fields


def _sheets(doc: object) -> list[dict]:
    sheets = []
    for layout in doc.layouts:
        if layout.name == "Model" or not len(layout):
            continue
        sheet = {"layout": layout.name, **_title_fields(layout)}
        if "scale" not in sheet:
            words = " ".join(entity.dxf.get("text", "") for entity in layout.query("TEXT")) + " " + " ".join(entity.text for entity in layout.query("MTEXT"))
            if found := SCALE_TEXT.search(words):
                sheet["scale"] = found[1]
        sheets.append(sheet)
    if not any("title" in sheet or "number" in sheet for sheet in sheets):  # many offices place the title block beside the plan itself
        if fields := _title_fields(doc.modelspace()):
            sheets.insert(0, {"layout": "Model", **fields})
    return sheets[:200]


def facts(doc: object) -> dict:
    counts, unnamed, left = _placed(doc)
    outside = sorted(block.name for block in doc.blocks if block.block is not None and block.block.dxf.get("xref_path", ""))
    return {"blocks": dict(counts.most_common(400)), "unnamed": unnamed, "complete": not left and len(counts) <= 400, "linked": outside[:50],
            "layers": sorted(layer.dxf.name for layer in doc.layers if layer.dxf.name not in ("0", "Defpoints"))[:400],
            "units": UNITS.get(doc.header.get("$INSUNITS", 0), ""), "sheets": _sheets(doc)}


def count(found: dict, what: str) -> int | None:
    """None: can not tell."""
    words = ASKED.get(what.lower().rstrip("s"), (what.lower(),))
    matching = {name: n for name, n in found["blocks"].items() if set(re.split(r"[^a-z]+", name.lower())) & set(words)}
    if not matching or found["unnamed"] or found["linked"] or not found["complete"]:
        return None
    return sum(matching.values())


def said(found: dict) -> list[str]:
    """Plain lines for the search: what is in the drawing, and what can not be told."""
    lines = []
    for sheet in found["sheets"]:
        parts = [f"{field} {sheet[field]}" for field in ("number", "title", "scale") if field in sheet]
        lines.append(f"Sheet {sheet['layout']}" + (f": {', '.join(parts)}" if parts else ""))
    if found["units"]:
        lines.append(f"Drawn in {found['units']}.")
    if found["blocks"]:
        lines.append("Blocks placed, by name and number: " + "; ".join(f"{name} x {n}" for name, n in found["blocks"].items()))
    for what in ASKED:
        total = count(found, what)
        if total is not None:
            lines.append(f"{what.title()}s placed as blocks: {total}")
    if found["unnamed"]:
        lines.append(f"{found['unnamed']} placed blocks have no readable name, so counts of things can not be told from this drawing.")
    if found["linked"]:
        lines.append("Parts of this drawing are linked from other files; counts of things can not be told from this drawing alone.")
    if found["layers"]:
        lines.append("Layers: " + "; ".join(found["layers"]))
    return lines


class _Late(BaseException):
    """Not an Exception, so that nothing inside the drawing library catches it."""


def _late(*_: object) -> None:
    raise _Late


def look(ending: str, data: bytes, seconds: int = MOST_SECONDS) -> dict:
    """With a clock where the system has one: one huge drawing must not hold up all the others."""
    clock = hasattr(signal, "SIGALRM") and threading.current_thread() is threading.main_thread()
    before = signal.signal(signal.SIGALRM, _late) if clock else None
    try:
        if clock:
            signal.alarm(seconds)
        if ending == "dwg":
            data = dwg_to_dxf(data)
        return facts(open_dxf(data))
    except _Late:
        raise NotReadable("took too long") from None
    finally:
        if clock:
            signal.alarm(0)
            signal.signal(signal.SIGALRM, before)
