"""A made-up office drive: files with known text, a connector that gives them out, and the list and rules beside them. All names are made up."""

from __future__ import annotations

import io
import json
import threading
import time
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import docx
import openpyxl
from docx.enum.text import WD_BREAK
from pptx import Presentation

DAY = 1_750_000_000


def pdf(*pages: str | None, font: str = "Helvetica", fill: int = 0) -> bytes:
    """Pages with typed lines; None is a page that is only a picture."""
    things: list[bytes] = [b"<< /Type /Catalog /Pages 2 0 R >>", b"", f"<< /Type /Font /Subtype /Type1 /BaseFont /{font} /Encoding /WinAnsiEncoding >>".encode(),
                           b"<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 4 >>\nstream\n\x00\xff\xff\x00\nendstream"]
    kids = []
    for text in pages:
        if text is None:
            drawn = b"q 595 0 0 842 0 0 cm /P1 Do Q"
        else:
            lines = [line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)") for line in text.split("\n")]
            drawn = ("BT /F1 11 Tf 50 800 Td 14 TL " + " ".join(f"({line}) Tj T*" for line in lines) + " ET").encode("cp1252")
        things += [b"<< /Length %d >>\nstream\n%s\nendstream" % (len(drawn), drawn), b""]
        kids.append(len(things))
        things[-1] = (f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents {len(things) - 1} 0 R "
                      "/Resources << /Font << /F1 3 0 R >> /XObject << /P1 4 0 R >> >> >>").encode()
    things[1] = f"<< /Type /Pages /Count {len(kids)} /Kids [{' '.join(f'{kid} 0 R' for kid in kids)}] >>".encode()
    out, places = io.BytesIO(b"%PDF-1.4\n"), []
    out.seek(0, 2)
    for n, thing in enumerate(things, 1):
        places.append(out.tell())
        out.write(b"%d 0 obj\n%s\nendobj\n" % (n, thing))
    start = out.tell()
    out.write(b"xref\n0 %d\n0000000000 65535 f \n" % (len(things) + 1) + b"".join(b"%010d 00000 n \n" % place for place in places))
    out.write(b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(things) + 1, start) + b"%" * fill)
    return out.getvalue()


def word(*parts: str | list[list[str]]) -> bytes:
    """Texts are paragraphs, lists are tables, "---" starts a new page."""
    file, out = docx.Document(), io.BytesIO()
    for part in parts:
        if part == "---":
            file.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
        elif isinstance(part, str):
            file.add_paragraph(part)
        else:
            table = file.add_table(len(part), len(part[0]))
            for r, row in enumerate(part):
                for c, cell in enumerate(row):
                    table.cell(r, c).text = cell
    file.save(out)
    return out.getvalue()


def excel(**sheets: list[list[object]]) -> bytes:
    book, out = openpyxl.Workbook(), io.BytesIO()
    book.remove(book.active)
    for name, rows in sheets.items():
        sheet = book.create_sheet(name)
        for row in rows:
            sheet.append(row)
    book.save(out)
    return out.getvalue()


def slides(*pages: tuple[str, str, str]) -> bytes:
    """(title, body, notes) of each slide."""
    show, out = Presentation(), io.BytesIO()
    for title, body, notes in pages:
        slide = show.slides.add_slide(show.slide_layouts[1])
        slide.shapes.title.text, slide.placeholders[1].text = title, body
        if notes:
            slide.notes_slide.notes_text_frame.text = notes
    show.save(out)
    return out.getvalue()


def bomb() -> bytes:
    """A small file that unpacks to 600 MB."""
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as box:
        with box.open("word/document.xml", "w", force_zip64=True) as part:
            for _ in range(600):
                part.write(b" " * 1_000_000)
    return out.getvalue()


class Drive:
    """The drive and its connector. It remembers what was asked for."""

    def __init__(self, folder: Path) -> None:
        self.folder, self.files, self.asked = folder, {}, []
        self.dates: dict[tuple[str, str], int] = {}
        drive = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                want, route = parse_qs(urlsplit(self.path).query), urlsplit(self.path).path
                if route != "/download":
                    return self.told(drive.answer(route, {name: values[0] for name, values in want.items()}))
                place = want["server"][0], want["path"][0]
                drive.asked.append(place)
                data = drive.files.get(place)
                self.send_response(200 if data is not None else 404)
                self.send_header("Content-Length", str(len(data or b"")))
                self.end_headers()
                self.wfile.write(data or b"")

            def told(self, data: dict | None) -> None:
                body = json.dumps(data).encode()
                self.send_response(200 if data is not None else 404)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_: object) -> None:
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.address = f"http://127.0.0.1:{self.server.server_port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def put(self, path: str, data: bytes, server: str = "one", modified: int = DAY) -> None:
        self.files[server, path], self.dates[server, path] = data, modified

    def answer(self, route: str, want: dict[str, str]) -> dict | None:
        """What the connector says about its drives: which there are, its index of one, and one folder."""
        if route == "/health":
            return {"servers": sorted({server for server, _ in self.files})}
        files = {path: (len(data), self.dates[server, path]) for (server, path), data in self.files.items() if server == want.get("server")}
        if route == "/search":
            return {"source": "index", "truncated": False,
                    "results": [{"path": path, "isDir": False, "size": size, "mtime": when} for path, (size, when) in files.items()]}
        above = want.get("path", "/").rstrip("/") + "/"
        inside = [path[len(above):] for path in files if path.startswith(above)]
        if route != "/list" or (not inside and above != "/"):
            return None
        return {"items": [{"name": name, "isDir": folder} for name, folder in {(one.split("/")[0], "/" in one) for one in inside}]}

    def move(self, old: str, new: str, server: str = "one") -> None:
        self.files[server, new], self.dates[server, new] = self.files.pop((server, old)), self.dates.pop((server, old))

    def write(self, *rules: tuple[str, object], default: object = ("group:staff",)) -> tuple[Path, Path]:
        """The list and the rules as files."""
        listed, ruled = self.folder / "files.jsonl", self.folder / "rules.json"
        listed.write_text("".join(json.dumps([*place, len(data), self.dates[place]]) + "\n" for place, data in self.files.items()), encoding="utf8")
        ruled.write_text(json.dumps({"default": default, "rules": [{"server": "one", "prefix": prefix, "who": who} for prefix, who in rules]}), encoding="utf8")
        return listed, ruled

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()


def later(seconds: float = 1.1) -> None:
    """Two looks at the drive in the same second can not be told apart."""
    time.sleep(seconds)


def drawn_pdf() -> bytes:
    """A blank page, and a page whose words are one drawn shape: no text in the file, and no picture either."""
    marks = "".join(f"{60 + 9 * n} {700 - 20 * row} 5 9 re\n" for row in range(20) for n in range(45)) + "f\n"
    parts = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>",
             "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 5 0 R >>", f"<< /Length {len(marks)} >>\nstream\n{marks}endstream"]
    out, places = b"%PDF-1.4\n", []
    for n, part in enumerate(parts, 1):
        places.append(len(out))
        out += f"{n} 0 obj\n{part}\nendobj\n".encode()
    table = "".join(f"{place:010d} 00000 n \n" for place in places)
    return out + f"xref\n0 {len(parts) + 1}\n0000000000 65535 f \n{table}trailer\n<< /Size {len(parts) + 1} /Root 1 0 R >>\nstartxref\n{len(out)}\n%%EOF\n".encode()
