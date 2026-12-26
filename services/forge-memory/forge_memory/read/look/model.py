"""A reader that asks a model with eyes. Any server that speaks the common chat protocol will do; its address, key and name come from the surroundings."""

from __future__ import annotations

import base64
import json
import urllib.request
from collections.abc import Sequence
from dataclasses import dataclass, field

from .seen import Seen, Sheet
from .written import ASK, tables_of


@dataclass(frozen=True)
class ModelReader:
    name: str
    address: str  # ends with /v1
    model: str
    key: str = field(default="", repr=False)
    most: int = 16_000  # words of the answer
    wait: float = 600.0
    effort: str = "low"  # how long the model thinks first, where the server knows it

    def said(self, sheet: Sheet) -> tuple[str, dict[str, int]]:
        kind = "png" if sheet.picture[:4] == b"\x89PNG" else "jpeg"
        picture = f"data:image/{kind};base64,{base64.b64encode(sheet.picture).decode()}"
        body = {"model": self.model, "temperature": 0, "max_tokens": self.most, "reasoning_effort": self.effort,
                "messages": [{"role": "user", "content": [{"type": "image_url", "image_url": {"url": picture}}, {"type": "text", "text": ASK}]}]}
        call = urllib.request.Request(f"{self.address}/chat/completions", json.dumps(body).encode(), {"Content-Type": "application/json", "Authorization": f"Bearer {self.key}"})
        with urllib.request.urlopen(call, timeout=self.wait) as answer:
            got = json.load(answer)
        choice = got["choices"][0]
        if choice.get("finish_reason") != "stop":
            raise ValueError(f"the answer was cut off ({choice.get('finish_reason')})")
        return choice["message"]["content"] or "", got.get("usage") or {}

    def read(self, sheet: Sheet) -> Sequence[Seen]:
        return tables_of(self.said(sheet)[0], self.name, sheet.page)
