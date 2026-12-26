"""Speech to text for the AI Coworkers, on our own machine. Sound stays in memory and is dropped as soon as it is text.

    pip install faster-whisper
    FORGE_SPEECH_KEY=<long random text> python serve.py        (listens on this machine only, unless FORGE_SPEECH_HOST is set)
"""
import base64
import hmac
import io
import json
import os
import re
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
# A long recording is asked for part by part. A part is short, so somebody who speaks meanwhile does not wait long.
MAX_LONG_BYTES = 60 * 1024 * 1024
MAX_LONG_SECONDS = 4 * 3600
PART_SECONDS = 120
RATE = 16_000
MODEL = WhisperModel(os.environ.get("FORGE_SPEECH_MODEL", "small"), device=os.environ.get("FORGE_SPEECH_DEVICE", "cpu"),
                     compute_type=os.environ.get("FORGE_SPEECH_TYPE", "int8"))
# Words of the trade, so they are spelled right. Words of one language pull the sound towards it, so they only go with that language.
HINTS = {
    "en": "RIG Forge, setback, FAR, FSI, plot, permit, bylaw, drawing, revision, site visit, client, proposal.",
    "hi": "सेटबैक, एफएआर, प्लॉट, परमिट, उपनियम, ड्रॉइंग, साइट विज़िट, क्लाइंट, प्रस्ताव, फीस।",
}
# How the language is chosen, what is no speech, and the guess that saves a second reading are taken over from opensky
# (app/local-services.js, saadkamal/opensky 6fb9c87). A small model easily takes a short request for another language, such as
# Urdu for Hindi. So the languages spoken here count for ten times as much. English and Hindi count the same: both are ours.
OWN = tuple(x.strip() for x in os.environ.get("FORGE_SPEECH_LANGUAGES", "en,hi").split(",") if x.strip())
OWN_WEIGHT = 10
NO_SPEECH = re.compile(r"^(?:\[.*\]|\(.*\)|♪.*)$")
# Made up for silence, but also really said: only dropped when the model itself hears little speech in it.
PERHAPS_NO_SPEECH = re.compile(r"^(?:you|thank you|thanks for watching|धन्यवाद)[.!।]*$", re.IGNORECASE)
# The language spoken last. Only touched while the model is busy with one sound.
LAST = OWN[0] if OWN else "en"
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


def part_of(sound: bytes, start: float) -> tuple[np.ndarray, float]:
    """The sound from `start` on, one part long, and how long the whole is. Only this part is kept in memory."""
    out, at, first, last = [], 0, int(start * RATE), int((start + PART_SECONDS) * RATE)
    with av.open(io.BytesIO(sound), mode="r", metadata_errors="ignore") as box:
        resampler = av.AudioResampler(format="s16", layout="mono", rate=RATE)
        for frame in box.decode(audio=0):
            for piece in resampler.resample(frame):
                wave = piece.to_ndarray().reshape(-1)
                low, high = max(first - at, 0), min(last - at, wave.size)
                if high > low:
                    out.append(wave[low:high])
                at += wave.size
                if at > MAX_LONG_SECONDS * RATE:
                    raise ValueError("too long")
    return (np.concatenate(out) if out else np.zeros(0, np.int16)).astype(np.float32) / 32768.0, at / RATE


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
    return " ".join(p.text.strip() for p in spoken(wave, names)).strip()


def spoken(wave: np.ndarray, names: str) -> list:
    global LAST
    # The model says how likely each language is before it writes a word. The guess is the one spoken last; written again only if it was another.
    parts, info = asked(wave, LAST, None, names)
    language = likeliest(info.all_language_probs) or info.language
    if language != LAST or language != info.language:
        parts, info = asked(wave, language, language, names)
        LAST = language if language in OWN else LAST
    return [p for p in parts if said(p, HINTS.get(language, ""))]


def asked(wave: np.ndarray, hint: str, language: str | None, names: str) -> tuple:
    return MODEL.transcribe(wave, language=language, vad_filter=True, beam_size=5, initial_prompt=f"{HINTS.get(hint, '')} {names}".strip() or None, condition_on_previous_text=False)


def likeliest(odds: list[tuple[str, float]] | None) -> str | None:
    return max(odds, key=lambda o: o[1] * (OWN_WEIGHT if o[0] in OWN else 1))[0] if odds else None


def said(p: object, hint: str) -> bool:
    """Whisper makes up words for silence, or says the hint again. Such a part is no speech."""
    text = p.text.strip()
    if p.no_speech_prob > 0.6 and p.avg_logprob < -1.0:
        return False
    if not text or NO_SPEECH.match(text) or (hint and text.rstrip(".।") == hint.rstrip(".।")):
        return False
    return not (PERHAPS_NO_SPEECH.match(text) and p.no_speech_prob > 0.3)


def heard_part(sound: bytes, start: float, names: str) -> dict:
    wave, whole = part_of(sound, start)
    end = min(start + PART_SECONDS, whole)
    parts = spoken(wave, names) if wave.size >= RATE // 4 else []
    # The last sentence may be cut in two at the end of the part: the next part begins with it.
    if end < whole and len(parts) > 1 and parts[-1].start > PART_SECONDS / 2:
        end = start + parts.pop().start
    return {"lines": [{"at": round(start + p.start, 1), "text": p.text.strip()} for p in parts], "to": round(end, 2), "of": round(whole, 2)}


def from_of(header: str) -> float:
    start = float(header)
    if not 0 <= start < MAX_LONG_SECONDS:  # also false for "nan"
        raise ValueError("no such place")
    return start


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
        long = self.path == "/hear-part"
        if self.path not in ("/hear", "/hear-part") or not hmac.compare_digest(given.encode(), f"Bearer {KEY}".encode()):
            return self.answer(401, {})
        given_size = self.headers.get("content-length") or ""
        size = int(given_size) if given_size.isascii() and given_size.isdigit() else 0
        if not 0 < size <= (MAX_LONG_BYTES if long else MAX_BYTES):
            return self.answer(413, {})
        if not WAITING.acquire(blocking=False):
            # The sound is read and dropped first: an answer given before that can be lost on the way.
            while size > 0 and (piece := self.rfile.read(min(size, 65536))):
                size -= len(piece)
            return self.answer(503, {})
        try:
            sound = self.rfile.read(size)
            with BUSY:
                names = names_of(self.headers.get("x-names", ""))
                self.answer(200, heard_part(sound, from_of(self.headers.get("x-from", "")), names) if long else {"text": heard(sound, names)})
        except Exception:  # unreadable sound; nothing about it is written down
            self.answer(422, {})
        finally:
            WAITING.release()

    def log_message(self, *_args) -> None:
        pass


if __name__ == "__main__":
    ThreadingHTTPServer((os.environ.get("FORGE_SPEECH_HOST", "127.0.0.1"), int(os.environ.get("FORGE_SPEECH_PORT", "11680"))), Handler).serve_forever()
