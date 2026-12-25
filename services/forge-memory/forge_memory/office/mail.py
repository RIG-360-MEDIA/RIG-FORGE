"""Mails, and papers of the old office programs (.doc .xls .ppt .rtf). Read with olefile (BSD), xlrd (BSD), striprtf (BSD) and Python's own email.

No code of other projects under a licence that would bind this one. It runs in the process that may break (child.py)."""

from __future__ import annotations

import io
import re
import struct
from email import message_from_bytes, policy

from .limits import Limits

OLE = bytes.fromhex("D0CF11E0A1B11AE1")
MOST = 400_000


def old_texts(ending: str, data: bytes, limits: Limits, depth: int = 0) -> list[str]:
    """One text for each page, sheet or attachment. Raises for a file that can not be read."""
    if data[:4] == b"PK\x03\x04":  # an old ending on a new file
        from .archives import member_texts

        new = {"doc": "docx", "dot": "docx", "xls": "xlsx", "ppt": "pptx", "pps": "pptx"}.get(ending, ending)
        return member_texts(f"file.{new}", data, limits, depth)
    if data[:5] == b"{\\rtf":
        return [rtf(data)]
    if ending == "eml":
        return eml(data, limits, depth)
    if not data.startswith(OLE):
        if ending in ("doc", "dot", "xls", "msg"):  # a web page or plain text that carries such an ending (program files end in .msg too)
            return [_plain_of_page(data)]
        raise ValueError("not what its name says")
    import olefile

    with olefile.OleFileIO(io.BytesIO(data)) as file:
        if file.exists("WordDocument"):
            return [word(file)]
        if file.exists("PowerPoint Document"):
            return [slides(file.openstream("PowerPoint Document").read())]
        if file.exists("__properties_version1.0"):
            return msg(file, limits, depth)
        if file.exists("EncryptedPackage"):
            from .archives import Locked

            raise Locked
    return sheets(data, limits)


def _plain_of_page(data: bytes) -> str:
    from .read_other import decode

    text = decode(data[: 4 * MOST])
    if text.count("\x00") > len(text) / 100:
        raise ValueError("not text")
    text = re.sub(r"(?s)<(script|style)\b.*?</\1>|<[^>]{0,2000}>", " ", text)
    return re.sub(r"[ \t]+", " ", text)[:MOST]


def rtf(data: bytes) -> str:
    from striprtf.striprtf import rtf_to_text

    return rtf_to_text(data[: 16 * MOST].decode("latin-1"), errors="ignore")[:MOST]


def word(file: object) -> str:
    """The text of a .doc file, from its table of text pieces (Microsoft's published format MS-DOC)."""
    main = file.openstream("WordDocument").read()
    flags = struct.unpack_from("<H", main, 0x0A)[0]
    if flags & 0x0100:
        from .archives import Locked

        raise Locked
    table = file.openstream("1Table" if flags & 0x0200 else "0Table").read()
    start, size = struct.unpack_from("<II", main, 0x01A2)
    clx = table[start:start + size]
    at = 0
    while at < len(clx) and clx[at] == 1:  # formatting that stands before the pieces
        at += 3 + struct.unpack_from("<H", clx, at + 1)[0]
    if at >= len(clx) or clx[at] != 2:
        raise ValueError("no table of text pieces")
    length = struct.unpack_from("<I", clx, at + 1)[0]
    plc = clx[at + 5:at + 5 + length]
    count = (len(plc) - 4) // 12
    ends = struct.unpack_from(f"<{count + 1}I", plc, 0)
    out, letters = [], 0
    for n in range(count):
        where = struct.unpack_from("<I", plc, 4 * (count + 1) + 8 * n + 2)[0]
        size = ends[n + 1] - ends[n]
        if where & 0x40000000:
            first = (where & 0x3FFFFFFF) // 2
            out.append(main[first:first + size].decode("cp1252", "replace"))
        else:
            out.append(main[where:where + 2 * size].decode("utf-16-le", "replace"))
        letters += size
        if letters > MOST:
            break
    text = "".join(out)[:MOST]
    text = re.sub("\x13[^\x13\x14\x15]*\x14", "", text)  # the commands behind fields, not what they show
    text = text.replace("\r", "\n").replace("\x0b", "\n").replace("\x0c", "\n").replace("\x07", " | ")
    return re.sub(r"[\x00-\x08\x0e-\x1f]", "", text)


def slides(stream: bytes) -> str:
    """The words of a .ppt file: the records that hold text (MS-PPT)."""
    out, at = [], 0
    while at + 8 <= len(stream) and len(out) < 20_000:
        head, kind, size = struct.unpack_from("<HHI", stream, at)
        at += 8
        if head & 0x000F == 0x000F:  # a record that holds records
            continue
        if kind == 0x0FA0:
            out.append(stream[at:at + size].decode("utf-16-le", "replace"))
        elif kind == 0x0FA8:
            out.append(stream[at:at + size].decode("cp1252", "replace"))
        at += size
    return "\n".join(text.replace("\r", "\n") for text in out if text.strip() and not text.startswith("Click to edit"))[:MOST]


def sheets(data: bytes, limits: Limits) -> list[str]:
    import xlrd

    book = xlrd.open_workbook(file_contents=data, on_demand=True, logfile=io.StringIO())
    texts = []
    for name in book.sheet_names()[:200]:
        sheet = book.sheet_by_name(name)
        lines, letters = [f"Sheet: {name}"], 0
        for row in range(min(sheet.nrows, limits.rows)):
            cells = [_cell(value) for value in sheet.row_values(row)]
            if any(cells):
                lines.append(" | ".join(cell for cell in cells if cell))
                letters += len(lines[-1])
            if letters > limits.page_chars:
                break
        if len(lines) > 1:
            texts.append("\n".join(lines))
        book.unload_sheet(name)
    return texts


def _cell(value: object) -> str:
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return " ".join(str(value).split())[:400]


def msg(file: object, limits: Limits, depth: int, at: str = "") -> list[str]:
    """A mail as Outlook keeps it (MS-OXMSG): who, to whom, subject, words, and what was attached."""

    def value(tag: str, where: str = at) -> str:
        for kind, code in (("001F", "utf-16-le"), ("001E", "cp1252")):
            path = f"{where}__substg1.0_{tag}{kind}"
            if file.exists(path):
                return file.openstream(path).read()[: 2 * MOST].decode(code, "replace").strip("\x00")
        return ""

    head = [f"Mail from: {value('0C1A')} {value('0C1F')}".strip(), f"To: {value('0E04')}", f"Copy to: {value('0E03')}", f"Subject: {value('0037')}"]
    body = value("1000")
    if not body and file.exists(f"{at}__substg1.0_10130102"):
        body = _plain_of_page(file.openstream(f"{at}__substg1.0_10130102").read())
    texts = ["\n".join([*[line for line in head if not line.endswith(":")], body])]
    attached = sorted({entry[0] for entry in file.listdir() if entry[0].startswith("__attach_version1.0_")}) if not at else []
    for folder in attached[:100]:
        name = value("3707", f"{folder}/") or value("3704", f"{folder}/") or "attachment"
        content = file.openstream(f"{folder}/__substg1.0_37010102").read() if file.exists(f"{folder}/__substg1.0_37010102") else b""
        texts += _attachment(name, content, limits, depth)
    return texts


def eml(data: bytes, limits: Limits, depth: int) -> list[str]:
    mail = message_from_bytes(data, policy=policy.default)
    head = [f"Mail from: {mail.get('from', '')}", f"To: {mail.get('to', '')}", f"Date: {mail.get('date', '')}", f"Subject: {mail.get('subject', '')}"]
    body = mail.get_body(preferencelist=("plain", "html"))
    text = body.get_content() if body is not None else ""
    if body is not None and body.get_content_subtype() == "html":
        text = _plain_of_page(text.encode())
    texts = ["\n".join([*head, text[:MOST]])]
    for part in list(mail.iter_attachments())[:100]:
        content = part.get_payload(decode=True)
        texts += _attachment(part.get_filename() or "attachment", content or b"", limits, depth)
    return texts


def _attachment(name: str, content: bytes, limits: Limits, depth: int) -> list[str]:
    from .archives import DEEPEST, ONE_MOST, clean_name, member_texts

    name = clean_name(name) or "attachment"
    inside = []
    if content and depth < DEEPEST and len(content) <= ONE_MOST:
        try:
            inside = member_texts(name, content, limits, depth + 1)
        except Exception:  # noqa: BLE001  the mail itself is still worth keeping
            inside = []
    return [f"Attached: {name}"] if not inside else [f"Attached: {name}\n{inside[0]}", *inside[1:]]
