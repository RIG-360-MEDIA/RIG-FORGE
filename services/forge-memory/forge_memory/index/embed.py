"""Search models that run on our own computers. A new one is added here and must win the test before it is used."""

from __future__ import annotations

import os
import threading
from collections.abc import Sequence
from dataclasses import dataclass
from functools import cached_property
from typing import Any


@dataclass(frozen=True)
class Choice:
    model: str
    dims: int
    for_question: str = ""
    for_passage: str = ""
    longest: int = 512
    outside_code: bool = False


CHOICES = {
    "e5-large": Choice("intfloat/multilingual-e5-large", 1024, "query: ", "passage: "),
    "qwen3-4b": Choice("Qwen/Qwen3-Embedding-4B", 1024, "Instruct: Find the building rule that answers the question\nQuery: ", "", 2048),
    "gemma-2": Choice("google/embeddinggemma-2", 768, "task: search result | query: ", "title: none | text: ", 2048),
}


class OwnEmbedder:
    """name goes into the vector store with every vector, so vectors of two models are never mixed."""

    def __init__(self, choice: str = "e5-large", device: str | None = None, batch: int = 32) -> None:
        self.name, self.choice, self.batch = choice, CHOICES[choice], batch
        self.dims = self.choice.dims
        self.device = device or os.environ.get("FORGE_EMBED_DEVICE", "cpu")

    @cached_property
    def _model(self) -> Any:
        from sentence_transformers import SentenceTransformer

        model = SentenceTransformer(self.choice.model, device=self.device, truncate_dim=self.dims,
                                    model_kwargs={"torch_dtype": "float16"} if self.device != "cpu" else None)
        model.max_seq_length = min(self.choice.longest, model.max_seq_length or self.choice.longest)
        return model

    def _all(self, texts: Sequence[str], front: str) -> list[list[float]]:
        found = self._model.encode([front + text for text in texts], batch_size=self.batch, normalize_embeddings=True, show_progress_bar=False)
        return [[float(x) for x in row] for row in found]

    def passages(self, texts: Sequence[str]) -> list[list[float]]:
        return self._all(texts, self.choice.for_passage)

    def question(self, text: str) -> list[float]:
        return self._all([text], self.choice.for_question)[0]


class OneAtATime:
    """The search model is shared by all desks, and used by one of them at a time."""

    def __init__(self, inner: OwnEmbedder) -> None:
        self.inner, self.name, self.dims, self._lock = inner, inner.name, inner.dims, threading.Lock()

    def question(self, text: str) -> Sequence[float]:
        with self._lock:
            return self.inner.question(text)
