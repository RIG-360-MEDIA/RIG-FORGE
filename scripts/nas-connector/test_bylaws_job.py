"""Gap F10: python test_bylaws_job.py. One queued run at a time, status as
Forge shows it, an interrupted run is reported and resumed, and the bylaws
folders are found where lib/nas/bylaws-crawl.ts finds them."""
import os
import sys
import tempfile
import time
import unittest
from types import SimpleNamespace as NS

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
TMP = tempfile.mkdtemp(prefix="bylaws-job-test-")
os.environ["BYLAWS_JOB_DB"] = os.path.join(TMP, "bylaws.db")
import bylaws_job as bj  # noqa: E402


class FakeConn:
    def __init__(self, tree):
        self.tree = tree

    def listPath(self, share, p):
        return [NS(filename=n, isDirectory=True) for n in self.tree.get(p, [])] + [NS(filename=".", isDirectory=True)]


class Runs(unittest.TestCase):
    def setUp(self):
        self.c = bj.open_db()
        self.c.execute("DELETE FROM runs")
        self.c.commit()

    def tearDown(self):
        self.c.close()

    def test_one_active_run(self):
        rid, started = bj.request(self.c)
        self.assertTrue(started)
        self.assertEqual(bj.request(self.c), (rid, False))
        self.assertEqual(bj.view(self.c, rid)["status"], "requested")
        self.c.execute("UPDATE runs SET status='DONE', finished_at=?", (time.time(),))
        self.c.commit()
        rid2, started2 = bj.request(self.c)
        self.assertTrue(started2)
        self.assertNotEqual(rid, rid2)
        self.assertEqual(bj.view(self.c)["runId"], rid2)  # latest by default

    def test_stale_running_shows_interrupted(self):
        rid, _ = bj.request(self.c)
        self.c.execute("UPDATE runs SET status='RUNNING', started_at=?, heartbeat_at=?", (time.time() - 4000, time.time() - 3600))
        self.c.commit()
        v = bj.view(self.c, rid)
        self.assertEqual(v["status"], "interrupted")
        self.assertIn("automatically", v["resumes"])
        self.assertEqual(bj.active_run(self.c)[0], rid)  # still picked up by the next runner

    def test_unknown_run(self):
        self.assertIsNone(bj.view(self.c, "nope"))


class Roots(unittest.TestCase):
    def test_share_root_and_trijya_projects(self):
        conn = FakeConn({
            "/": ["utility data", "Trijya Projects", "01 ARCHITECTURE"],
            "/utility data": ["By_Laws", "Resumes"],
            "/Trijya Projects": ["Utility_Data"],
            "/Trijya Projects/Utility_Data": ["Bye-Laws"],
            "/01 ARCHITECTURE": ["utility data"],
        })
        self.assertEqual(bj.find_bylaws_roots(conn, "s"),
                         ["/utility data/By_Laws", "/Trijya Projects/Utility_Data/Bye-Laws"])

    def test_none(self):
        self.assertEqual(bj.find_bylaws_roots(FakeConn({"/": ["x"]}), "s"), [])


class SyncPause(unittest.TestCase):
    """S1.08 / waiver M-15: BYLAWS_SYNC_PAUSED stops the box writer, with the reason logged."""

    def test_grammar(self):
        self.assertEqual(bj.sync_paused({}), None)
        self.assertEqual(bj.sync_paused({"BYLAWS_SYNC_PAUSED": "0"}), None)
        self.assertEqual(bj.sync_paused({"BYLAWS_SYNC_PAUSED": " False "}), None)
        self.assertIn("BYLAWS_SYNC_PAUSED", bj.sync_paused({"BYLAWS_SYNC_PAUSED": "1"}))
        self.assertIn("hybrid", bj.sync_paused({"BYLAWS_SYNC_PAUSED": "true", "BYLAWS_SYNC_PAUSED_REASON": "alias on hybrid"}))
        self.assertIn("not in the flag grammar", bj.sync_paused({"BYLAWS_SYNC_PAUSED": "yes"}))  # fail safe: a typo pauses

    def test_run_skips_while_paused_before_touching_the_index(self):
        saved = os.environ.get("BYLAWS_SYNC_PAUSED")
        os.environ["BYLAWS_SYNC_PAUSED"] = "1"
        called = []
        real = bj._configure_indexer
        bj._configure_indexer = lambda: called.append(1)
        try:
            out = []
            real_print = bj._log_pause
            bj._log_pause = lambda reason: out.append(reason)
            try:
                self.assertIsNone(bj.run())
            finally:
                bj._log_pause = real_print
        finally:
            bj._configure_indexer = real
            if saved is None:
                os.environ.pop("BYLAWS_SYNC_PAUSED", None)
            else:
                os.environ["BYLAWS_SYNC_PAUSED"] = saved
        self.assertEqual(called, [], "the indexer (Qdrant writes) must not be set up while paused")
        self.assertEqual(len(out), 1)


if __name__ == "__main__":
    unittest.main()
