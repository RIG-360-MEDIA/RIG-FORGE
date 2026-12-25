"""The listening job beside the card: sound tracks that lie in a folder are written down and stored, one after another, and it goes on where it was.

`keep` puts the tracks that arrive on standard input into the folder, named by the file's fingerprint only.
`run` books room on the card (card.sh), loads the model, writes the words and their moments down as a new reading, and removes the track.
It stops after the first files until a file called "go" lies in the folder, so that somebody can look at them."""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time
from difflib import SequenceMatcher
from pathlib import Path

from ..config import Settings
from ..db import login
from .scans import Taker, done_before
from .scans_there import read_frame
from .speech import heard_by, reading_of

IDLE = 300  # seconds without a new track before the card is given back
AGAIN_IN = 180  # seconds before room on the card is asked for again


def keep(source, folder: Path) -> tuple[int, int]:
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    kept = failed = 0
    while frame := read_frame(source):
        head, blobs = frame
        if "end" in head:
            break
        if head.get("how") == "sound":
            part = folder / f"{head['hash']}.part"
            part.write_bytes(blobs[0])
            part.rename(part.with_suffix(".ogg"))
            kept += 1
        else:  # said once, so that it is not asked for again and again
            with (folder / "not-taken.jsonl").open("a", encoding="utf8") as out:
                out.write(json.dumps({"hash": head["hash"], "what": head.get("why", "not taken")}) + "\n")
            failed += 1
    return kept, failed


def card(script: str, *words: str) -> bool:
    return subprocess.run(["bash", script, *words], capture_output=True, timeout=60).returncode == 0


WHY = {"NoAudio": "the file has no sound track", "NoSound": "no sound could be taken out of the file",
       "too large": "the film is over 1 GB and the drive gives it only whole", "changed since it was listed": "the file changed since it was listed",
       "nothing heard": "it was listened to and no speech was heard", "no speech heard": "it was listened to and no speech was heard"}


def reasons(folder: Path, facts: Path) -> dict[str, str]:
    """For each film that has no words from its sound: why. A later line of the same file wins."""
    found = {}
    for file in (folder / "not-taken.jsonl", facts):
        for line in file.read_text("utf8").splitlines() if file.exists() else []:
            one = json.loads(line)
            if one["what"] == "heard":
                found.pop(one["hash"], None)
            else:
                found[one["hash"]] = WHY.get(one["what"], "listening to it failed")
    return found


def mark(database: str, found: dict[str, str]) -> int:
    """Said on the file itself, so that nobody takes it for a film whose words are searched."""
    with login(Settings.from_env(), database, "worker", autocommit=True) as worker:
        for file_hash, why in found.items():
            kind = worker.execute("SELECT format_id FROM original WHERE hash = %s", (file_hash,)).fetchone()
            if kind:
                worker.execute("SELECT set_state(%s, %s, %s, %s)", (file_hash, kind[0], "partial", f"not heard: {why}"))
    return len(found)


def words_agree(first: str, second: str) -> tuple[int, int]:
    """(words that stand in both, in the same order; words of the longer one)."""
    a, b = (re.findall(r"\w+", re.sub(r"\[[0-9:]+\]|^Heard by AI.*$", " ", text, flags=re.M).lower()) for text in (first, second))
    return sum(block.size for block in SequenceMatcher(None, a, b, autojunk=False).get_matching_blocks()), max(len(a), len(b))


def again(args: argparse.Namespace) -> int:
    """The same tracks written down a second time with other settings, compared word by word. Only numbers are told."""
    listen = heard_by(args.model, device=args.device, compute="int8" if args.device == "cpu" else "int8_float16",
                      beam_size=8, multilingual=False)
    same = all_words = files = 0
    with login(Settings.from_env(), args.database, "worker", autocommit=True) as worker:
        for track in sorted(args.sounds.glob("*.ogg")):
            first = "\n".join(row[0] for row in worker.execute(
                "SELECT c.body FROM reading r JOIN piece c ON c.reading_id = r.id WHERE r.live AND r.reader = 'office-speech' AND c.kind <> 'name' "
                "AND r.hash = %s ORDER BY c.seq", (track.stem,)).fetchall())
            sentences, _ = listen(track.read_bytes())
            found = words_agree(first, " ".join(text for _, text in sentences))
            same, all_words, files = same + found[0], all_words + found[1], files + 1
            print(f"file {files}: {found[0]} of {found[1]} words the same", flush=True)
            track.unlink()
    print(f"{files} files, {all_words} words: {100 * same / max(1, all_words):.0f}% agree")
    return 0


def run(args: argparse.Namespace) -> int:
    folder, done = args.sounds, done_before(args.done)
    listen, waited, count = None, 0, sum(1 for _ in args.done.open()) if args.done.exists() else 0
    settings = Settings.from_env()

    def say(line: str) -> None:
        print(time.strftime("%H:%M:%S"), line, flush=True)

    def put_down() -> None:
        nonlocal listen
        if listen is not None:
            listen = None
            import gc

            gc.collect()
            card(args.card, "give", args.lane)
            say("card given back")

    try:
        while True:
            waiting = sorted((f for f in folder.glob("*.ogg") if f.stem not in done), key=lambda f: f.stat().st_size)
            if count >= args.first and not (folder / "go").exists():
                put_down()
                if waited % 600 == 0:
                    say(f"paused after {count} files until they were looked at")
                waited += 30
                time.sleep(30)
                continue
            if not waiting:
                if (folder / "all-sent").exists():
                    say("all done")
                    return 0
                waited += 30
                if waited >= IDLE:
                    put_down()
                time.sleep(30)
                continue
            waited = 0
            if listen is None:
                if not card(args.card, "take", args.lane, str(args.card_mb)):
                    say("no room on the card, asking again later")
                    time.sleep(AGAIN_IN)
                    continue
                try:
                    listen = heard_by(args.model)
                except Exception as problem:  # noqa: BLE001  the card may be fuller than the book says
                    card(args.card, "give", args.lane)
                    say(f"the model could not be loaded ({type(problem).__name__}), trying again later")
                    time.sleep(AGAIN_IN)
                    continue
                say("model loaded")
            track = waiting[0]
            started = time.monotonic()
            try:
                sentences, facts = listen(track.read_bytes())
                with login(settings, args.database, "loader", autocommit=True) as loader, login(settings, args.database, "worker", autocommit=True) as worker:
                    taker = Taker(worker, loader, args.done)
                    what = taker.heard(track.stem, reading_of(sentences))
                    taker.note(track.stem, what)
            except Exception as problem:  # noqa: BLE001  one track must not end the run; its words are never in the log
                text = str(problem).lower()
                if "out of memory" in text or "cuda" in text:  # the card: give it back and try the same track later
                    put_down()
                    say(f"the card failed ({type(problem).__name__}), trying again later")
                    time.sleep(AGAIN_IN)
                    continue
                what, facts = f"failed: {type(problem).__name__}", {}
                Taker(None, None, args.done).note(track.stem, what)
            done.add(track.stem)
            count += 1
            with args.facts.open("a", encoding="utf8") as out:
                out.write(json.dumps({"hash": track.stem, "what": what, "took": round(time.monotonic() - started, 1), **facts}) + "\n")
            say(f"{count}: {what}, {facts.get('seconds', 0):.0f} s of sound in {time.monotonic() - started:.0f} s")
            track.unlink()
    finally:
        put_down()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="forge-listen", description="Write down what is said in films and recordings.")
    parser.add_argument("step", choices=("keep", "run", "mark", "again"))
    parser.add_argument("database", nargs="?")
    parser.add_argument("--sounds", type=Path, required=True)
    parser.add_argument("--done", type=Path)
    parser.add_argument("--facts", type=Path, help="run: one line for each file: length, language, how many lines; no words")
    parser.add_argument("--model")
    parser.add_argument("--device", default="cuda", help="again: cuda or cpu")
    parser.add_argument("--card", help="run: the path of card.sh")
    parser.add_argument("--card-mb", type=int, default=4600)
    parser.add_argument("--lane", default="media")
    parser.add_argument("--first", type=int, default=20)
    args = parser.parse_args(argv)
    os.umask(0o077)
    if args.step == "keep":
        kept, failed = keep(sys.stdin.buffer, args.sounds)
        print(f"kept {kept}, not taken {failed}")
        return 0
    if args.step == "mark":
        print(f"files with a reason stored: {mark(args.database, reasons(args.sounds, args.facts))}")
        return 0
    if args.step == "again":
        return again(args)
    return run(args)


if __name__ == "__main__":
    raise SystemExit(main())
