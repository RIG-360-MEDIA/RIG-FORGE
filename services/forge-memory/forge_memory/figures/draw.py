"""Draws ready figures by lot, for a person who checks them against the page without knowing what the program says.

    python -m forge_memory.figures.draw <database> --out <new folder> [--place "Uttar Pradesh"] [--count 100] [--seed 1]
    python -m forge_memory.figures.draw --score <folder>

The folder is for the person: look.html shows each page and asks one question, sheet.csv takes the answers. It does not hold our figures. Those stand beside the folder in
<folder>.key.json, which stays with whoever scores. The same seed over the same figures draws the same ones. FORGE_ORIGINALS names the folders a page may be taken from."""

from __future__ import annotations

import argparse
import csv
import html
import json
import os
import re
import sys
from collections import Counter
from collections.abc import Mapping, Sequence
from contextlib import closing
from decimal import Decimal
from pathlib import Path
from typing import Any

from ..answer.ready import CASES, LIMITS, NAMES, case_in_words
from .amount import _named, _own_units, in_unit_of_its_type
from .steps import FIGURE, number, plain
from .subjects import FAR, MOST, PARKING

COUNT, NEEDED = 100, Decimal("0.95")  # the first trial of the design: at least 95 of 100 right, and no dangerous one
SAME = Decimal("0.001")  # 10 ft is 3.048 m, and nobody writes 3.048
COLUMNS = ("number", "question", "figure on the page", "unit", "remark")
NONE, NOT_CLEAR = re.compile(r"\W*(?:none|no figure|nothing|not there)\W*", re.I), re.compile(r"\W*\?+\W*|\W*(?:not clear|unclear|can ?not tell)\W*", re.I)
RIGHT, MILDER, STRICTER, INVENTED, UNSURE, EMPTY = ("right", "wrong and dangerous: ours allows more than the page", "wrong: ours is stricter than the page",
                                                     "wrong and dangerous: the page has no figure for this case", "the person could not tell", "no answer yet")
DANGEROUS = (MILDER, INVENTED)

RANGES = ", ".join(f"json_build_object('low', lower(g.{name}), 'high', upper(g.{name}), 'with_low', lower_inc(g.{name}), 'with_high', upper_inc(g.{name}))" for name in CASES)
# md5 over the seed and the sign of the entry: a lot that anybody can draw again, on every version of the database (random() with setseed depends on the plan of the query)
LOT = f"""
SELECT g.fact_id, g.type_id, f.num, f.unit, f.printed, g.direction, g.per, g.per_what, g.case_words, ARRAY[{RANGES}], g.run_piece, g.proof_piece, t.name, f.status
FROM figure g JOIN fact f ON f.id = g.fact_id JOIN thing t ON t.id = g.place_id
WHERE g.checked AND g.old_because IS NULL AND f.status IN ('proposed', 'approved') AND (%(place)s = '' OR EXISTS (
  SELECT 1 FROM thing u WHERE u.id = ANY (place_up (g.place_id)) AND (lower(u.name) = lower(%(place)s) OR u.id::text = %(place)s)))
ORDER BY md5(%(seed)s || ':' || g.hash || ':' || g.sign || ':' || g.place_id), g.fact_id"""
PAGES = """
SELECT l.page, l.box, o.place, o.media FROM piece_place l JOIN piece p ON p.id = l.piece_id JOIN reading r ON r.id = p.reading_id JOIN original o ON o.hash = r.hash
WHERE l.piece_id = %s AND l.page IS NOT NULL ORDER BY l.page, l.id"""


def question_of(type_id: str, direction: str, case_words: str, ranges: Sequence[Mapping[str, Any]], per: Decimal | None, per_what: str) -> str:
    """The case in plain words, and never the figure."""
    told = dict(part.split("=", 1) for part in case_words.split(";") if "=" in part and not part.startswith("per="))
    use, kind = told.get("use", ""), told.get("kind", "")
    limits = [case_in_words(name, one, 0) for name, one in zip(CASES, ranges, strict=True) if one["low"] is not None or one["high"] is not None]
    whom = [f"for every use but {use[4:]}" if use.startswith("not ") else f"for this use: {use}" if use else "for every use", f"in a {told['zone']} zone" if "zone" in told else "",
            {"old": "old buildings", "new": "new buildings"}.get(told.get("old_new", ""), ""), *limits]
    counted = f", counted per {f'{per.normalize():f} ' if per and per != 1 else ''}{per_what}" if per_what else ""
    return f"{NAMES[type_id][0]}{f', {kind}' if kind and kind != 'basic' else ''}, {LIMITS[direction][0]} how much{counted}? " + ("Without bought or extra area. " if type_id == FAR and kind == "basic" else "") + "; ".join(filter(None, whom))


def picture(file: Path, page: int, boxes: Sequence[Sequence[Any]], out: Path) -> None:
    """The page with a thin frame around the passage. The boxes are in points from the lower left corner, as the PDF counts."""
    import pypdfium2 as pdfium
    from PIL import ImageDraw

    doc = pdfium.PdfDocument(str(file))
    try:
        sheet = doc[page - 1]
        height, scale = sheet.get_size()[1], min(150 / 72, 2400 / max(sheet.get_size()))
        image = sheet.render(scale=scale).to_pil().convert("RGB")
    finally:
        doc.close()
    for left, low, right, high in ([float(side) for side in box] for box in boxes if box and len(box) == 4):
        ImageDraw.Draw(image).rectangle((left * scale - 6, (height - high) * scale - 6, right * scale + 6, (height - low) * scale + 6), outline=(200, 40, 40), width=3)
    image.save(out, "PNG", optimize=True)


def pages_of(con: Any, pieces: Sequence[int], folders: Sequence[Path]) -> list[tuple[Path, int, list[Any]]]:
    """The pages of the rule and of the later paper that changed it. Nothing when one of them can not be shown."""
    found: dict[tuple[Path, int], list[Any]] = {}
    for piece in dict.fromkeys(pieces):
        rows = con.execute(PAGES, (piece,)).fetchall()
        for page, box, place, _ in rows:
            file = Path(place).resolve()
            if file.suffix.lower() != ".pdf" or not file.is_file() or not any(file.is_relative_to(folder) for folder in folders):
                return []
            found.setdefault((file, page), []).append(box)
        if not rows:
            return []
    return [(file, page, boxes) for (file, page), boxes in found.items()]


def draw(con: Any, out: Path, folders: Sequence[Path], *, place: str = "", count: int = COUNT, seed: str = "1") -> tuple[int, int]:
    """How many were drawn, and how many were passed over because their page can not be shown."""
    key_file = key_of(out)
    if key_file.exists() or out.exists() and any(out.iterdir()):
        raise FileExistsError(f"{out} is in use: a sheet that somebody has filled in is never written over")
    (out / "pages").mkdir(parents=True, exist_ok=True)
    rows, key, without = [], [], 0
    for fact, type_id, num, unit, printed, direction, per, per_what, case_words, ranges, run_piece, proof_piece, town, status in con.execute(LOT, {"place": place.strip(), "seed": seed}).fetchall():
        if len(rows) == count:
            break
        pages = pages_of(con, (run_piece, proof_piece), folders)
        if not pages:
            without += 1
            continue
        n, names = len(rows) + 1, []
        for k, (file, page, boxes) in enumerate(pages, 1):
            names.append(f"pages/{n:03}-{k}.png")
            picture(file, page, boxes, out / names[-1])
        question = f"{town}. {question_of(type_id, direction, case_words, ranges, per, per_what)}"
        rows.append((n, question, names, run_piece != proof_piece))
        key.append({"number": n, "fact": fact, "type": type_id, "num": str(num), "unit": unit, "printed": printed, "direction": direction, "question": question, "piece": run_piece, "proof_piece": proof_piece, "status": status})
    write_sheet(out, rows)
    key_file.write_text(json.dumps({"seed": seed, "place": place, "asked_for": count, "without_a_page": without, "figures": key}, ensure_ascii=False, indent=1), encoding="utf-8")
    return len(rows), without


def key_of(folder: Path) -> Path:
    """Beside the folder, not in it: whoever gets the folder does not get our figures."""
    return folder.resolve().with_name(folder.resolve().name + ".key.json")


def write_sheet(out: Path, rows: Sequence[tuple[int, str, Sequence[str], bool]]) -> None:
    with (out / "sheet.csv").open("w", encoding="utf-8-sig", newline="") as file:
        sheet = csv.writer(file)
        sheet.writerow(COLUMNS)
        sheet.writerows((n, question, "", "", "") for n, question, _, _ in rows)
    parts = [f"<section><h2>{n}</h2><p>{html.escape(question)}</p>" + ("<p>The last page is a later paper that changed the rule: the figure of today is wanted.</p>" if changed else "")
             + "".join(f'<img src="{name}" alt="page for number {n}">' for name in names) + "</section>" for n, question, names, changed in rows]
    (out / "look.html").write_text(
        '<!doctype html><html lang="en"><meta charset="utf-8"><title>Figures against the page</title><style>body{font:16px/1.5 sans-serif;max-width:1100px;margin:2em auto;padding:0 1em}img{width:100%;border:1px solid #ccc}'
        "section{margin:3em 0}</style><h1>What does the page say?</h1><p>Write the figure that you read into sheet.csv, with its unit as printed. Write <b>none</b> when the page gives no figure for this case, "
        "and <b>?</b> when it can not be told. The red frame shows the passage; look around it for notes and headings too.</p>" + "".join(parts) + "</html>", encoding="utf-8")


def verdict(one: Mapping[str, Any], figure: str, unit: str) -> str:
    """Our figure against that of the person. A gap that is too small and a height that is too great are the dangerous ones."""
    text = plain(f"{figure} {unit}").strip()
    if not text:
        return EMPTY
    if NONE.fullmatch(text):
        return INVENTED
    found = [value for match in FIGURE.finditer(plain(figure)) if (value := number(match[0])) is not None]
    if NOT_CLEAR.fullmatch(text) or len(found) != 1:
        return UNSURE
    type_id, ours = one["type"], in_unit_of_its_type(Decimal(one["num"]), one["unit"], one["type"])
    named = "" if type_id == PARKING else _named([FIGURE.sub(" ", text)], _own_units(type_id))
    # "2.25" for 225 per cent and "150" for 1.5 are the same floor area; without a unit the person means the one that is printed
    values = [in_unit_of_its_type(found[0], unit_, type_id) for unit_ in ([named] if named else ["ratio", "percent"] if type_id == FAR else [one["unit"]])]
    if any(abs(value - ours) <= SAME * ours for value in values):
        return RIGHT
    theirs = min(values, key=lambda value: abs(value - ours))
    return MILDER if (ours > theirs) == (one["direction"] == MOST) else STRICTER


def score(folder: Path) -> tuple[list[str], bool]:
    """The report, and whether the trial is passed."""
    key = json.loads(key_of(folder).read_text(encoding="utf-8"))
    with (folder / "sheet.csv").open(encoding="utf-8-sig", newline="") as file:
        said = {row["number"].strip(): row for row in csv.DictReader(file) if (row.get("number") or "").strip()}
    lines, count = [], Counter()
    for one in key["figures"]:
        row = said.get(str(one["number"]), {})
        got = verdict(one, row.get("figure on the page") or "", row.get("unit") or "")
        count[got] += 1
        if got != RIGHT:
            lines.append(f"{one['number']:4}  {got}: ours {one['printed']} ({one['unit']}), the page {' '.join(filter(None, (row.get('figure on the page'), row.get('unit')))) or '-'}; {one['question']}")
    total, dangerous = len(key["figures"]), sum(count[name] for name in DANGEROUS)
    passed = total >= COUNT and not count[EMPTY] and count[RIGHT] >= NEEDED * total and not dangerous
    short = f" Only {total} figures: the trial needs {COUNT}." if total < COUNT else ""
    return [*lines, "", *(f"{n:5}  {name}" for name, n in count.most_common()), "", f"{'PASSED' if passed else 'NOT PASSED'}: {count[RIGHT]} of {total} right, {dangerous} dangerous.{short}"], passed


def main(argv: Sequence[str] | None = None) -> int:
    from ..config import Settings
    from ..db import login

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database", nargs="?")
    parser.add_argument("--out", type=Path)
    parser.add_argument("--place", default="", help="a town or a state by its name, or its number")
    parser.add_argument("--count", type=int, default=COUNT)
    parser.add_argument("--seed", default="1")
    parser.add_argument("--score", type=Path, metavar="FOLDER")
    args = parser.parse_args(argv)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if args.score:
        lines, passed = score(args.score)
        print("\n".join(lines))
        return 0 if passed else 1
    folders = [Path(one).resolve() for one in os.environ.get("FORGE_ORIGINALS", "").split(os.pathsep) if one]
    if not args.database or not args.out or not folders:
        parser.error("give a database and --out, and name the folders of the papers in FORGE_ORIGINALS")
    with closing(login(Settings.from_env(), args.database, "worker", autocommit=True)) as con:
        drawn, without = draw(con, args.out, folders, place=args.place, count=args.count, seed=args.seed)
    print(f"{drawn} figures drawn into {args.out}, the key is {key_of(args.out)}. {without} were passed over: their page can not be shown.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
