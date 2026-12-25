"""What can be told about a drawing, a 3D model, a design file or a video without its program: the preview picture it carries, and the words inside.

Everything here runs in the process that may break (child.py), on bytes that come from anywhere.
"""

from __future__ import annotations

import ctypes
import io
import os
import re
import struct
import tempfile
import zlib
from collections.abc import Callable, Iterable, Iterator
from pathlib import Path

from .pictures_there import LEAST, OPENED, shrink

MOST_WORDS, MOST_TEXTS = 9_000, 6_000  # letters and lines kept of one file
DWG_BUFFER, DWG_OBJECTS = 8 << 20, 400 << 20
SENTINEL = bytes.fromhex("1F256D07D43628289D57CA3F9D44102B")
PNG, PNG_END, JPEG = b"\x89PNG\r\n\x1a\n", b"IEND\xaeB`\x82", b"\xff\xd8\xff"
FRAMES = (0.08, 0.35, 0.62, 0.88)

# Names that the programs write into every file say nothing about this one.
NOISE = re.compile(
    r"^(ac(ad|db|ds|cm)?[A-Z]\w*|ac\w*(scale|environ|tools|transparency)|aec\w*|asdk\w*|adsk\w*|ade_?\w*|\*.*|a\$c.*|.*\$0\$.*|by(layer|block)|standard|defpoints|continuous|model|"
    r"layout\s?\d*|none(_\w+)?|annotative|global|normal|default|(ansi|iso|dco|ar)-?\w*\d\w*|ar-\w+|untitled|layer\s?\d*|style\s?\d*|\d*-?format|text\d?\.?|"
    r"(2d|3d)\s?(wireframe|hidden)|basic|brighten|colorchange|conceptual|facepattern|flat(withedges)?|gouraud(withedges)?|linepattern|realistic|thicken|solid( line)?|edgecoloroff|"
    r"jitteroff|overhangoff|shaded( with edges)?|shades of gray|sketchy|wireframe|x-ray|gradient\w*|(imperial|metric)\d*|linear|layer(eval|notify)|revit(_\w+)?|lightingunits|"
    r"(dashed|dashdot|center|centre|hidden|phantom|zigzag|dash|dot)\d?|sortents|\w*tile|fbxasset|indexctl|solidhist|hatch\w*|dim(\.|[a-z]*\d*)?|hp[a-z]+|\w*scale|cview\w*|"
    r"hidetext|pe_url|estcode|medium|high|low|applies \d+ rendering levels|(coffee-break|lunch|overnight|draft|presentation) quality|renders for \d+ hours|designcenter .*|"
    r"(plan|model) (high|low) detail|reflected|.*_xrec_.*|[a-z]-[a-z]{4}(-[\w_]+)*|color_\d+|linear_.*|arial_\d+|technic\w*|reinfo|"
    r"[\w\s\-().$]+\.(shx|ttf|otf|dwg|ctb|stb|pc3|rfa|rvt|skp|jpg|jpeg|png|bmp|tif|pdf|dll|arx|dwt|adsklib|vismat|skm)|(arial|times|romans?c?|simplex|txt|isocp\w*|calibri|verdana|tahoma)\b.*|"
    r"\{?[0-9a-f]{8}-[0-9a-f]{4}-.*|[0-9a-f]{12,}|_\w+|\w*(xdata|dictionary|xrecord|visualstyle|plotsettings|tablestyle|mleaderstyle|dimstyle|scalelist|evaluation|assoc)\w*|"
    r"/\w+|[\"{].*|\w*\d+_inch_\w*|autodesk\b.*|microsoft\b.*|.*\bhttp\S*|[a-z]:[\\/].*|\\\\.*|"
    r"c[A-Z]\w+|sketchup model|\w*(key|shadowinfo|settings\w*)|gsu_\w*|su_\w*|dynamic_attributes|_?formatversion|geoReference\w*|layer_.*)$", re.I)
COUNTED = re.compile(r"^(group|component|dimblock|mtxpl|anno|dgn|ole|#rev|#compare)[\\w\\s\\-]*#?.*$|.*(vraybrdf|/vray).*", re.I)
FIELD = re.compile(r"%<.*?>%", re.S)
CODES = re.compile(r"\\[AaCcFfHhQqTtWwpK][^;\\{}]{0,60};|\\[LlOoKkNn]|[{}]")
VOWEL = re.compile(r"[aeiouy\u0905-\u0914\u093e-\u094c]", re.I)
COPY = re.compile(r"\s*-\s*(V?\d+|\d{4,}[\w-]*)-[^-]*$")  # what Revit adds to the name of each copy
ODD = re.compile(r"[^\w\s.,:;()/&+\-'\"#%°²³]")
WORD = re.compile(r"\b([A-Z]?[a-z]{3,}|[A-Z]{4,})\b")


def plain(text: str) -> str:
    """A text of a drawing without the marks for fonts and heights."""
    text = FIELD.sub(" ", text).replace("\\P", " ").replace("\\~", " ")
    text = re.sub(r"\\S([^;^#/]*)[\^#/]([^;]*);", r"\1/\2", text)
    text = re.sub(r"%%[uUoO]", "", CODES.sub("", text)).replace("%%d", "°").replace("%%D", "°").replace("%%c", "Ø").replace("%%C", "Ø")
    return " ".join(COPY.sub("", text).split())


def telling(texts: Iterable[str], most: int = MOST_WORDS) -> list[str]:
    """Every text once, without what programs write and without bare figures. When there are too many, those of several words come first."""
    kept: dict[str, str] = {}
    for raw in texts:
        text = plain(raw)[:600]
        if len(text) >= 3 and text.casefold() not in kept and not NOISE.match(text) and VOWEL.search(text) and sum(c.isalpha() for c in text) >= 3 and not COUNTED.match(text):
            kept[text.casefold()] = text
            if len(kept) >= MOST_TEXTS:
                break
    room, chosen = most, set()
    for text in sorted(kept.values(), key=lambda text: not (" " in text and WORD.search(text))):
        room -= len(text) + 1
        if room < 0:
            break
        chosen.add(text)
    return [text for text in kept.values() if text in chosen]


def sure(text: str) -> bool:
    """In the older formats a letter is one byte, so that chance makes short texts: only what holds a word is taken."""
    return bool(WORD.search(text)) and len(ODD.findall(text)) * 25 <= len(text) and not re.search(r"\w\(\w|\w\)\w", text)


def preview(data: bytes | None) -> dict | None:
    """The small picture inside a file. It may be tiny; one that shows nothing is left out."""
    from PIL import Image

    if not data:
        return None
    try:
        with Image.open(io.BytesIO(data), formats=OPENED) as picture:
            if max(picture.size) < 60 or max(picture.size) > 20_000:
                return None
            picture.load()
            flat = picture.convert("L")
            low, high = flat.getextrema()
            shares = flat.histogram()
            if high - low < 24 or max(shares) > 0.997 * sum(shares):
                return None
            if max(picture.size) >= LEAST:
                return shrink(data)
            larger = picture.convert("RGB").resize((picture.width * 3, picture.height * 3), Image.Resampling.LANCZOS)
            out = io.BytesIO()
            larger.save(out, "PNG")
    except Exception:  # noqa: BLE001  the words are still worth keeping
        return None
    return shrink(out.getvalue())


def _found(small: dict | None = None, words: Iterable[str] = (), facts: Iterable[str] = ()) -> dict:
    return {"small": small if small and "small" in small else None, "words": telling(words), "facts": [fact for fact in facts if fact]}


# --- AutoCAD

_LIBRARY: list[ctypes.CDLL | None] = []


def _dwg_library() -> ctypes.CDLL | None:
    """dwgtext.c, built beside this file. Without it a drawing still has its preview."""
    if not _LIBRARY:
        file = Path(os.environ.get("FORGE_DWGTEXT", Path(__file__).with_name("dwgtext.so")))
        library = ctypes.CDLL(str(file)) if file.exists() else None
        if library:
            library.dwg_texts.restype = ctypes.c_long
            library.dwg_texts.argtypes = [ctypes.c_char_p, ctypes.c_size_t, ctypes.c_char_p, ctypes.c_size_t, ctypes.c_size_t]
        _LIBRARY.append(library)
    return _LIBRARY[0]


def dwg_texts(data: bytes) -> list[str]:
    library = _dwg_library()
    if library is None:
        return []
    buffer = ctypes.create_string_buffer(DWG_BUFFER)
    count = library.dwg_texts(data, len(data), buffer, DWG_BUFFER, DWG_OBJECTS)
    texts = buffer.raw[:count].decode("utf8", "replace").split("\n") if count > 0 else []
    return texts if data[:6] > b"AC1018" else [text for text in texts if sure(plain(text))]


def dwg_preview(data: bytes) -> bytes | None:
    """The small picture that AutoCAD keeps in the file: a PNG, or a bitmap without its file header."""
    start = struct.unpack_from("<i", data, 13)[0] if len(data) > 64 else 0
    if not 0 < start < len(data) - 32 or data[start:start + 16] != SENTINEL:
        return None
    for n in range(min(data[start + 20], 8)):
        code, at, size = struct.unpack_from("<Bii", data, start + 21 + n * 9)
        if at <= 0 or size <= 40 or at + size > len(data):
            continue
        if code == 6:
            return data[at:at + size]
        if code == 2:
            return bitmap(data[at:at + size])
    return None


def bitmap(body: bytes) -> bytes:
    """A picture file made of a bare Windows bitmap."""
    head, bits, colours = struct.unpack_from("<I", body)[0], struct.unpack_from("<H", body, 14)[0], struct.unpack_from("<I", body, 32)[0]
    palette = (colours or 1 << bits) * 4 if bits <= 8 else 0
    return b"BM" + struct.pack("<IHHI", len(body) + 14, 0, 0, 14 + head + palette) + body


def dwg(data: bytes) -> dict:
    year = {b"AC1015": "2000", b"AC1018": "2004", b"AC1021": "2007", b"AC1024": "2010", b"AC1027": "2013", b"AC1032": "2018"}.get(data[:6])
    picture = dwg_preview(data)
    return _found(preview(picture), dwg_texts(data), (f"AutoCAD format {year}" if year else "",))


def dxf(data: bytes) -> dict:
    lines = data.decode("utf8", "replace").splitlines()
    pairs = [(lines[n].strip(), lines[n + 1]) for n in range(0, len(lines) - 1, 2)]
    kind, texts = "", []
    for code, value in pairs:
        if code == "0":
            kind = value.strip()
        elif code in ("1", "3") and kind in ("TEXT", "MTEXT", "ATTRIB", "ATTDEF", "DIMENSION") or code == "2" and kind in ("LAYER", "BLOCK"):
            texts.append(value)
    return _found(None, texts)


# --- Revit

# said with every Revit file, so that nobody takes its words for a reading of the model
REVIT_LIMIT = "Read without Revit: only the version, the preview picture and words. Rooms, schedules, sizes and quantities can not be told."

def rvt(data: bytes) -> dict:
    import olefile

    with olefile.OleFileIO(io.BytesIO(data)) as file:
        def stream(name: str) -> bytes:
            return file.openstream(name).read() if file.exists(name) else b""

        basic = stream("BasicFileInfo")
        picture = _one_picture(stream("RevitPreview4.0"))
        said = basic.decode("utf-16-le", "ignore")
        year = re.search(r"(?:Format|Autodesk Revit|Revit)\D{0,30}(20\d\d)", said) or re.search(r"\b(20[12]\d)\b", said)
        words = [value for name in ("ProjectInformation", "PartAtom") for value in re.findall(r">([^<>]{3,200})<", _unzipped(stream(name)))]
        for entry in file.listdir():
            if entry[0] == "Partitions" or entry[0] == "Global" and entry[-1] == "Latest":
                words += _wide_texts(_gunzipped(file.openstream(entry).read()))
    return _found(preview(picture), words, (f"Revit {year[1]}" if year else "", REVIT_LIMIT))


def _unzipped(data: bytes) -> str:
    start = data.find(b"PK\x03\x04")
    if start >= 0:
        import zipfile

        try:
            with zipfile.ZipFile(io.BytesIO(data[start:])) as packed:
                return "\n".join(packed.read(name)[:4 << 20].decode("utf8", "replace") for name in packed.namelist()[:5])
        except zipfile.BadZipFile:
            return ""
    return data.decode("utf8", "replace")


def _gunzipped(data: bytes, most: int = 200 << 20) -> Iterator[bytes]:
    """Every packed part of a Revit stream."""
    at = 0
    while most > 0 and (at := data.find(b"\x1f\x8b\x08", at)) >= 0:
        opener = zlib.decompressobj(31)
        try:
            part = opener.decompress(data[at:], min(most, 64 << 20))
        except zlib.error:
            at += 3
            continue
        most -= len(part)
        yield part
        at = len(data) - len(opener.unused_data) if opener.unused_data else at + 3


WIDE = re.compile(rb"(?:[\x20-\x7e]\x00|[\x00-\x7f]\x09){4,400}")


def _wide_texts(parts: Iterable[bytes]) -> Iterator[str]:
    """Texts that stand with their length before them, as Revit writes them. Anything else that looks like letters is chance."""
    for part in parts:
        for found in WIDE.finditer(part):
            start, size = found.start(), (found.end() - found.start()) // 2
            if start >= 4 and struct.unpack_from("<I", part, start - 4)[0] == size:
                yield found.group().decode("utf-16-le")


# --- SketchUp, Rhino, IFC, Photoshop

def _one_picture(data: bytes) -> bytes | None:
    """The first whole picture inside."""
    start = data.find(PNG)
    if start >= 0 and (end := data.find(PNG_END, start)) > 0:
        return data[start:end + len(PNG_END)]
    start = data.find(JPEG)
    return data[start:start + (8 << 20)] if start >= 0 else None


def skp(data: bytes) -> dict:
    texts = []
    for found in re.finditer(rb"\xff\xfe\xff([\x03-\xfe])", data):
        size, start = found[1][0], found.end()
        try:
            texts.append(data[start:start + size * 2].decode("utf-16-le"))
        except UnicodeDecodeError:
            continue
        if len(texts) >= 20_000:
            break
    inside = data
    if data[:4] == b"PK\x03\x04":
        inside = _zip_picture(data)
    picture = _one_picture(inside[:40 << 20])
    return _found(preview(picture), texts)


def _zip_picture(data: bytes) -> bytes:
    import zipfile

    with zipfile.ZipFile(io.BytesIO(data)) as packed:
        names = [info for info in packed.infolist() if re.search(r"thumb|preview", info.filename, re.I) and info.file_size < 20 << 20]
        return packed.read(names[0]) if names else b""


def ifc(data: bytes) -> dict:
    text, words = data.decode("latin-1"), []
    for found in re.finditer(r"=\s*IFC(PROJECT|SITE|BUILDING|BUILDINGSTOREY|SPACE|ZONE)\((.{0,1500}?)\);", text, re.S):
        words += re.findall(r"'([^']{3,200})'", found[2])[1:]
    return _found(None, words)


def picture_only(data: bytes) -> dict:
    return _found(preview(data))


def model_picture(data: bytes) -> dict:
    picture = _one_picture(data[:60 << 20])
    return _found(preview(picture))


# --- Video

def video(data: bytes) -> dict:
    """Four moments of the film in one picture, and how long it is."""
    import cv2
    import numpy as np
    from PIL import Image

    with tempfile.NamedTemporaryFile(suffix=".video", dir=os.environ.get("FORGE_TMP")) as held:
        held.write(data)
        held.flush()
        film = cv2.VideoCapture(held.name)
        try:
            count, speed = film.get(cv2.CAP_PROP_FRAME_COUNT), film.get(cv2.CAP_PROP_FPS)
            shots = []
            for share in FRAMES:
                film.set(cv2.CAP_PROP_POS_FRAMES, max(0, int(count * share)))
                good, frame = film.read()
                if good and frame is not None:
                    shots.append(Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)))
        finally:
            film.release()
    if not shots:
        return _found()
    seconds = int(count / speed) if speed and speed > 0 else 0
    side = [shot.copy() for shot in shots]
    for shot in side:
        shot.thumbnail((640, 640))
    wide, high = max(shot.width for shot in side), max(shot.height for shot in side)
    sheet = Image.new("RGB", (wide * 2, high * ((len(side) + 1) // 2)) if len(side) > 1 else (wide, high), "white")
    for n, shot in enumerate(side):
        sheet.paste(shot, (n % 2 * wide, n // 2 * high))
    out = io.BytesIO()
    Image.fromarray(np.asarray(sheet)).save(out, "PNG")
    small = shrink(out.getvalue())
    return _found({**small, "wide": shots[0].width, "high": shots[0].height}, (), (f"Length: {seconds // 60} min {seconds % 60} s" if seconds else "",))


OPENERS: dict[str, Callable[[bytes], dict]] = {
    "dwg": dwg, "dxf": dxf, "rvt": rvt, "skp": skp, "ifc": ifc, "3dm": model_picture, "blend": model_picture, "max": model_picture, "psd": picture_only,
    **dict.fromkeys(("mp4", "mov", "avi", "mkv", "wmv", "m4v", "3gp", "mts"), video),
}


def look_inside(ending: str, data: bytes) -> dict:
    """{"small": a small picture or None, "words": [...], "facts": [...]} or {"problem": why not}."""
    try:
        return OPENERS[ending](data)
    except MemoryError:
        return {"problem": "too large"}
    except Exception as problem:  # noqa: BLE001  a broken file breaks in many ways; only the kind is told
        return {"problem": f"not opened: {type(problem).__name__}"}
