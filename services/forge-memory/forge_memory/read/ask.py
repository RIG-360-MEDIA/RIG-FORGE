"""Questions to our own model on our own server. Answers come back in a fixed form, or not at all."""

from __future__ import annotations

import http.client
import json
import logging
import os
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Protocol

log = logging.getLogger("forge.model")


class NoAnswer(RuntimeError):
    """The model gave nothing usable. The caller must treat that as "not sure", never as "no"."""


class _Unusable(NoAnswer):
    """The model answered, but not to the end or not in the form."""


class Model(Protocol):
    name: str

    def ask(self, system: str, question: str, form: dict[str, Any], *, longest: int = 1500) -> dict[str, Any]: ...


@dataclass(frozen=True)
class OwnModel:
    """A llama.cpp server. No paid service is ever called from here."""

    url: str
    name: str
    wait: float = 300.0
    patience: float = 0.0  # seconds to wait for a model that is away, because another product has the graphics card
    key: str = field(default="", repr=False)  # for a server of ours that asks for one
    served: str = ""  # the name under which a server with several models knows this one

    @classmethod
    def from_env(cls) -> OwnModel:
        return cls(os.environ["FORGE_MODEL_URL"].rstrip("/"), os.environ.get("FORGE_MODEL_NAME", "own-model"),
                   wait=float(os.environ.get("FORGE_MODEL_WAIT", "300")), patience=float(os.environ.get("FORGE_MODEL_PATIENCE", "0")),
                   key=os.environ.get("FORGE_MODEL_KEY", ""), served=os.environ.get("FORGE_MODEL_SERVED", ""))

    def ask(self, system: str, question: str, form: dict[str, Any], *, longest: int = 1500) -> dict[str, Any]:
        """A small model sometimes runs in circles until its room is used up. Then it is asked once more, a little less strictly."""
        try:
            return self._ask(system, question, form, longest, 0.0)
        except _Unusable as problem:
            log.warning("asked again: %s", problem)
            return self._ask(system, question, form, longest, 0.4)

    def _ask(self, system: str, question: str, form: dict[str, Any], longest: int, temperature: float) -> dict[str, Any]:
        body = {
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": question}],
            "temperature": temperature, "seed": 1, "max_tokens": longest, "cache_prompt": True,
            "chat_template_kwargs": {"enable_thinking": False},
            "response_format": {"type": "json_schema", "json_schema": {"name": "answer", "strict": True, "schema": form}},
            **({"model": self.served} if self.served else {}),
        }
        request = urllib.request.Request(f"{self.url}/v1/chat/completions", json.dumps(body).encode(), {"Content-Type": "application/json", **({"Authorization": f"Bearer {self.key}"} if self.key else {})})
        until = time.monotonic() + self.patience
        while True:
            try:
                with urllib.request.urlopen(request, timeout=self.wait) as reply:
                    choice = json.load(reply)["choices"][0]
                break
            except urllib.error.HTTPError as problem:
                if problem.code != 503 or time.monotonic() > until:  # 503: still loading
                    raise NoAnswer(f"the model refused: {problem.code}") from problem
            except TimeoutError as problem:
                raise NoAnswer("the model took too long") from problem
            except (OSError, http.client.HTTPException) as problem:
                if time.monotonic() > until:
                    raise NoAnswer(f"no model there: {type(problem).__name__}") from problem
            except (KeyError, IndexError, ValueError) as problem:
                raise NoAnswer(f"{type(problem).__name__}: {problem}") from problem
            time.sleep(5)
        if choice.get("finish_reason") == "length":
            raise _Unusable("the answer was cut off")
        try:
            return json.loads(choice["message"]["content"])
        except (KeyError, TypeError, ValueError) as problem:
            raise _Unusable("the answer is not in the asked form") from problem
