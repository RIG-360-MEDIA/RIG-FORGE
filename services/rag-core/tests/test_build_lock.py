"""Build lock helper (plan ST0.02.04 HOW c, red-team RT-P0A-14a). No database: the
psql runner is replaced by a recorder. Run: python -m unittest discover -s tests"""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from rag_core import build_lock  # noqa: E402


class Recorder:
    def __init__(self):
        self.calls = []

    def __call__(self, sql, params, env):
        self.calls.append((sql, dict(params), env))


class PgEnv(unittest.TestCase):
    def test_url_split_into_libpq_env_password_never_on_argv(self):
        env = build_lock.pg_env("postgresql://forge_builder:p%40ss@db.example:6543/postgres?sslmode=require")
        self.assertEqual(env["PGHOST"], "db.example")
        self.assertEqual(env["PGPORT"], "6543")
        self.assertEqual(env["PGUSER"], "forge_builder")
        self.assertEqual(env["PGPASSWORD"], "p@ss")
        self.assertEqual(env["PGDATABASE"], "postgres")
        self.assertEqual(env["PGSSLMODE"], "require")

    def test_bad_scheme_refused(self):
        with self.assertRaises(ValueError):
            build_lock.pg_env("mysql://x@y/z")


class Hold(unittest.TestCase):
    def test_take_heartbeat_release_in_order_with_bound_params(self):
        rec = Recorder()
        with build_lock.BuildLock("postgresql://u:p@h/d", kind="hybrid-build dev_x", holder="t3", runner=rec, heartbeat_s=0) as lock:
            lock.beat()
        sqls = [c[0] for c in rec.calls]
        self.assertIn("INSERT INTO public.\"ForgeBuildLock\"", sqls[0])
        self.assertIn("heartbeatAt", sqls[1])
        self.assertIn("releasedAt", sqls[-1])
        for _, params, _ in rec.calls:
            self.assertEqual(params["id"], lock.id)
        self.assertNotIn("hybrid-build", sqls[0])  # values go as psql variables, never spliced into SQL

    def test_released_when_the_build_fails(self):
        rec = Recorder()
        with self.assertRaises(RuntimeError):
            with build_lock.BuildLock("postgresql://u:p@h/d", kind="k", holder="t3", runner=rec, heartbeat_s=0):
                raise RuntimeError("build failed")
        self.assertIn("releasedAt", rec.calls[-1][0])

    def test_no_url_means_no_lock_and_a_warning(self):
        rec = Recorder()
        with build_lock.hold(kind="k", url="", runner=rec) as lock:
            self.assertIsNone(lock)
        self.assertEqual(rec.calls, [])


if __name__ == "__main__":
    unittest.main()
