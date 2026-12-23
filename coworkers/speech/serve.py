"""Speech to text for the AI Coworkers, on our own machine. Sound stays in memory and is dropped as soon as it is text.

    pip install faster-whisper
    FORGE_SPEECH_KEY=<long random text> python serve.py        (listens on this machine only, unless FORGE_SPEECH_HOST is set)
"""
import base64
import hmac
import io
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import av
import numpy as np
from faster_whisper import WhisperModel

KEY = os.environ.get("FORGE_SPEECH_KEY", "")
if len(KEY) < 24:
    raise SystemExit("FORGE_SPEECH_KEY is missing or too short (24 characters at least)")
MAX_BYTES = 10 * 1024 * 1024
MAX_SECONDS = 180
RATE = 16_000
MODEL = WhisperModel(os.environ.get("FORGE_SPEECH_MODEL", "small"), device=os.environ.get("FORGE_SPEECH_DEVICE", "cpu"),
                     compute_type=os.environ.get("FORGE_SPEECH_TYPE", "int8"))
# Words of the trade, so they are spelled right.
HINT = "RIG Forge, setback, FAR, FSI, plot, permit, bylaw, drawing, revision, site visit, client, proposal."
BUSY = threading.Semaphore(1)
WAITING = threading.Semaphore(4)


def opened(sound: bytes) -> np.ndarray:
    """The sound as numbers. Stops as soon as it is too long: a small file can hold many hours."""
    out, size = [], 0
    with av.open(io.BytesIO(sound), mode="r", metadata_errors="ignore") as box:
        resampler = av.AudioResampler(format="s16", layout="mono", rate=RATE)
        for frame in box.decode(audio=0):
            for piece in resampler.resample(frame):
                out.append(piece.to_ndarray().reshape(-1))
                size += out[-1].size
                if size > MAX_SECONDS * RATE:
                    raise ValueError("too long")
    return (np.concatenate(out) if out else np.zeros(0, np.int16)).astype(np.float32) / 32768.0


def names_of(header: str) -> str:
    """Names this person may say. Only letters and plain signs: it is a hint for spelling, nothing else."""
    try:
        text = base64.b64decode(header[:4000], validate=True).decode("utf-8")
    except ValueError:  # not base64, or not text
        return ""
    return "".join(c for c in text if c.isalnum() or c in " ,.'&-" or 0x900 <= ord(c) <= 0x97F)[:800]


def heard(sound: bytes, names: str = "") -> str:
    wave = opened(sound)
    if wave.size < RATE // 4:
        return ""
    parts, _info = MODEL.transcribe(wave, vad_filter=True, beam_size=5, initial_prompt=f"{HINT} {names}".strip(), condition_on_previous_text=False)
    # Whisper makes up words for silence; those parts carry their own warning.
    return " ".join(p.text.strip() for p in parts if not (p.no_speech_prob > 0.6 and p.avg_logprob < -1.0)).strip()


class Handler(BaseHTTPRequestHandler):
    timeout = 60

    def answer(self, status: int, body: dict) -> None:
        out = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("content-length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    def do_GET(self) -> None:
        self.answer(200, {"ready": True}) if self.path == "/ready" else self.answer(404, {})

    def do_POST(self) -> None:
        self.close_connection = True
        given = self.headers.get("authorization", "")
        if self.path != "/hear" or not hmac.compare_digest(given.encode(), f"Bearer {KEY}".encode()):
            return self.answer(401, {})
        given_size = self.headers.get("content-length") or ""
        size = int(given_size) if given_size.isascii() and given_size.isdigit() else 0
        if not 0 < size <= MAX_BYTES:
            return self.answer(413, {})
        if not WAITING.acquire(blocking=False):
            # The sound is read and dropped first: an answer given before that can be lost on the way.
            while size > 0 and (piece := self.rfile.read(min(size, 65536))):
                size -= len(piece)
            return self.answer(503, {})
        try:
            sound = self.rfile.read(size)
            with BUSY:
                self.answer(200, {"text": heard(sound, names_of(self.headers.get("x-names", "")))})
        except Exception:  # unreadable sound; nothing about it is written down
            self.answer(422, {})
        finally:
            WAITING.release()

    def log_message(self, *_args) -> None:
        pass


if __name__ == "__main__":
    ThreadingHTTPServer((os.environ.get("FORGE_SPEECH_HOST", "127.0.0.1"), int(os.environ.get("FORGE_SPEECH_PORT", "11680"))), Handler).serve_forever()
