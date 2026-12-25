"""The second pair of eyes: a small model that is shown each stored table alone, cut out of its page, and never what others read.

    python -m forge_memory.read.look.eyes jobs.jsonl answers.jsonl --model <folder> [--card-share 0.12] [--at-once 4]

One line for each frame: {"file", "page", "box", "said"} or "err". A second run asks only what has no answer yet.
Model: PaddleOCR-VL 1.8 (Apache 2.0). Settings are those of its card and of the PaddleX pipeline: the order "Table Recognition:", at most 1280*28*28 pixels,
4096 tokens, marks kept. The code that comes with the model is not run; transformers has the model built in."""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
from collections import defaultdict
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass
from itertools import groupby, islice
from pathlib import Path
from typing import Any, Protocol

from .ask import lines_of
from .cut import MOST_PIXELS, ORDER, part_of, table_in
from .seen import Box, Seen

READER = "second eyes"
DPI = 200
MOST = 4096  # tokens of one answer
STRETCH = 25  # batches
CUT_OFF = "the answer was cut off"
END = re.compile(r"(</s>|<\|end_of_sentence\|>)\s*$")

Asked = tuple[str, int, tuple[float, ...]]  # file, page, stored frame in points from the lower left corner


class Eyes(Protocol):
    def said(self, pictures: Sequence[Any]) -> list[str]:
        """One answer for each picture; "" for one that did not come to its end."""


def share(box: Sequence[float], width: float, height: float) -> Box:
    """A stored frame, in points from the lower left corner, in shares of the page from the upper left one."""
    return box[0] / width, 1 - box[3] / height, box[2] / width, 1 - box[1] / height


def frames(jobs: Iterable[dict[str, Any]], answers: Iterable[dict[str, Any]], at_once: int = 1) -> list[Asked]:
    """File, page and stored frame of each table that has no answer yet. A cut-off answer is an answer: the same picture ends the same way.
    The order is that of the jobs, but within a stretch of it tables with about as much text stand together: a batch takes as long as its longest table."""
    done = {(one["file"], one["page"], tuple(one["box"])) for one in answers if one.get("said") or CUT_OFF in one.get("err", "")}
    long: dict[Asked, float] = {}
    for job in jobs:
        for page, box in job["spots"]:
            long.setdefault((job["file"], int(page), tuple(float(n) for n in box)), len(job.get("body", "")) / len(job["spots"]))
    todo = [one for one in long if one not in done]
    if at_once == 1:
        return todo
    return [one for n in range(0, len(todo), STRETCH * at_once) for one in sorted(todo[n:n + STRETCH * at_once], key=long.__getitem__)]


def pictures(todo: Iterable[Asked], dpi: int = DPI) -> Iterator[tuple[dict[str, Any], Any]]:
    """The cut-out tables. Pictures are never written to a disk."""
    import pypdfium2

    for (file, page), some in groupby(todo, key=lambda one: one[:2]):
        boxes = [box for _, _, box in some]
        try:
            paper = pypdfium2.PdfDocument(file)
            try:
                sheet = paper[page - 1]
                size, whole = sheet.get_size(), sheet.render(scale=dpi / 72).to_pil().convert("RGB")
            finally:
                paper.close()
        except (OSError, IndexError, pypdfium2.PdfiumError) as error:
            print(f"page {page} can not be drawn: {type(error).__name__}", file=sys.stderr)
            continue
        for box in boxes:
            yield {"file": file, "page": page, "box": list(box), "dpi": dpi}, part_of(whole, share(box, *size))


def read(reader: Eyes, shown: Iterator[tuple[dict[str, Any], Any]], at_once: int = 1) -> Iterator[dict[str, Any]]:
    while some := list(islice(shown, at_once)):
        start = time.monotonic()
        try:
            answers = [{"said": text} if text else {"err": CUT_OFF} for text in reader.said([picture for _, picture in some])]
        except (RuntimeError, ValueError) as error:  # a full card, or a picture of a strange shape: the next run asks again
            answers = [{"err": f"{type(error).__name__} {error}"[:200]}] * len(some)
        spent = round((time.monotonic() - start) / len(some), 2)
        yield from (about | answer | {"s": spent} for (about, _), answer in zip(some, answers, strict=True))


@dataclass
class Paddle:
    """PaddleOCR-VL inside this process. card_share: how much of the card it may take, so that others on it are never pushed out."""

    folder: str
    card_share: float = 0.0
    most: int = MOST

    def __post_init__(self) -> None:
        import torch
        from transformers import AutoModelForImageTextToText, AutoProcessor

        device = "cuda" if torch.cuda.is_available() else "cpu"
        if device == "cuda" and self.card_share:
            torch.cuda.set_per_process_memory_fraction(self.card_share)
        kind = torch.bfloat16 if device == "cuda" else torch.float32
        self.model: Any = AutoModelForImageTextToText.from_pretrained(self.folder, dtype=kind, trust_remote_code=False).to(device).eval()
        self.processor: Any = AutoProcessor.from_pretrained(self.folder, trust_remote_code=False)

    def said(self, pictures: Sequence[Any]) -> list[str]:
        import torch

        asked = [[{"role": "user", "content": [{"type": "image", "image": picture}, {"type": "text", "text": ORDER}]}] for picture in pictures]
        size = {"shortest_edge": self.processor.image_processor.size["shortest_edge"], "longest_edge": MOST_PIXELS}
        given = self.processor.apply_chat_template(asked, add_generation_prompt=True, tokenize=True, return_dict=True, return_tensors="pt",
                                                   processor_kwargs={"images_kwargs": {"size": size}, "text_kwargs": {"padding": True, "padding_side": "left"}}).to(self.model.device)
        with torch.inference_mode():
            out = self.model.generate(**given, max_new_tokens=self.most, do_sample=False, use_cache=True)
        end = self.processor.tokenizer.eos_token_id
        answers = []
        for line in out[:, given["input_ids"].shape[-1]:].tolist():
            answers.append(self.processor.decode(line[:line.index(end)], skip_special_tokens=False) if end in line else "")
        return answers


def kept(path: Path) -> dict[tuple[str, int], list[tuple[tuple[float, ...], str]]]:
    """For each page the frames that were asked, and what was said of them."""
    out: dict[tuple[str, int], list[tuple[tuple[float, ...], str]]] = defaultdict(list)
    for one in lines_of(path):
        if one.get("said"):
            out[one["file"], one["page"]].append((tuple(one["box"]), one["said"]))
    return dict(out)


def seen_in(said: Iterable[tuple[tuple[float, ...], str]], box: Sequence[float], page: int) -> list[Seen]:
    """The table in this very frame. An answer that is no whole table is worth nothing: then nobody agrees, and the marks stay."""
    for frame, answer in said:
        if frame == tuple(float(n) for n in box):
            try:
                return [table_in(END.sub("", answer), READER, page)]
            except ValueError:
                return []
    return []


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("jobs", type=Path)
    parser.add_argument("answers", type=Path)
    parser.add_argument("--model", required=True)
    parser.add_argument("--card-share", type=float, default=0.0)
    parser.add_argument("--at-once", type=int, default=1)
    parser.add_argument("--dpi", type=int, default=DPI)
    args = parser.parse_args(argv)
    todo = frames(lines_of(args.jobs), lines_of(args.answers), args.at_once)
    print(f"{len(todo)} tables to read", flush=True)
    start, failed = time.monotonic(), 0
    with args.answers.open("a", encoding="utf-8") as out:
        for n, answer in enumerate(read(Paddle(args.model, args.card_share), pictures(todo, args.dpi), args.at_once), 1):
            print(json.dumps(answer, ensure_ascii=False), file=out, flush=True)
            failed += "err" in answer
            if n % 20 == 0:
                print(f"{n} read, {failed} without an answer, {(time.monotonic() - start) / n:.1f} s each", flush=True)
    print(f"END {len(todo)} asked, {failed} without an answer, {time.monotonic() - start:.0f} s", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
