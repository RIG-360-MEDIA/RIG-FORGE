"""Ask our own model for the empty fields of the cards. It reads what the database holds and writes guesses, with their quotes.

FORGE_CARD_MODEL_URL=http://.../v1 python -m forge_memory.office.cards_ai_run <firm database> [--workers 4] [--limit N] [--no-pictures] [--count] [--folders-only] [--app-projects-only]
Files with words come first: the newest version only, one of each set of copies (the copies inherit the answers). A folder is asked
once for project facts, then each file for the rest. Every answer is kept as it comes, so it can be stopped and started again.
The machine is a setting: FORGE_CARD_MODEL_URL, and FORGE_CARD_MODEL for the model's name there (--no-pictures for one that reads
only words). If the model stops answering, the run ends at once. --count only says how many questions are left. --folders-only asks the folders and no file: their files inherit the answers, marked
"from the folder". --app-projects-only then asks only the files of the app's listed projects whose folder gave nothing.
Counts, never names.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.request
from collections import Counter
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor

from psycopg.types.json import Jsonb

from ..config import Settings, kind_of
from ..db import login
from .card_rules import Field
from .cards import Held, folder_of, read_all
from .cards_ai import FOLDER_ASKS, Model, ask_file, ask_folder

WITH_PICTURE = frozenset({"drawing", "model"})


class ModelGone(RuntimeError):
    """The model does not answer. Nothing more is asked: the machine may be in trouble."""


def model_at(url: str, name: str, wait: int = 60) -> Model:
    gone = threading.Event()

    def ask(messages: list[dict]) -> str:
        body = {"model": name, "messages": messages, "temperature": 0, "max_tokens": 700, "response_format": {"type": "json_object"},
                "chat_template_kwargs": {"enable_thinking": False}}
        if gone.is_set():
            raise ModelGone("the model stopped answering")
        request = urllib.request.Request(f"{url.rstrip('/')}/chat/completions", json.dumps(body).encode(), {"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=wait) as answer:  # our own server, the address comes from the server's settings
                return json.load(answer)["choices"][0]["message"]["content"] or ""
        except urllib.error.HTTPError:
            raise  # this one question was refused (too long, a bad picture); the others go on
        except OSError as trouble:
            gone.set()
            raise ModelGone("the model stopped answering") from trouble

    return ask


def _quietly(job: Callable, counts: Counter):
    """One question that fails must not stop the others; it is asked again at the next run."""
    def run(one):
        try:
            return one, job(one)
        except (OSError, KeyError, ValueError):
            counts["questions that failed"] += 1
            return one, None

    return run


def folders_to_ask(held: Sequence[Held], done: frozenset[str] = frozenset()) -> list[tuple[str, list[Held]]]:
    folders: dict[str, list[Held]] = {}
    for one in held:
        folders.setdefault(folder_of(one.server, one.facts.folders), []).append(one)
    return [(key, files) for key, files in folders.items() if key not in done and "/" in key and any(f.facts.pages and f.real for f in files)]


def ask_folders(model: Model, held: Sequence[Held], workers: int, counts: Counter, done: frozenset[str] = frozenset()):
    """(folder, what the model could show, with its quotes) as they come."""
    job = _quietly(lambda one: ask_folder(model, one[0].split("/")[1:], [f.facts for f in one[1]]), counts)
    with ThreadPoolExecutor(workers) as pool:
        for (key, _), asked in pool.map(job, folders_to_ask(held, done)):
            if asked is not None:
                counts["folders asked"] += 1
                yield key, asked


def ask_files(model: Model, held: Sequence[Held], folders: dict[str, list[Field]], workers: int, counts: Counter,
              picture: Callable[[Held], bytes | None] = lambda one: None):
    """(file, what the model could show) as they come."""
    def job(one: Held):
        small = picture(one) if one.facts.kind in WITH_PICTURE else None
        return ask_file(model, one.facts, one.card, folders.get(folder_of(one.server, one.facts.folders), ()), small)

    with ThreadPoolExecutor(workers) as pool:
        for one, asked in pool.map(_quietly(job, counts), held):
            if asked is not None:
                counts["files asked"] += 1
                counts.update(("filled", f.field) for f in asked.fields)
                yield one, asked


def most_used_first(held: Sequence[Held], older: frozenset[int], items: Sequence[int], done: frozenset[str]) -> list[Held]:
    """Files whose words we have: newest versions, one of each set of copies; files changed last come first."""
    seen, out = set(done), []
    for item, one in sorted(zip(items, held, strict=True), key=lambda pair: (str(pair[1].facts.dated or ""), pair[0]), reverse=True):
        if one.real and one.facts.pages and item not in older and one.hash not in seen:
            seen.add(one.hash)
            out.append(one)
    return out


def _rows(fields: Sequence[Field], quotes: dict[str, str]) -> Jsonb:
    return Jsonb([{"name": f.field, "value": f.value, "sure": f.sure, "quote": quotes.get(f.field, "")} for f in fields])


def run(settings: Settings, database: str, url: str, name: str, workers: int, limit: int = 0, tell=print, pictures: bool = True,
        count: bool = False, folders_only: bool = False, app_only: bool = False) -> Counter:
    counts: Counter = Counter()
    model, start = model_at(url, name), time.monotonic()
    with login(settings, database, "worker", autocommit=True) as con:
        every = read_all(con)
        items, held = list(every), list(every.values())
        older = frozenset(r[0] for r in con.execute("SELECT item_id FROM ai_older()"))
        done = frozenset(r[0] for r in con.execute("SELECT key FROM ai_asked()"))
        todo = most_used_first(held, older, items, done)
        if app_only:
            listed = frozenset(r[0] for r in con.execute("SELECT item_id FROM ai_app_items()"))
            answered = frozenset(r[0] for r in con.execute("SELECT folder FROM ai_folders()"))
            of_item = dict(zip((id(one) for one in held), items, strict=True))
            todo = [one for one in todo if of_item[id(one)] in listed and folder_of(one.server, one.facts.folders) not in answered]
        todo = todo[:limit] if limit else todo
        todo = [] if folders_only and not count else todo
        tell(f"{len(todo)} files to ask")
        keys = {folder_of(one.server, one.facts.folders) for one in (held if folders_only else todo)}
        folders = {key: [] for key in keys}
        for key, field, value, sure in con.execute("SELECT folder, name, value, sure FROM ai_folders()"):
            folders.setdefault(key, []).append(Field(field, value, "from the folder", sure))
        around = [one for one in held if folder_of(one.server, one.facts.folders) in keys]
        if count:
            asked = folders_to_ask(around, done)
            counts["file questions"], counts["folder questions"] = 0 if folders_only else len(todo), len(asked[:limit] if limit and folders_only else asked)
            return counts
        if folders_only and limit:
            first = {key for key, _ in folders_to_ask(around, done)[:limit]}
            around = [one for one in around if folder_of(one.server, one.facts.folders) in first]
        for key, asked in ask_folders(model, around, workers, counts, done):
            con.execute("SELECT ai_folder_write(%s, %s)", (key, _rows(asked.fields, asked.quotes)))
            folders[key] = asked.fields

        def picture(one: Held) -> bytes | None:
            with login(settings, database, "worker", autocommit=True) as own:  # one connection for each thread
                row = own.execute("SELECT ai_picture(%s)", (one.hash,)).fetchone()
            return bytes(row[0]) if row and row[0] else None

        for n, (one, asked) in enumerate(ask_files(model, todo, folders, workers, counts, picture if pictures else lambda one: None), 1):
            con.execute("SELECT ai_write(%s, %s)", (one.hash, _rows(asked.fields, asked.quotes)))
            if n % 200 == 0:
                tell(f"{n} of {len(todo)}, {n / (time.monotonic() - start) * 3600:.0f} files an hour")
    counts["seconds"] = int(time.monotonic() - start)
    return counts


def main(words: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="cards_ai_run", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--model", default=os.environ.get("FORGE_CARD_MODEL", "qwen3-vl-q4"))
    parser.add_argument("--no-pictures", action="store_true")
    parser.add_argument("--count", action="store_true")
    parser.add_argument("--folders-only", action="store_true")
    parser.add_argument("--app-projects-only", action="store_true")
    args = parser.parse_args(words)
    url = os.environ.get("FORGE_CARD_MODEL_URL", "")
    if kind_of(args.database) != "firm" or not url:
        print("NOTHING DONE: a firm's own database and FORGE_CARD_MODEL_URL (our own server) are needed")
        return 2
    try:
        counts = run(Settings.from_env(), args.database, url, args.model, args.workers, args.limit, lambda line: print(line, flush=True),
                     not args.no_pictures, args.count, args.folders_only, args.app_projects_only)
    except ModelGone as trouble:
        print(f"STOPPED: {trouble}. What was answered is kept; start again to go on.")
        return 3
    for key, value in sorted(counts.items(), key=str):
        print(key, value)
    return 0


if __name__ == "__main__":
    sys.exit(main())
