"""One real backup, brought back on another port. The copy must be complete, and must not be able to harm the original."""

from __future__ import annotations

import os
import shutil
from dataclasses import replace
from pathlib import Path

import psycopg
import pytest

from forge_memory import backup, keys
from forge_memory.db import admin

pytestmark = pytest.mark.skipif(not os.environ.get("FORGE_BACKUP_DIR"), reason="no backup folder is set")
PORT = int(os.environ.get("FORGE_RESTORE_PORT", "55469"))
MADE_AGAIN = {"pass_key", "seal_key", "vector_cache"}  # not in any backup, on purpose


@pytest.fixture(scope="module")
def place() -> backup.Place:
    return backup.Place.from_env()


@pytest.fixture(scope="module")
def copy(settings, place, x, tmp_path_factory):
    """A backup, then one more file, then the restore: the last file must be there too."""
    old_pass = x.make_pass("user:5")
    before, _ = x.add_file("before the backup", "words before", ["user:5"])
    taken = backup.take(settings, place, label="test")
    after, _ = x.add_file("after the backup", "words after", ["user:5"])
    backup.push_log(settings, place)
    target = tmp_path_factory.mktemp("restored") / "pg"
    with admin(settings) as con:
        history = con.execute("SELECT timeline_id FROM pg_control_checkpoint()").fetchone()[0]
    stray = place.log / f"{history + 1:08X}.history"  # what a badly made copy could leave behind
    assert not stray.exists()
    stray.write_text("1\t0/1000000\tno recovery target specified\n")
    server = None
    try:
        server = backup.restore(settings, place, taken, target, PORT)
        yield {"settings": replace(settings, pg_port=PORT), "before": before, "after": after, "pass": old_pass, "taken": taken}
    finally:
        stray.unlink(missing_ok=True)
        if server:
            server.stop()
        shutil.rmtree(target, ignore_errors=True)
        shutil.rmtree(taken, ignore_errors=True)


def test_everything_came_back_even_what_was_added_after_the_backup(settings, copy, x):
    with admin(copy["settings"], x.database) as con:
        found = {r[0] for r in con.execute("SELECT hash FROM original WHERE hash = ANY(%s)", ([copy["before"], copy["after"]],))}
    assert found == {copy["before"], copy["after"]}
    here, there = backup.fingerprints(settings, x.database), backup.fingerprints(copy["settings"], x.database)
    assert len(here) > 50
    assert {t: v for t, v in here.items() if t not in MADE_AGAIN} == {t: v for t, v in there.items() if t not in MADE_AGAIN}


def test_no_key_is_in_the_backup_and_the_doors_stay_shut_without_one(copy, x):
    with admin(copy["settings"], x.database) as con:
        assert con.execute("SELECT (SELECT count(*) FROM pass_key), (SELECT count(*) FROM seal_key)").fetchone() == (0, 0)
        with pytest.raises(psycopg.Error, match="pass not valid"):
            con.execute("SELECT * FROM get_pieces(%s, '{1}')", (copy["pass"],))


def test_the_copy_cannot_write_into_the_live_backup_folder(settings, place, copy):
    before = {p.name for p in place.log.iterdir()}
    with admin(copy["settings"], autocommit=True) as con:
        assert con.execute("SHOW archive_mode").fetchone()[0] == "off"
        assert con.execute("SELECT pg_is_in_recovery()").fetchone()[0] is False
        con.execute("SELECT pg_switch_wal()")
    new = {p.name for p in place.log.iterdir()} - before
    assert not any(name.startswith("00000002") for name in new)


def test_the_copy_cannot_touch_the_working_search_index(settings, copy, x):
    pytest.importorskip("qdrant_client")
    from qdrant_client import QdrantClient

    from forge_memory.index.store import IndexStore, WrongHome
    from forge_memory.index.worker import home_of

    client = QdrantClient(url=os.environ["FORGE_QDRANT_URL"], api_key=Path(os.environ["FORGE_QDRANT_KEY_FILE"]).read_text().strip(),
                          check_compatibility=False)
    name = f"{x.database}__restore"
    with admin(settings, x.database) as live, admin(copy["settings"], x.database) as copied:
        live_store = IndexStore(client, name, home_of(live))
        live_store.make(8)
        try:
            with pytest.raises(WrongHome):
                IndexStore(client, name, home_of(copied)).make(8)
        finally:
            live_store.drop()


def test_after_loading_keys_the_copy_works_and_an_old_pass_can_be_shut_out(copy, x):
    keys.load(copy["settings"], x.database)
    with admin(copy["settings"], x.database) as con:
        con.execute("SELECT count(*) FROM get_pieces(%s, '{1}')", (copy["pass"],))
    # Only the copy gets a new key here; the key file on disk belongs to the original and is left alone.
    with admin(copy["settings"], x.database) as con:
        con.execute("UPDATE pass_key SET secret = gen_random_uuid()::text || gen_random_uuid()::text")
        with pytest.raises(psycopg.Error, match="pass not valid"):
            con.execute("SELECT * FROM get_pieces(%s, '{1}')", (copy["pass"],))


def test_a_damaged_backup_is_noticed(settings, place, copy, tmp_path):
    broken = tmp_path / "broken"
    shutil.copytree(copy["taken"], broken)
    file = broken / "base.tar.gz"
    data = bytearray(file.read_bytes())
    data[len(data) // 2] ^= 0xFF
    file.write_bytes(data)
    with pytest.raises(backup.BackupError, match="damaged"):
        backup.check(place, broken)


def test_an_existing_folder_is_never_overwritten(settings, place, copy, tmp_path):
    (tmp_path / "keep.txt").write_text("mine")
    with pytest.raises(backup.BackupError, match="not empty"):
        backup.restore(settings, place, copy["taken"], tmp_path, PORT + 1)
    assert (tmp_path / "keep.txt").read_text() == "mine"
