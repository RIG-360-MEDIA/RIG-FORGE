"""Tests for forge_monitor.py (gaps F1, F9). Stdlib only: python3 test_forge_monitor.py"""
import hashlib
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import forge_monitor as m  # noqa: E402

AT = datetime(2026, 12, 9, 10, 5, tzinfo=timezone.utc)


def iso(hours_ago: float) -> str:
    return (AT - timedelta(hours=hours_ago)).isoformat()


class JobChecks(unittest.TestCase):
    def test_fresh_ok_job_passes(self):
        self.assertTrue(m.check_job("backup", {"ok": True, "lastSuccess": iso(10)}, 26, AT, "b", "lastSuccess").ok)

    def test_stale_job_fails_even_if_ok(self):
        r = m.check_job("backup", {"ok": True, "lastSuccess": iso(30)}, 26, AT, "b", "lastSuccess")
        self.assertFalse(r.ok)
        self.assertIn("stale", r.msg)

    def test_failed_job_reports_its_error(self):
        r = m.check_job("offbox", {"ok": False, "at": iso(1), "error": "checksum mismatch"}, 26, AT, "off-box")
        self.assertFalse(r.ok)
        self.assertIn("checksum mismatch", r.msg)

    def test_missing_status_fails(self):
        self.assertFalse(m.check_job("pg", None, 26, AT, "db").ok)

    def test_failed_backup_uses_at_when_no_last_success(self):
        r = m.check_job("backup", {"ok": True, "at": iso(1)}, 26, AT, "b", "lastSuccess")
        self.assertTrue(r.ok)


class CopyIsAsOldAsItsData(unittest.TestCase):
    def test_a_fresh_copy_of_an_old_backup_fails(self):
        r = m.check_offbox({"ok": True, "at": iso(13), "stamp": "20261207-204502"}, AT)
        self.assertFalse(r.ok)
        self.assertIn("37.3 h", r.msg)

    def test_last_nights_backup_passes_until_the_next_copy_is_due(self):
        late = datetime(2026, 12, 9, 21, 19, tzinfo=timezone.utc)
        self.assertTrue(m.check_offbox({"ok": True, "at": "2026-12-08T21:41:00+00:00", "stamp": "20261208-204502"}, late).ok)

    def test_a_failed_or_nameless_copy_fails(self):
        self.assertFalse(m.check_offbox({"ok": False, "at": iso(1), "stamp": "20261208-204502"}, AT).ok)
        self.assertFalse(m.check_offbox({"ok": True, "at": iso(1)}, AT).ok)
        self.assertFalse(m.check_offbox(None, AT).ok)


class BackupHoldsWhatPeopleSearch(unittest.TestCase):
    def names(self, *names):
        return {"snapshots": [{"collection": n} for n in names]}

    def test_every_index_named_in_boxes_must_be_there(self):
        must = m.read_json(m.BOXES)["t3"]["mustBackUp"]
        self.assertTrue(must)
        self.assertTrue(m.check_backed_up(self.names(*must, "another")).ok)
        r = m.check_backed_up(self.names(*must[1:]))
        self.assertFalse(r.ok)
        self.assertIn(must[0], r.msg)
        self.assertFalse(m.check_backed_up(None).ok)


class BoxChecks(unittest.TestCase):
    def test_heartbeat(self):
        self.assertTrue(m.check_heartbeat({"at": iso(0.25)}, AT).ok)
        self.assertFalse(m.check_heartbeat({"at": iso(1)}, AT).ok)
        self.assertFalse(m.check_heartbeat(None, AT).ok)

    def test_disk_thresholds(self):
        self.assertTrue(m.disk_result("d", "t3", 89, 113).ok)
        self.assertFalse(m.disk_result("d", "t3", 94, 60).ok)
        low = m.disk_result("d", "t3", 80, 10)
        self.assertFalse(low.ok)
        self.assertEqual(low.severity, "crit")

    def test_services_and_brain(self):
        rs = m.check_services({"services": {"connector": True, "qdrant": False}, "brain": {"configured": True, "ok": False, "code": 502}})
        self.assertEqual([(r.key, r.ok) for r in rs], [("t3_services", False), ("brain", False), ("drift_t3_ops", False)])
        self.assertIn("qdrant", rs[0].msg)

    def test_local_drift(self):
        with tempfile.TemporaryDirectory() as d:
            ops = Path(d)
            (ops / "scripts" / "ops").mkdir(parents=True)
            f = ops / "scripts" / "ops" / "a.sh"
            f.write_text("echo hi\n")
            (ops / "OPS_MANIFEST.sha256").write_text(hashlib.sha256(f.read_bytes()).hexdigest() + "  a.sh\n")
            self.assertTrue(m.check_local_drift(ops).ok)
            f.write_text("echo edited\n")
            self.assertFalse(m.check_local_drift(ops).ok)


class AppChecks(unittest.TestCase):
    def test_search_and_query_log(self):
        rs = m.search_results(200, {"queryLog": {"selfTest": {"ok": True}, "failures": 0}})
        self.assertEqual([(r.key, r.ok) for r in rs], [("search", True), ("query_log", True)])
        bad = m.search_results(503, {"failures": ["query log: write failed"], "queryLog": {"selfTest": {"ok": False, "error": "relation missing"}, "failures": 3, "lastError": {"at": datetime.now(timezone.utc).isoformat(), "message": "x"}}})
        self.assertEqual([(r.key, r.ok) for r in bad], [("search", False), ("query_log", False)])

    def test_unreachable_app(self):
        rs = m.search_results(0, {"error": "URLError"})
        self.assertFalse(rs[0].ok)

    def test_providers_not_deployed_is_skipped(self):
        self.assertEqual(m.provider_results(404, {}), [])
        rs = m.provider_results(200, {"usable": ["brain"], "warnings": ["groq key 2: HTTP 401"]})
        self.assertEqual([(r.key, r.ok) for r in rs], [("providers", True), ("provider_keys", False)])

    def test_recall(self):
        self.assertFalse(m.recall_result(503, {"hits": 3, "of": 6, "missed": ["a"]})[0].ok)


class Alerting(unittest.TestCase):
    def test_alert_on_new_failure_then_quiet_then_realert_then_recover(self):
        fail = [m.Result("backup", False, "backup stale")]
        msgs, st = m.decide(fail, {}, AT)
        self.assertEqual(len(msgs), 1)
        msgs, st = m.decide(fail, st, AT + timedelta(minutes=15))
        self.assertEqual(msgs, [])
        msgs, st = m.decide(fail, st, AT + timedelta(hours=6, minutes=1))
        self.assertEqual(len(msgs), 1)
        self.assertIn("failing since", msgs[0])
        msgs, st = m.decide([m.Result("backup", True, "backup ok")], st, AT + timedelta(hours=7))
        self.assertEqual(msgs, ["✅ recovered: backup ok"])

    def test_ok_from_start_is_silent(self):
        msgs, _ = m.decide([m.Result("x", True, "fine")], {}, AT)
        self.assertEqual(msgs, [])

    def test_warnings_realert_daily(self):
        w = [m.Result("k", False, "key bad", "warn")]
        _, st = m.decide(w, {}, AT)
        msgs, st = m.decide(w, st, AT + timedelta(hours=7))
        self.assertEqual(msgs, [])
        msgs, _ = m.decide(w, st, AT + timedelta(hours=25))
        self.assertEqual(len(msgs), 1)

    def test_digest_once_a_day_at_the_hour(self):
        at = AT.replace(hour=m.DIGEST_HOUR_UTC)
        st = {"checks": {"a": {"ok": True, "msg": "a"}, "b": {"ok": False, "msg": "b broke"}}}
        self.assertIn("1/2 ok", m.digest(st, at))
        self.assertIsNone(m.digest({**st, "lastDigest": at.isoformat()}, at))
        self.assertIsNone(m.digest(st, AT.replace(hour=(m.DIGEST_HOUR_UTC + 1) % 24)))


class AlertFiles(unittest.TestCase):
    """Alert files from the measurement jobs (plan D-13; ST0.11.01 HOW c)."""

    def write(self, d: Path, name: str, body: dict) -> None:
        import json
        (d / f"{name}.json").write_text(json.dumps(body))

    def test_ok_failing_stale_and_unreadable_files(self):
        with tempfile.TemporaryDirectory() as t:
            d = Path(t)
            self.write(d, "AL-11", {"id": "AL-11", "ok": True, "severity": "warn", "msg": "no drop", "at": iso(2), "maxAgeH": 50})
            self.write(d, "AL-24", {"id": "AL-24", "ok": False, "severity": "crit", "msg": "wrong-serve 1", "at": iso(1), "maxAgeH": 26})
            self.write(d, "AL-28", {"id": "AL-28", "ok": True, "severity": "crit", "msg": "clean", "at": iso(30), "maxAgeH": 26})
            (d / "AL-12.json").write_text("{half")
            r = {x.key: x for x in m.check_alert_files(d, AT)}
            self.assertTrue(r["alert_AL-11"].ok)
            self.assertFalse(r["alert_AL-24"].ok)
            self.assertEqual(r["alert_AL-24"].severity, "crit")
            self.assertIn("wrong-serve 1", r["alert_AL-24"].msg)
            self.assertFalse(r["alert_AL-28"].ok, "a stale ok file is a job that stopped reporting")
            self.assertIn("has not reported", r["alert_AL-28"].msg)
            self.assertFalse(r["alert_AL-12"].ok)

    def test_missing_dir_is_no_results(self):
        self.assertEqual(m.check_alert_files(Path("/nonexistent/forge-alerts"), AT), [])

    def test_failing_file_alerts_once_then_recovers(self):
        bad = [m.Result("alert_AL-24", False, "AL-24 wrong-serve", "crit")]
        msgs, st = m.decide(bad, {}, AT)
        self.assertEqual(len(msgs), 1)
        msgs, st = m.decide(bad, st, AT + timedelta(minutes=15))
        self.assertEqual(msgs, [])
        msgs, _ = m.decide([m.Result("alert_AL-24", True, "AL-24 clean", "crit")], st, AT + timedelta(minutes=30))
        self.assertIn("recovered", msgs[0])


class EarlyWarning(unittest.TestCase):
    MARKS = {"warn": 45, "page": 25}

    def test_two_marks(self):
        self.assertTrue(m.disk_result("d", "t3", 95, 50, self.MARKS).ok)
        warn = m.disk_result("d", "t3", 95, 40, self.MARKS)
        page = m.disk_result("d", "t3", 95, 20, self.MARKS)
        self.assertEqual([(warn.ok, warn.severity), (page.ok, page.severity)], [(False, "warn"), (False, "crit")])

    def test_a_disk_that_fills_fast_warns_before_its_mark(self):
        def run(free, days_ago, state):
            r = m.disk_result("disk_t7_root", "t7 root", 80, free, self.MARKS)
            return m.with_trend([r], state, AT - timedelta(days=days_ago))
        results, state = run(300, 4, {})
        self.assertTrue(results[0].ok)
        results, state = run(100, 0, state)
        self.assertFalse(results[0].ok)
        self.assertIn("full in about 2 days", results[0].msg)
        slow, _ = m.with_trend([m.disk_result("disk_t7_root", "t7 root", 80, 290, self.MARKS)], {"diskDays": {"disk_t7_root": {(AT - timedelta(days=4)).date().isoformat(): 300}}}, AT)
        self.assertTrue(slow[0].ok)

    def test_getting_worse_is_told_at_once(self):
        first = m.disk_result("d", "t3", 95, 40, self.MARKS)
        _, state = m.decide([first], {}, AT)
        again, state = m.decide([first], state, AT + timedelta(minutes=15))
        worse, _ = m.decide([m.disk_result("d", "t3", 98, 20, self.MARKS)], state, AT + timedelta(minutes=30))
        self.assertEqual((len(again), len(worse)), (0, 1))

    def test_a_page_of_another_machine(self):
        page = {"at": iso(0.1), "disks": {"root": {"usedPct": 90, "freeGb": 500}}, "services": {"postgres": False},
                "results": {"library_backup": {"at": iso(50), "ok": True}, "library_restore_drill": {"at": iso(5), "ok": True}}}
        got = {r.key: r.ok for r in m.check_page("t7", page, AT)}
        self.assertEqual(got, {"t7_report": True, "disk_t7_root": True, "t7_services": False, "t7_library_backup": False, "t7_library_restore_drill": True})
        self.assertFalse(m.check_page("t7", None, AT)[0].ok)
        self.assertTrue(m.check_page("laptop", {"at": iso(30), "disks": {}}, AT)[0].ok)

    def test_a_retired_check_leaves_the_state(self):
        _, state = m.decide([], {"checks": {"drill_local": {"ok": False}, "backup": {"ok": True}}}, AT)
        self.assertEqual(list(state["checks"]), ["backup"])


class MediaBackup(unittest.TestCase):
    def test_missing_setting_is_a_warning(self):
        r = m.check_media_backup(None, False, AT)
        self.assertEqual((r.ok, r.severity), (False, "warn"))
        self.assertIn("MEDIA_BACKUP_SECRET", r.msg)

    def test_no_good_run_or_an_old_one_is_critical(self):
        for data in (None, {"ok": False, "error": "HTTP 401"}, {"ok": True, "lastSuccess": iso(31)}):
            r = m.check_media_backup(data, True, AT)
            self.assertEqual((r.ok, r.severity), (False, "crit"), data)

    def test_a_good_run_within_30_hours_passes(self):
        r = m.check_media_backup({"ok": True, "lastSuccess": iso(29), "files": 12}, True, AT)
        self.assertTrue(r.ok, r.msg)
        self.assertIn("12", r.msg)

    def test_a_failed_run_after_a_good_one_is_a_warning(self):
        r = m.check_media_backup({"ok": False, "lastSuccess": iso(2), "error": "list much smaller"}, True, AT)
        self.assertEqual((r.ok, r.severity), (False, "warn"))
        self.assertIn("list much smaller", r.msg)

    def test_copies_that_do_not_unlock_are_critical(self):
        r = m.check_media_backup({"ok": True, "lastSuccess": iso(2), "check": {"ok": False, "bad": 3, "checked": 20}}, True, AT)
        self.assertEqual((r.ok, r.severity), (False, "crit"))


if __name__ == "__main__":
    unittest.main()
