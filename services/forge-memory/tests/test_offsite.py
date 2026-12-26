"""The second, locked copy: one file that can leave the machine, opened again only with its key."""

from __future__ import annotations

import io
import shutil
import subprocess
import tarfile
from pathlib import Path

import pytest

from forge_memory import backup, nightly, offsite

pytestmark = pytest.mark.skipif(not (shutil.which("age") and shutil.which("age-keygen")), reason="age is not installed")

OLD, START, LATER = (f"0000000100000000000000{n}" for n in ("04", "05", "06"))
SECRET_WORDS = b"the words nobody outside may read " * 100


def make_key(folder: Path, name: str) -> tuple[Path, str]:
    key = folder / name
    subprocess.run(["age-keygen", "-o", str(key)], check=True, capture_output=True)
    public = next(line.split(": ")[1] for line in key.read_text().splitlines() if line.startswith("# public key"))
    return key, public


@pytest.fixture
def made(tmp_path, monkeypatch):
    place = backup.Place(tmp_path / "bin", tmp_path / "base", tmp_path / "wal")
    copy = place.base / "20260101T000000-daily"
    copy.mkdir(parents=True)
    place.log.mkdir()
    label = f"START WAL LOCATION: 0/5000028 (file {START})\n".encode()
    with tarfile.open(copy / "base.tar.gz", "w:gz") as tar:
        entry = tarfile.TarInfo("backup_label")
        entry.size = len(label)
        tar.addfile(entry, io.BytesIO(label))
    (copy / "forge.json").write_text("{}")
    (copy / "words").write_bytes(SECRET_WORDS)
    for name in (OLD, START, LATER, f"{START}.00000028.backup", f"{LATER}.part"):
        (place.log / name).write_bytes(name.encode())
    monkeypatch.setattr(backup, "check", lambda *_: None)
    key, public = make_key(tmp_path, "key")
    return place, copy, key, public, tmp_path


def test_the_sealed_file_opens_to_the_copy_and_only_the_log_it_needs(made):
    place, copy, key, public, folder = made
    sealed = offsite.seal(place, copy, folder / "out" / "copy.age", public)
    assert SECRET_WORDS[:30] not in sealed.path.read_bytes()
    assert sealed.sha256 == backup._sha256(sealed.path) and sealed.bytes == sealed.path.stat().st_size

    opened = offsite.unseal(sealed.path, key, folder / "opened", programs=place.programs)

    assert (opened.base / copy.name / "words").read_bytes() == SECRET_WORDS
    assert sorted(p.name for p in opened.log.iterdir()) == [START, f"{START}.00000028.backup", LATER]


def test_another_key_opens_nothing(made):
    place, copy, _, public, folder = made
    sealed = offsite.seal(place, copy, folder / "copy.age", public)
    other, _ = make_key(folder, "other")
    with pytest.raises(backup.BackupError):
        offsite.unseal(sealed.path, other, folder / "opened", programs=place.programs)


def test_a_changed_byte_is_noticed(made):
    place, copy, key, public, folder = made
    sealed = offsite.seal(place, copy, folder / "copy.age", public)
    data = bytearray(sealed.path.read_bytes())
    data[-20] ^= 1
    sealed.path.write_bytes(bytes(data))
    with pytest.raises(backup.BackupError):
        offsite.unseal(sealed.path, key, folder / "opened", programs=place.programs)


def test_a_failed_seal_leaves_no_file_behind(made):
    place, copy, *_, folder = made
    with pytest.raises(backup.BackupError):
        offsite.seal(place, copy, folder / "out" / "copy.age", "not-a-key")
    assert list((folder / "out").iterdir()) == []


def test_nothing_is_opened_over_an_existing_folder(made):
    place, copy, key, public, folder = made
    sealed = offsite.seal(place, copy, folder / "copy.age", public)
    (folder / "opened").mkdir()
    (folder / "opened" / "mine").write_text("x")
    with pytest.raises(backup.BackupError, match="not empty"):
        offsite.unseal(sealed.path, key, folder / "opened", programs=place.programs)


def test_only_the_newest_sealed_files_are_kept(tmp_path):
    for day in range(1, 5):
        (tmp_path / f"2026010{day}T000000-daily.tar.age").write_bytes(b"x")
    (tmp_path / "notes.txt").write_text("not ours")
    offsite.keep_newest(tmp_path, 2)
    assert sorted(p.name for p in tmp_path.iterdir()) == ["20260103T000000-daily.tar.age", "20260104T000000-daily.tar.age", "notes.txt"]


def test_the_night_seals_a_copy_only_when_it_is_told_where_and_for_whom(made, monkeypatch):
    place, copy, key, public, folder = made
    monkeypatch.delenv("FORGE_OFFSITE_DIR", raising=False)
    assert "sealed copy" not in dict(nightly.steps(None, place, []))

    monkeypatch.setenv("FORGE_OFFSITE_DIR", str(folder / "leaves"))
    monkeypatch.setenv("FORGE_OFFSITE_RECIPIENT", public)
    words = dict(nightly.steps(None, place, []))["sealed copy"]()

    assert copy.name in words
    opened = offsite.unseal(folder / "leaves" / f"{copy.name}.tar.age", key, folder / "opened", programs=place.programs)
    assert (opened.base / copy.name / "words").read_bytes() == SECRET_WORDS
