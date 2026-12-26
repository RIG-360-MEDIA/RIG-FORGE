"""A picture model on our own computer: it puts pictures and words into the same space, so words find pictures by what they show."""

from __future__ import annotations

import io
import os
import threading
from collections.abc import Sequence
from functools import cached_property
from typing import Any

import numpy as np

NAME, DIMS, LONGEST = "siglip2-so400m-384", 1152, 64
FOLDER = "FORGE_EYES_MODEL"  # where the model lies on this computer; nothing is fetched from outside


class Eyes:
    """The half for words runs on the processor; the half for pictures wants the graphics card."""

    name, dims = NAME, DIMS

    def __init__(self, folder: str | None = None, device: str | None = None) -> None:
        self.folder, self.device, self._lock = folder or os.environ[FOLDER], device or os.environ.get("FORGE_EMBED_DEVICE", "cpu"), threading.Lock()

    @cached_property
    def _tokens(self) -> Any:
        from transformers import AutoTokenizer

        return AutoTokenizer.from_pretrained(self.folder, local_files_only=True)

    @cached_property
    def _for_words(self) -> Any:
        import torch
        from transformers import SiglipTextModel

        return SiglipTextModel.from_pretrained(self.folder, local_files_only=True, dtype=torch.float32).eval().to("cpu")

    @cached_property
    def _for_pictures(self) -> Any:
        import torch
        from transformers import SiglipVisionModel

        return SiglipVisionModel.from_pretrained(self.folder, local_files_only=True, dtype=torch.float32 if self.device == "cpu" else torch.float16).eval().to(self.device)

    def words(self, texts: Sequence[str]) -> np.ndarray:
        import torch

        with self._lock, torch.inference_mode():
            ready = self._tokens([text.lower() for text in texts], padding="max_length", max_length=LONGEST, truncation=True, return_tensors="pt")
            return _even(self._for_words(input_ids=ready["input_ids"]).pooler_output)

    def pictures(self, small: Sequence[bytes]) -> np.ndarray:
        import torch
        from PIL import Image

        rows = []
        for data in small:
            with Image.open(io.BytesIO(data), formats=("JPEG",)) as picture:
                rows.append(np.asarray(picture.convert("RGB").resize((384, 384), Image.Resampling.BICUBIC), dtype=np.float32) / 127.5 - 1)
        ready = torch.from_numpy(np.stack(rows)).permute(0, 3, 1, 2)
        with torch.inference_mode():
            model = self._for_pictures
            return _even(model(pixel_values=ready.to(self.device, dtype=model.dtype)).pooler_output)


def _even(found: Any) -> np.ndarray:
    rows = found.float().cpu().numpy()
    return rows / np.linalg.norm(rows, axis=1, keepdims=True)


def pack(row: np.ndarray) -> bytes:
    return np.asarray(row, dtype="<f2").tobytes()


def unpack(data: bytes) -> list[float]:
    return np.frombuffer(data, dtype="<f2").astype(np.float32).tolist()
