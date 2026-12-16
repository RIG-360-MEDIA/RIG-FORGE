"""Gaps A13, C7, E5, E9 end to end in the indexer, without a NAS or Qdrant:
python test_indexer_flow.py. The connector module is replaced by a stub;
Qdrant and the embedder by fakes that record what the indexer asked for."""
import json
import os
import re
import sys
import tempfile
import types
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
TMP = tempfile.mkdtemp(prefix="nas-indexer-test-")
os.environ["NAS_INDEXER_DB"] = os.path.join(TMP, "state.db")
os.environ["NAS_INDEXER_STATUS"] = os.path.join(TMP, "status.json")
os.environ["NAS_INDEXER_ALLOW_MASS_REMOVE"] = os.path.join(TMP, "ALLOW_MASS_REMOVE")
os.environ["NAS_INDEXER_EXTRA_COLLECTIONS"] = "next_version"
os.environ["NAS_INDEXER_PDF_PASSWORDS_FILE"] = os.path.join(TMP, "none.txt")

stub = types.ModuleType("connector")
stub.SERVERS = {"WD": {}, "NAS2": {}}
stub.DENY_DIR = re.compile(r"(?i)^(\$recycle\.bin|#recycle)$")
stub._readable = lambda t: bool(t and t.strip())
stub.UNREADABLE_DOC_SHARE = 0.5
stub._HAVE_OCR = False
sys.modules["connector"] = stub

import nas_indexer as ni  # noqa: E402
import file_rescue  # noqa: E402

TEXT_A = ("Building bylaws: the minimum setback on a 12 m road is 3 m for plots above 500 sq m. " * 4).strip()
TEXT_B = ("Fire safety: two staircases are required above 15 m building height in all occupancies. " * 4).strip()


class FakeQdrant:
    def __init__(self):
        self.points = {}  # (collection, server, path) -> {chunkIndex: payload}
        self.calls = []

    def __call__(self, method, path, body=None):
        self.calls.append((method, path))
        m = re.match(r"/collections/([^/?]+)(/.*)?", path)
        coll, rest = m.group(1), (m.group(2) or "")
        if method == "GET" and rest == "":  # the writer guard reads the collection config: a dense-only one
            return {"result": {"config": {"params": {"vectors": {"size": 1024, "distance": "Cosine"}}}}}
        if rest.startswith("/points?"):
            for p in body["points"]:
                pl = p["payload"]
                self.points.setdefault((coll, pl["server"], pl["path"]), {})[pl["chunkIndex"]] = dict(pl)
            return {}
        must = {x["key"]: x for x in body["filter"]["must"]}
        key = (coll, must["server"]["match"]["value"], must["path"]["match"]["value"])
        if rest.startswith("/points/delete"):
            gte = must.get("chunkIndex", {}).get("range", {}).get("gte", 0)
            pts = self.points.get(key, {})
            for i in [i for i in pts if i >= gte]:
                del pts[i]
            return {}
        if rest.startswith("/points/payload"):
            for pl in self.points.get(key, {}).values():
                pl.update(body["payload"])
            return {}
        raise AssertionError(f"unexpected call {method} {path}")

    def count(self, server, path, coll="nas_documents_e5"):
        return len(self.points.get((coll, server, path), {}))


class Flow(unittest.TestCase):
    def setUp(self):
        for f in os.listdir(TMP):
            os.remove(os.path.join(TMP, f))
        self.q = FakeQdrant()
        ni.qdrant = self.q
        ni.embed = lambda texts: [[0.0] * ni.DIM for _ in texts]
        self.files = {}  # (server, path) -> text | Exception | (text, flags)
        ni.extract = self.fake_extract
        ni.deletes.MAX_REMOVE_MIN, ni.deletes.MAX_REMOVE_SHARE = 200, 0.05
        self.c = ni.db()

    def tearDown(self):
        self.c.close()

    def fake_extract(self, server, path, ext):
        v = self.files[(server, path)]
        if isinstance(v, Exception):
            raise v
        if isinstance(v, tuple):
            return v[0], None, v[1]
        return v, None, None

    def add(self, server, path, text, size=1000, walk=1):
        self.files[(server, path)] = text
        self.c.execute("INSERT OR REPLACE INTO files (server, path, size, mtime, status, seen_walk) VALUES (?,?,?,1,'PENDING',?)",
                       (server, path, size, walk))
        self.c.commit()

    def status(self, server, path):
        r = self.c.execute("SELECT status, canonical_server, canonical_path, error, flags FROM files WHERE server=? AND path=?",
                           (server, path)).fetchone()
        return r

    def index(self, server, path, size=1000):
        return ni.index_one(self.c, server, path, size)

    # ── C7 duplicates ──
    def test_second_copy_is_duplicate_with_copies_payload(self):
        self.add("WD", "/a/report.pdf", TEXT_A)
        self.add("NAS2", "/backup/report.pdf", TEXT_A)
        self.assertRegex(self.index("WD", "/a/report.pdf"), r"passages")
        self.assertIn("duplicate of WD:/a/report.pdf", self.index("NAS2", "/backup/report.pdf"))
        self.assertEqual(self.status("NAS2", "/backup/report.pdf")[:3], ("DUPLICATE", "WD", "/a/report.pdf"))
        self.assertEqual(self.q.count("NAS2", "/backup/report.pdf"), 0)
        pl = next(iter(self.q.points[("nas_documents_e5", "WD", "/a/report.pdf")].values()))
        self.assertEqual(pl["copies"], [{"server": "NAS2", "path": "/backup/report.pdf"}])
        self.assertEqual(pl["copyCount"], 1)
        # Re-reading the duplicate with the same text keeps it a duplicate.
        self.assertEqual(self.index("NAS2", "/backup/report.pdf"), "unchanged")
        self.assertEqual(self.status("NAS2", "/backup/report.pdf")[0], "DUPLICATE")

    def test_changed_canonical_requeues_copies(self):
        self.add("WD", "/a/r.pdf", TEXT_A)
        self.add("WD", "/b/r.pdf", TEXT_A)
        self.index("WD", "/a/r.pdf"); self.index("WD", "/b/r.pdf")
        self.files[("WD", "/a/r.pdf")] = TEXT_B
        self.assertIn("1 copies re-queued", self.index("WD", "/a/r.pdf"))
        self.assertEqual(self.status("WD", "/b/r.pdf")[0], "PENDING")
        self.assertRegex(self.index("WD", "/b/r.pdf"), r"passages")
        self.assertGreater(self.q.count("WD", "/b/r.pdf"), 0)

    def test_dedupe_existing_plan_and_apply(self):
        ni.DEDUPE = False
        try:
            for p in ("/a/x.pdf", "/b/x.pdf", "/c/x.pdf"):
                self.add("WD", p, TEXT_A)
                self.index("WD", p)
        finally:
            ni.DEDUPE = True
        plan = ni.dedupe_existing(self.c, apply=False)
        self.assertEqual((plan["groups"], plan["copies"]), (1, 2))
        self.assertEqual(self.q.count("WD", "/b/x.pdf"), 1)  # plan changes nothing
        done = ni.dedupe_existing(self.c, apply=True)
        self.assertEqual((done["collapsed"], done["errors"]), (2, 0))
        self.assertEqual(self.q.count("WD", "/b/x.pdf") + self.q.count("WD", "/c/x.pdf"), 0)
        self.assertEqual(self.q.count("WD", "/a/x.pdf"), 1)
        self.assertEqual(ni.dedupe_existing(self.c, apply=False)["groups"], 0)

    # ── A13 deletes ──
    def test_complete_walk_tombstones_and_promotes_a_copy(self):
        self.add("WD", "/a/r.pdf", TEXT_A)
        self.add("WD", "/b/r.pdf", TEXT_A)
        self.add("WD", "/keep.pdf", TEXT_B)
        for p in ("/a/r.pdf", "/b/r.pdf", "/keep.pdf"):
            self.index("WD", p)
        self.q.points[("next_version", "WD", "/a/r.pdf")] = {0: {}}
        # Walk 2 sees only the copy and keep.pdf: /a/r.pdf was deleted.
        self.c.execute("UPDATE files SET seen_walk=2 WHERE path IN ('/b/r.pdf', '/keep.pdf')")
        ni.deletes.MAX_REMOVE_MIN = 0
        ni.deletes.MAX_REMOVE_SHARE = 0.5
        removed = ni.remove_missing(self.c, "WD", 2)
        self.assertEqual(removed, 1)
        self.assertEqual(self.q.count("WD", "/a/r.pdf"), 0)
        self.assertEqual(self.q.count("WD", "/a/r.pdf", "next_version"), 0)  # every collection
        self.assertIsNone(self.status("WD", "/a/r.pdf"))
        t = self.c.execute("SELECT server, path, chunks FROM tombstones").fetchall()
        self.assertEqual(t, [("WD", "/a/r.pdf", 1)])
        self.assertEqual(self.status("WD", "/b/r.pdf")[0], "PENDING")  # the copy takes over
        self.assertRegex(self.index("WD", "/b/r.pdf"), r"passages")
        self.assertEqual(ni.deletes.since(self.c, 0)[0]["path"], "/a/r.pdf")

    def test_mass_removal_is_held(self):
        for i in range(10):
            self.add("WD", f"/f{i}.txt", TEXT_A + str(i))
            self.index("WD", f"/f{i}.txt")
        ni.deletes.MAX_REMOVE_MIN = 2
        ni.deletes.MAX_REMOVE_SHARE = 0.05
        self.assertEqual(ni.remove_missing(self.c, "WD", 5), 0)  # a share that came back empty
        self.assertEqual(self.c.execute("SELECT count(*) FROM files").fetchone()[0], 10)
        self.assertIn("held", ni.meta_get(self.c, "removal_held:WD"))
        open(os.environ["NAS_INDEXER_ALLOW_MASS_REMOVE"], "w").close()
        self.assertEqual(ni.remove_missing(self.c, "WD", 5), 10)
        self.assertEqual(ni.meta_get(self.c, "removal_held:WD"), "")
        self.assertFalse(os.path.exists(os.environ["NAS_INDEXER_ALLOW_MASS_REMOVE"]))  # consumed

    def test_walk_survives_a_broken_smb_session(self):
        from types import SimpleNamespace as NS
        tree = {"/": [("a", True), ("b", True)], "/a": [("x.pdf", False)], "/b": [("y.pdf", False)]}
        made = []

        class Conn:
            def __init__(self):
                self.broken = not made  # the first session dies after one listing
                self.calls = 0
                made.append(self)

            def listPath(self, share, p):
                self.calls += 1
                if self.broken and self.calls > 1:
                    raise RuntimeError("Invalid protocol header for Direct TCP session message")
                return [NS(filename=n, isDirectory=d, file_size=10, last_write_time=1) for n, d in tree[p]]

            def close(self):
                pass

        ni.connector._connect = lambda server: (Conn(), "share")
        found, complete = ni.walk("WD")
        self.assertTrue(complete)
        self.assertEqual(sorted(found), ["/a/x.pdf", "/b/y.pdf"])
        self.assertEqual(len(made), 2)  # one reconnect

        ni.WALK_MAX_RECONNECTS = 0
        made.clear()
        try:
            _, complete = ni.walk("WD")
        finally:
            ni.WALK_MAX_RECONNECTS = 50
        self.assertFalse(complete)  # no reconnects allowed: incomplete, so nothing is removed

    # ── E5 retry classes ──
    def test_skip_is_terminal_and_prunes(self):
        self.add("WD", "/enc.pdf", TEXT_A)
        self.index("WD", "/enc.pdf")
        self.files[("WD", "/enc.pdf")] = file_rescue.Skip("encrypted PDF: needs a password")
        self.assertIn("skipped", self.index("WD", "/enc.pdf"))
        st = self.status("WD", "/enc.pdf")
        self.assertEqual(st[0], "SKIPPED")
        self.assertIn("password", st[3])
        self.assertEqual(self.q.count("WD", "/enc.pdf"), 0)

    def test_old_word_files_are_walked(self):
        # Gap E5: .doc files are queued (they are read via LibreOffice).
        self.assertIn("doc", ni.EXTS)
        self.assertIn("xls", ni.EXTS)

    def test_oversize_non_pdf_skipped_with_reason(self):
        self.add("WD", "/huge.xlsx", TEXT_A, size=400 * 1048576)
        self.assertIn("skipped", self.index("WD", "/huge.xlsx", size=400 * 1048576))
        self.assertIn("over the", self.status("WD", "/huge.xlsx")[3])

    def test_gave_up_requeued_once(self):
        self.add("WD", "/old.pdf", TEXT_A)
        self.c.execute("UPDATE files SET status='GAVE_UP', attempts=4, error='AttributeError: OCR_ZOOM'")
        self.assertEqual(ni.requeue_gave_up_once(self.c), 1)
        self.assertEqual(ni.requeue_gave_up_once(self.c), 0)  # once per generation
        self.files[("WD", "/old.pdf")] = RuntimeError("still broken")
        self.index("WD", "/old.pdf")
        self.assertEqual(self.status("WD", "/old.pdf")[0], "GAVE_UP")  # one new failure gives up again

    # ── E9 hidden content ──
    def test_hidden_content_flag_in_state_and_payload(self):
        self.add("WD", "/memo.docx", (TEXT_A, "hidden_text:1,tracked_deletion:2"))
        self.assertIn("hidden content removed", self.index("WD", "/memo.docx"))
        self.assertEqual(self.status("WD", "/memo.docx")[4], "hidden_text:1,tracked_deletion:2")
        pl = next(iter(self.q.points[("nas_documents_e5", "WD", "/memo.docx")].values()))
        self.assertEqual(pl["contentFlags"], "hidden_text:1,tracked_deletion:2")

    def test_status_file_counts(self):
        self.add("WD", "/a.pdf", TEXT_A); self.add("WD", "/b.pdf", TEXT_A)
        self.index("WD", "/a.pdf"); self.index("WD", "/b.pdf")
        ni.write_status(self.c)
        with open(os.environ["NAS_INDEXER_STATUS"]) as f:
            s = json.load(f)
        self.assertEqual(s["duplicates"], {"duplicate_files": 1, "canonical_with_copies": 1})
        self.assertIn("tombstones", s)


if __name__ == "__main__":
    unittest.main()
