"""Which backups are kept, without any server."""

from __future__ import annotations

import io
import tarfile

import pytest

from forge_memory import backup


def _copy(place: backup.Place, name: str, start: str) -> None:
    folder = place.base / name
    folder.mkdir(parents=True)
    with tarfile.open(folder / "base.tar.gz", "w:gz") as tar:
        text = f"START WAL LOCATION: 0/2000028 (file {start})\n".encode()
        info = tarfile.TarInfo("backup_label")
        info.size = len(text)
        tar.addfile(info, io.BytesIO(text))


@pytest.fixture
def place(tmp_path, monkeypatch) -> backup.Place:
    place = backup.Place(tmp_path / "bin", tmp_path / "base", tmp_path / "wal")
    place.base.mkdir()
    place.log.mkdir()
    return place


def test_newest_days_and_one_a_week_are_kept_and_the_log_is_cut_at_the_oldest_kept(place, monkeypatch):
    for day in range(1, 31):
        _copy(place, f"202611{day:02d}T010000-daily", f"{day:024X}")
    (place.base / "20261201T010000-daily.unfinished").mkdir()
    cut = []
    monkeypatch.setattr(backup, "_run", lambda command, **_: cut.append(command) or "")
    backup.prune(place, daily=7, weekly=2)
    left = sorted(d.name[:8] for d in place.base.iterdir() if not d.name.endswith(".unfinished"))
    assert left[-7:] == [f"202611{day}" for day in range(24, 31)]
    assert len(left) == 9
    assert cut[0][-1] == f"{int(left[0][-2:]):024X}"


def test_with_few_copies_nothing_is_dropped(place, monkeypatch):
    _copy(place, "20261101T010000-daily", "0" * 24)
    monkeypatch.setattr(backup, "_run", lambda command, **_: "")
    assert backup.prune(place) == []
    assert len(list(place.base.iterdir())) == 1


@pytest.mark.parametrize("label", ["", "../up", "a b", "UPPER", "x" * 31])
def test_a_label_cannot_leave_its_folder(place, label):
    with pytest.raises(backup.BackupError):
        backup.take(None, place, label=label)


def test_copies_that_a_test_took_never_push_out_a_real_one(place, monkeypatch):
    for day in range(1, 4):
        _copy(place, f"202611{day:02d}T010000-daily", f"{day:024X}")
    for hour in range(10, 20):
        _copy(place, f"20261104T{hour}0000-test", "F" * 24)
    cut = []
    monkeypatch.setattr(backup, "_run", lambda command, **_: cut.append(command) or "")
    assert backup.prune(place) == []
    assert cut[0][-1] == f"{1:024X}", "the log is still cut at the oldest real copy"
    assert backup.copies_of(place)[-1].name == "20261103T010000-daily"


def test_a_server_does_not_write_into_the_folder_of_another_one(place, settings):
    _copy(place, "20261101T010000-daily", "0" * 24)
    (place.base / "20261101T010000-daily" / "backup_manifest").write_text('{ "PostgreSQL-Backup-Manifest-Version": 2,\n"System-Identifier": 12345,\n"Files": [', encoding="utf8")
    with pytest.raises(backup.BackupError, match="another server"):
        backup.take(settings, place)
