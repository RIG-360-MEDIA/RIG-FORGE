"""Speech in videos and recordings: the sound track beside the drive, the words on the computer with the card, each sentence with its moment.

The sound is taken with ffmpeg (run as a program) to one channel at 16 kHz, so that little travels. It is taken in memory (/dev/shm on Linux).
The words are written by faster-whisper (MIT) from a model folder that is given; nothing is ever fetched from outside (local files only).
Every page of the reading is one stretch of the recording; its "sheet" is the moment it begins, so that a search finds the moment."""

from __future__ import annotations

import os
import subprocess
import tempfile
from collections.abc import Callable, Iterable
from pathlib import Path

from .readers import Page, Read

STRETCH = 60  # seconds in one page
MOST_SOUND = 6 * 3600  # seconds of one file that are listened to

Sentence = tuple[float, str]  # (seconds from the start, words)
Transcriber = Callable[[bytes], Iterable[Sentence]]


class NoSound(RuntimeError):
    """There is no sound track, or it can not be taken out."""


def take_sound(data: bytes, seconds: int = 1800) -> bytes:
    """The sound track as Opus, one channel, 16 kHz. About 11 MB for an hour."""
    program = os.environ.get("FORGE_FFMPEG", "ffmpeg")
    memory = "/dev/shm" if Path("/dev/shm").is_dir() else None
    with tempfile.TemporaryDirectory(dir=memory) as folder:
        source, target = Path(folder, "in"), Path(folder, "sound.ogg")
        source.write_bytes(data)
        try:
            subprocess.run([program, "-nostdin", "-v", "error", "-protocol_whitelist", "file", "-i", str(source), "-vn", "-ac", "1", "-ar", "16000",
                            "-t", str(MOST_SOUND), "-c:a", "libopus", "-b:a", "24k", str(target)], capture_output=True, timeout=seconds, check=True)
        except (OSError, subprocess.SubprocessError) as problem:
            raise NoSound(type(problem).__name__) from None
        if not target.exists() or target.stat().st_size < 200:
            raise NoSound("nothing came out")
        return target.read_bytes()


def whisper(model_folder: str, device: str = "cuda", compute: str = "float16") -> Transcriber:
    """faster-whisper with a model that is already in the folder. The silence filter is on: without it the model makes words out of noise."""
    if not Path(model_folder, "model.bin").is_file():
        raise FileNotFoundError("the speech model folder holds no model.bin; a model must be put there first")
    from faster_whisper import WhisperModel

    model = WhisperModel(model_folder, device=device, compute_type=compute, local_files_only=True)

    def listen(sound: bytes) -> Iterable[Sentence]:
        import io

        segments, _ = model.transcribe(io.BytesIO(sound), vad_filter=True, condition_on_previous_text=False)
        for segment in segments:
            if segment.no_speech_prob < 0.6 and segment.avg_logprob > -1.0:
                yield segment.start, segment.text

    return listen


def moment(seconds: float) -> str:
    whole = int(seconds)
    return f"{whole // 3600}:{whole // 60 % 60:02}:{whole % 60:02}"


def reading_of(sentences: Iterable[Sentence]) -> Read:
    """One page for each stretch; every line begins with its moment."""
    stretches: dict[int, list[str]] = {}
    last = ""
    for start, text in sentences:
        text = " ".join(text.split())
        if not text or text == last:  # a model that hears nothing may repeat itself for ever
            continue
        last = text
        stretches.setdefault(int(start // STRETCH), []).append(f"[{moment(start)}] {text}")
    pages = tuple(Page(n, "typed", "What is said, written down by a machine:\n" + "\n".join(lines), moment(at * STRETCH))
                  for n, (at, lines) in enumerate(sorted(stretches.items()), 1))
    return Read("ok", pages) if pages else Read("name_only", problems=("no speech was heard",))
