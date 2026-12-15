"""Near duplicates (9 Dec 2026): the BIS model regulations are in the library
once per state with identical text and a different cover; only one is read."""
import sqlite3

from forge_ingest import near_dup as N

BODY = [f"Clause {i}. The floor area ratio for plots in zone {i} shall be as per table {i}. " * 4 for i in range(40)]


def registry():
    db = sqlite3.connect(":memory:", isolation_level=None)
    db.execute("CREATE TABLE files (server TEXT, path TEXT, sha256 TEXT, status TEXT, chunks INTEGER, error TEXT, updated REAL)")
    return db, N.Registry(db)


def test_short_pages_are_ignored():
    assert N.fingerprints(["cover", "", "x" * 50]) == []
    assert len(N.fingerprints(BODY)) == 40


def test_same_text_new_cover_is_a_near_duplicate():
    db, reg = registry()
    a = N.fingerprints(["Government of Maharashtra cover page " * 10] + BODY)
    b = N.fingerprints(["Government of Mizoram cover page " * 10] + BODY)
    assert reg.claim_or_match("WD", "/bis/maharashtra.pdf", a) is None      # first copy: read it
    assert reg.claim_or_match("WD", "/bis/mizoram.pdf", b) == ("WD", "/bis/maharashtra.pdf")


def test_a_copy_being_read_by_another_shard_counts():
    db, reg = registry()
    reg.claim_or_match("WD", "/a.pdf", N.fingerprints(BODY))             # status 'started'
    assert reg.claim_or_match("WD", "/b.pdf", N.fingerprints(BODY + ["annex " * 60])) == ("WD", "/a.pdf")


def test_different_documents_are_not_matched():
    db, reg = registry()
    other = [f"Section {i}: parking shall be one ECS per {i} units of floor area, subject to note {i}. " * 4 for i in range(40)]
    assert reg.claim_or_match("WD", "/a.pdf", N.fingerprints(BODY)) is None
    assert reg.claim_or_match("WD", "/c.pdf", N.fingerprints(other)) is None
    # Half the pages shared (an amended edition) is not a copy.
    assert reg.claim_or_match("WD", "/d.pdf", N.fingerprints(BODY[:20] + other[:20])) is None


def test_failed_original_frees_its_copies():
    db, reg = registry()
    reg.claim_or_match("WD", "/a.pdf", N.fingerprints(BODY))
    reg.finish("WD", "/a.pdf", "failed")
    assert reg.claim_or_match("WD", "/b.pdf", N.fingerprints(BODY)) is None


def test_canonical_done():
    db, reg = registry()
    db.execute("INSERT INTO files VALUES ('WD','/a.pdf','x','done',3,NULL,0)")
    assert reg.canonical_done("WD:/a.pdf") is True
    assert reg.canonical_done("WD:/missing.pdf") is False


def test_tiny_documents_are_never_near_duplicates():
    db, reg = registry()
    few = BODY[:3]
    assert reg.claim_or_match("WD", "/a.pdf", N.fingerprints(few)) is None
    assert reg.claim_or_match("WD", "/b.pdf", N.fingerprints(few)) is None
