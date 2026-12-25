"""What lies inside a zip, rar or 7z file, a map file, a mail or a paper of the old office programs.

The result is a reading of the outer file itself, so its rights hold for everything inside. First every member on one line,
"Inside the archive: <path> | <bytes> | <day>", then the words of the members, each page beginning "Inside the archive, <path>:".
Everything stays in memory: nothing is ever unpacked to a disk, so no name inside can reach a place outside.
It runs in the process that may break (child.py), on bytes that come from anywhere."""

from __future__ import annotations

import io
import re
import zipfile
from collections.abc import Iterator
from dataclasses import dataclass

from .limits import MB, Limits
from .readers import Page, Read, read_file

LISTED, OPENED_MOST, DEEPEST = 3000, 300, 2  # members named; members read; archives inside archives
ONE_MOST = 80 * MB  # one member that is opened
BLOWN, BLOWN_FROM = 200, 50 * MB  # an archive that grows this many times over, beyond this size, is a bomb
ARCHIVES = ("zip", "rar", "7z", "kmz")
TYPED = {"pdf": "pdf", "docx": "word", "docm": "word", "xlsx": "excel", "xlsm": "excel", "pptx": "slides", "txt": "text", "md": "text", "csv": "text"}
DRAWN = ("dwg", "dxf", "ifc", "rvt", "skp")
OLDER = ("doc", "dot", "xls", "ppt", "pps", "rtf", "msg", "eml")


@dataclass(frozen=True)
class Member:
    path: str
    size: int
    day: str  # 2024-03-01, or "-"
    data: bytes | None  # None: not taken out
    why: str = ""


class TooMuch(Exception):
    """The archive grows beyond what a real one does."""


def read_container(ending: str, data: bytes, limits: Limits) -> Read:
    """Never raises for a bad file: the reason is part of the answer, without words of the file."""
    try:
        if ending in ARCHIVES:
            return _archive(ending, data, limits)
        texts = member_texts(f"file.{ending}", data, limits, 0)
    except TooMuch as problem:
        return Read("too_big", problems=(str(problem),))
    except MemoryError:
        raise
    except Locked:
        return Read("locked", problems=("the file has a password",))
    except Exception as problem:  # noqa: BLE001
        if ending in OLDER:
            return Read("name_only", problems=(f"an old paper that could not be opened ({type(problem).__name__})",))
        return Read("damaged", problems=(f"the file could not be read ({type(problem).__name__})",))
    if not any(texts):
        return Read("name_only", problems=("no words were found in it",))
    return Read("ok", tuple(Page(n, "typed", text) for n, text in enumerate(texts, 1)))


class Locked(Exception):
    pass


def _archive(ending: str, data: bytes, limits: Limits) -> Read:
    listing, pages, notes, opened = [], [], set(), 0
    for member in members(ending, data, limits):
        if len(listing) >= LISTED:
            notes.add("only the first members of a very large archive are named")
            break
        listing.append(f"Inside the archive: {member.path} | {member.size} | {member.day}")
        if member.why:
            notes.add(member.why)
        if member.data is None or opened >= OPENED_MOST:
            continue
        try:
            texts = member_texts(member.path, member.data, limits, 1)
        except TooMuch:
            raise
        except MemoryError:
            raise
        except Exception:  # noqa: BLE001  one bad member does not cost the others
            notes.add("some members could not be read")
            continue
        opened += bool(texts)
        pages += [(member.path, f"Inside the archive, {member.path}:\n{text}") for text in texts if text]
    if not listing:
        return Read("name_only", problems=("the archive is empty",))
    first = [(None, "\n".join(listing[at:at + 60])) for at in range(0, len(listing), 60)]
    made, letters = [], 0
    for sheet, text in [*first, *pages]:
        text = text[: limits.page_chars]
        letters += len(text)
        if letters > limits.file_chars or len(made) >= limits.pages:
            notes.add("only the first part of what is inside was kept")
            break
        made.append(Page(len(made) + 1, "typed", text, sheet and sheet[-190:]))
    return Read("partly" if notes else "ok", tuple(made), (), tuple(sorted(notes))[:8])


def clean_name(name: str) -> str:
    """A path inside an archive as plain text: no steps upwards, no start at the root, no marks that could pose as another line."""
    parts = [part for part in re.split(r"[\\/]+", name.replace("|", "/")) if part not in ("", ".", "..") and not part.endswith(":")]
    return re.sub(r"[\x00-\x1f\x7f\ud800-\udfff]", " ", "/".join(parts))[-400:]


def members(ending: str, data: bytes, limits: Limits) -> Iterator[Member]:
    if data[:4] == b"PK\x03\x04" or data[:4] == b"PK\x05\x06" or ending in ("zip", "kmz") and zipfile.is_zipfile(io.BytesIO(data)):
        return _zip(data, limits)
    return _other(data, limits)


def _guard(total: int, packed: int, limits: Limits) -> None:
    if total > limits.unpacked or (total > BLOWN_FROM and total > BLOWN * max(1, packed)):
        raise TooMuch("the archive grows too large when opened")


def _zip(data: bytes, limits: Limits) -> Iterator[Member]:
    with zipfile.ZipFile(io.BytesIO(data)) as packed:
        entries = [entry for entry in packed.infolist() if not entry.is_dir()]
        if len(entries) > limits.parts:
            raise TooMuch("the archive holds too many files")
        total = 0
        for entry in entries:
            path = clean_name(entry.filename)
            year, month, day = entry.date_time[:3]
            found = Member(path, entry.file_size, f"{year:04}-{month:02}-{day:02}" if year > 1980 else "-", None)
            if not path or not _wanted(path) or entry.file_size > ONE_MOST:
                yield found
                continue
            if entry.flag_bits & 1:
                yield Member(found.path, found.size, found.day, None, "some members have a password")
                continue
            try:
                with packed.open(entry) as inside:
                    body = inside.read(ONE_MOST + 1)  # the size written in the archive is not believed
            except (zipfile.BadZipFile, NotImplementedError, OSError, EOFError, ValueError):
                yield Member(found.path, found.size, found.day, None, "some members could not be read")
                continue
            total += len(body)
            _guard(total, len(data), limits)
            yield Member(found.path, found.size, found.day, body)


def _other(data: bytes, limits: Limits) -> Iterator[Member]:
    """rar, 7z and the rest, through libarchive (BSD licence) when this computer has it."""
    import libarchive

    total = count = 0
    with libarchive.memory_reader(data) as packed:
        for entry in packed:
            if not entry.isfile:
                continue
            count += 1
            if count > limits.parts:
                raise TooMuch("the archive holds too many files")
            path = clean_name(entry.pathname)
            when = entry.mtime
            day = _day(when) if when else "-"
            size = entry.size or 0
            if not path or not _wanted(path) or size > ONE_MOST:
                yield Member(path, size, day, None)
                continue
            body = bytearray()
            try:
                for block in entry.get_blocks():
                    body += block
                    _guard(total + len(body), len(data), limits)
                    if len(body) > ONE_MOST:
                        break
            except libarchive.exception.ArchiveError as problem:
                why = "some members have a password" if "crypt" in str(problem).lower() or "passphrase" in str(problem).lower() else "some members could not be read"
                yield Member(path, size, day, None, why)
                continue
            total += len(body)
            yield Member(path, max(size, len(body)), day, bytes(body) if len(body) <= ONE_MOST else None)


def _day(seconds: float) -> str:
    from datetime import datetime, timezone

    try:
        return f"{datetime.fromtimestamp(seconds, timezone.utc):%Y-%m-%d}"
    except (ValueError, OverflowError, OSError):
        return "-"


def _ending(path: str) -> str:
    return path.rsplit(".", 1)[-1].lower() if "." in path else ""


def _wanted(path: str) -> bool:
    ending = _ending(path)
    return ending in TYPED or ending in DRAWN or ending in OLDER or ending in ARCHIVES or ending == "kml"


def member_texts(path: str, data: bytes, limits: Limits, depth: int) -> list[str]:
    """The words of one file that is inside another (or of a mail or old paper itself), one text for each page."""
    from .identity import by_name, look

    ending = _ending(path)
    if depth and by_name("/" + path):
        return []  # an identity paper inside stays out as it would outside
    if ending in TYPED:
        texts = [page.text for page in read_file(TYPED[ending], data, limits).pages]
    elif ending in DRAWN:
        from .inside import look_inside

        texts = ["\n".join(look_inside(ending, data).get("words", []))]
    elif ending in OLDER:
        from .mail import old_texts

        texts = old_texts(ending, data, limits, depth)
    elif ending == "kml":
        texts = [map_words(data)]
    elif ending in ARCHIVES and depth < DEEPEST:
        texts = []
        for member in members(ending, data, limits):
            if member.data is not None:
                texts += [f"{member.path}: {text}" for text in member_texts(member.path, member.data, limits, depth + 1) if text]
            elif member.path:
                texts.append(member.path)
    else:
        return []
    whole, private = look(texts)
    return [] if whole else [text for n, text in enumerate(texts) if n not in private and text.strip()]


def map_words(data: bytes) -> str:
    """Names and notes of the places on a map. Taken out as text, not as XML, so no file can make it grow."""
    text = data[: 8 * MB].decode("utf8", "replace")
    found = []
    for name, value in re.findall(r"<(name|description|address)>(.*?)</\1>", text, re.S):
        value = re.sub(r"<!\[CDATA\[|\]\]>|<[^>]{0,500}>|&nbsp;", " ", value)
        value = " ".join(value.replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&").split())
        if value and value not in found[-50:]:
            found.append(value[:2000])
    return "\n".join(found)[:200_000]
