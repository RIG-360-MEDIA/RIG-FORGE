"""Speech: the sound track is taken in memory, each sentence keeps its moment, and search finds it. The listener here is a stand-in."""

from __future__ import annotations

import io
import shutil
import struct
import wave

import pytest

pytest.importorskip("forge_ingest")

from forge_memory.office.speech import NoSound, moment, reading_of, take_sound, whisper  # noqa: E402


def test_each_sentence_keeps_its_moment() -> None:
    read = reading_of([(5.2, "Good morning. "), (6.0, "Good morning. "), (3725.9, "The slab is cast on Monday.")])
    assert [page.sheet for page in read.pages] == ["0:00:00", "1:02:00"]
    assert "[0:00:05] Good morning." in read.pages[0].text and read.pages[0].text.count("Good morning") == 1
    assert "[1:02:05] The slab is cast on Monday." in read.pages[1].text
    assert moment(59.9) == "0:00:59"


def test_silence_gives_no_words() -> None:
    assert reading_of([]).state == "name_only" and reading_of([(1, "  ")]).state == "name_only"


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="no ffmpeg on this computer")
def test_the_sound_track_is_taken() -> None:
    out = io.BytesIO()
    with wave.open(out, "wb") as made:
        made.setnchannels(2)
        made.setsampwidth(2)
        made.setframerate(44100)
        made.writeframes(struct.pack("<hh", 1000, -1000) * 44100)
    sound = take_sound(out.getvalue())
    assert sound[:4] == b"OggS" and len(sound) < 20_000
    with pytest.raises(NoSound):
        take_sound(b"no film at all")


def test_without_a_model_nothing_is_fetched(tmp_path) -> None:
    with pytest.raises(FileNotFoundError):
        whisper(str(tmp_path))


def test_tracks_are_kept_by_fingerprint_and_failures_said_once(tmp_path) -> None:
    import io

    from forge_memory.office.listen import keep
    from forge_memory.office.scans_there import write_frame

    stream = io.BytesIO()
    write_frame(stream, {"hash": "ab", "how": "sound"}, [b"OggS"])
    write_frame(stream, {"hash": "cd", "how": "failed", "why": "too large"}, [])
    write_frame(stream, {"end": 2}, [])
    stream.seek(0)
    assert keep(stream, tmp_path / "in") == (1, 1)
    assert (tmp_path / "in" / "ab.ogg").read_bytes() == b"OggS" and "too large" in (tmp_path / "in" / "not-taken.jsonl").read_text()


def test_a_line_made_out_of_silence_is_not_kept() -> None:
    from types import SimpleNamespace as S

    from forge_memory.office.speech import is_sure

    assert is_sure(S(no_speech_prob=0.1, avg_logprob=-0.3, compression_ratio=1.4))
    assert not is_sure(S(no_speech_prob=0.9, avg_logprob=-0.3, compression_ratio=1.4))
    assert not is_sure(S(no_speech_prob=0.1, avg_logprob=-0.3, compression_ratio=5.0))


def test_why_a_film_has_no_words_and_how_far_two_listenings_agree(tmp_path) -> None:
    from forge_memory.office.listen import reasons, words_agree

    (tmp_path / "not-taken.jsonl").write_text('{"hash": "a", "what": "NoAudio"}\n{"hash": "b", "what": "too large"}\n', "utf8")
    facts = tmp_path / "facts.jsonl"
    facts.write_text('{"hash": "c", "what": "nothing heard"}\n{"hash": "d", "what": "heard"}\n', "utf8")
    found = reasons(tmp_path, facts)
    assert set(found) == {"a", "b", "c"} and "no sound track" in found["a"] and "over 1 GB" in found["b"]
    assert words_agree("Heard by AI, not checked by a person:\n[0:00:01] Cast the slab today.", "cast the slab to day") == (3, 5)
