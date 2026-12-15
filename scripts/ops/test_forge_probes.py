"""Tests for forge_probes.py and forge_alert_rules.py (plan ST7.02.01, ST7.02.02;
T7-F2, T7-M2, T7-M4, T7-T2, RT3-20). Stdlib only: python3 test_forge_probes.py"""
import hashlib
import hmac
import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import forge_alert_rules as rules  # noqa: E402
import forge_monitor as mon  # noqa: E402
import forge_probes as p  # noqa: E402

AT = datetime(2026, 12, 16, 10, 7, tzinfo=timezone.utc)


class Rotation(unittest.TestCase):
    def test_bylaws_answer_covers_12_questions_every_12_hours(self):
        qs = [{"id": f"b{i}"} for i in range(12)]
        start = datetime(2026, 12, 16, 0, 0, tzinfo=timezone.utc)
        seen = [p.question_for_slot("bylaws-answer", qs, start + timedelta(hours=h))["id"] for h in range(12)]
        self.assertEqual(sorted(seen), sorted(q["id"] for q in qs))

    def test_nas_answer_covers_8_every_8_hours_at_half_past(self):
        qs = [{"id": f"n{i}"} for i in range(8)]
        slot = p.slot_start("nas-answer", AT)
        self.assertEqual((slot.hour, slot.minute), (9, 30))
        seen = {p.question_for_slot("nas-answer", qs, slot + timedelta(hours=h))["id"] for h in range(8)}
        self.assertEqual(len(seen), 8)

    def test_search_streams_cover_4_every_20_minutes(self):
        qs = [{"id": f"s{i}"} for i in range(4)]
        slot = p.slot_start("bylaws-search", AT)
        self.assertEqual(slot.minute, 5)
        seen = {p.question_for_slot("bylaws-search", qs, slot + timedelta(minutes=5 * k))["id"] for k in range(4)}
        self.assertEqual(len(seen), 4)

    def test_14_days_of_scheduled_slots(self):
        start = datetime(2026, 12, 1, tzinfo=timezone.utc)
        end = start + timedelta(days=14)
        self.assertEqual(len(p.scheduled_slots("bylaws-search", start, end)), 4032)
        self.assertEqual(len(p.scheduled_slots("bylaws-answer", start, end)), 336)
        self.assertEqual(len(p.scheduled_slots("nas-answer", start, end)), 336)
        self.assertEqual(len(p.scheduled_slots("bylaws-chat", start, end)), 4 * 14)


class Signing(unittest.TestCase):
    def test_signature_is_hmac_of_run_ts_bodyhash_nonce(self):
        body = b'{"query":"far"}'
        h = p.eval_headers("k", "run1", body, ts=1700000000, nonce="n1")
        msg = f"run1|1700000000|{hashlib.sha256(body).hexdigest()}|n1".encode()
        self.assertEqual(h["x-forge-eval-sig"], hmac.new(b"k", msg, hashlib.sha256).hexdigest())
        self.assertNotEqual(p.eval_headers("k", "run1", body)["x-forge-eval-nonce"], p.eval_headers("k", "run1", body)["x-forge-eval-nonce"])


def ndjson(*frames):
    return "\n".join(json.dumps(f) for f in frames)


class Checks(unittest.TestCase):
    def test_answer_with_expected_figure_passes(self):
        raw = ndjson({"type": "matches"}, {"type": "text", "delta": "The FAR is 1:1.75 for "}, {"type": "text", "delta": "this plot."}, {"type": "done"})
        self.assertEqual(p.classify_answer(p.parse_ndjson(raw), "1.75")[:2], (True, "ok"))

    def test_200_with_the_wrong_figure_is_a_failure(self):
        raw = ndjson({"type": "text", "delta": "FAR 2.0"}, {"type": "done"})
        self.assertEqual(p.classify_answer(p.parse_ndjson(raw), "1.75")[1], "wrong-figure")

    def test_shelf_or_cache_served_is_a_probe_defect(self):
        raw = ndjson({"type": "shelf"}, {"type": "text", "delta": "FAR 1.75"})
        self.assertEqual(p.classify_answer(p.parse_ndjson(raw), "1.75")[1], "shelf-or-cache")

    def test_sources_only_is_degraded(self):
        raw = ndjson({"type": "notfound"}, {"type": "sources", "sources": [{"fileName": "x.pdf"}]})
        self.assertEqual(p.classify_answer(p.parse_ndjson(raw), "1.75")[1], "degraded")

    def test_hindi_digits_count(self):
        self.assertTrue(p.figure_present("एफएआर १.७५ है", "1.75"))

    def test_search_expected_doc_in_top_5(self):
        body = {"success": True, "data": {"matches": [{"fileName": f"d{i}.pdf"} for i in range(6)]}}
        self.assertTrue(p.classify_search(body, "d4.pdf")[0])
        self.assertEqual(p.classify_search(body, "d5.pdf")[1], "wrong-doc")

    def test_http_classes(self):
        self.assertEqual([p.http_class(c) for c in (-1, 0, 401, 503, 404, 200)], ["timeout", "unreachable", "auth", "http5xx", "http", None])

    def test_cold_start_retry_once(self):
        calls = iter([(503, ""), (200, "ok")])
        code, raw = p.with_cold_start_retry(lambda: next(calls), sleep=lambda s: None)
        self.assertEqual((code, raw), (200, "ok"))
        calls = iter([(401, ""), (200, "ok")])
        self.assertEqual(p.with_cold_start_retry(lambda: next(calls), sleep=lambda s: None)[0], 401, "auth is never retried")


class FakeHttp:
    def __init__(self, replies):
        self.replies, self.sent = list(replies), []

    def post(self, route, payload):
        self.sent.append((route, payload))
        return self.replies.pop(0)


class Chat(unittest.TestCase):
    q = {"id": "b1", "chatTurn1": "FAR for a residential plot?", "chatTurn2": "Uttarakhand, 200 sq m", "expectFigure": "1.75"}

    def test_two_turn_clarify_passes(self):
        h = FakeHttp([(200, ndjson({"type": "text", "delta": "Which state and plot area?"}, {"type": "done", "conversationId": "c1"})),
                      (200, ndjson({"type": "text", "delta": "FAR 1.75"}, {"type": "done", "conversationId": "c1"}))])
        ok, cls, _, _ = p.run_probe("bylaws-chat", self.q, h, sleep=lambda s: None)
        self.assertTrue(ok, cls)
        self.assertEqual(h.sent[1][1]["conversationId"], "c1")

    def test_chat_failure_is_reported_as_chat_route_even_if_bylaws_tab_passes(self):
        h = FakeHttp([(500, ""), (500, "")])
        ok, cls, _, _ = p.run_probe("bylaws-chat", self.q, h, sleep=lambda s: None)
        self.assertFalse(ok)
        self.assertEqual(cls, "chat-route")


def row(stream, slot, ok, recorded=None):
    return {"slot": slot.isoformat(), "stream": stream, "ok": "1" if ok else "0", "cls": "ok" if ok else "timeout",
            "recordedAt": (recorded or slot + timedelta(seconds=20)).isoformat()}


class Availability(unittest.TestCase):
    def test_unrecorded_slot_is_a_failure_unless_excused(self):
        start = datetime(2026, 12, 16, 0, 0, tzinfo=timezone.utc)
        end = start + timedelta(hours=10)
        rows = [row("bylaws-answer", start + timedelta(hours=h), True) for h in range(10) if h != 3]
        a = p.availability(rows, "bylaws-answer", start, end)
        self.assertEqual((a["scheduled"], a["recorded"], a["ok"]), (10, 9, 9))
        self.assertFalse(a["measured"], "9 of 10 recorded < 99%")
        b = p.availability(rows, "bylaws-answer", start, end, {(start + timedelta(hours=3)).isoformat()})
        self.assertEqual(b["ok"], 10)

    def test_wilson_example_from_the_plan(self):
        _, lo, _ = p.wilson(333, 336)
        self.assertAlmostEqual(lo, 0.974, places=3)


class AlertRules(unittest.TestCase):
    th = rules.load_thresholds()

    def test_thresholds_come_from_alerts_md(self):
        self.assertEqual(self.th["disk"], {"warnPct": 85, "pagePct": 92})
        self.assertEqual(self.th["probes"]["streams"]["bylaws-answer"]["alert"], "AL-01")

    def test_two_consecutive_failures_fire_one_does_not(self):
        cfg = self.th["probes"]["streams"]["bylaws-search"]
        base = p.slot_start("bylaws-search", AT)
        one = [row("bylaws-search", base - timedelta(minutes=10), True), row("bylaws-search", base - timedelta(minutes=5), True), row("bylaws-search", base, False)]
        self.assertTrue(rules.stream_alert(one, "bylaws-search", cfg, AT, 0.99)[0])
        two = one[:-2] + [row("bylaws-search", base - timedelta(minutes=5), False), row("bylaws-search", base, False)]
        self.assertFalse(rules.stream_alert(two, "bylaws-search", cfg, AT, 0.99)[0])

    def test_24h_availability_floor(self):
        cfg = self.th["probes"]["streams"]["bylaws-answer"]
        start = p.slot_start("bylaws-answer", AT) - timedelta(hours=24)
        rows = [row("bylaws-answer", start + timedelta(hours=h), h != 5) for h in range(24)]
        ok, msg = rules.stream_alert(rows, "bylaws-answer", cfg, AT, 0.99)
        self.assertFalse(ok)
        self.assertIn("availability", msg)

    def test_monitoring_down_after_30_min(self):
        self.assertTrue(rules.monitoring_down([row("nas-search", AT - timedelta(minutes=29), True, AT - timedelta(minutes=29))], AT, 30)[0])
        self.assertFalse(rules.monitoring_down([row("nas-search", AT - timedelta(minutes=31), True, AT - timedelta(minutes=31))], AT, 30)[0])

    def test_disk_boundaries(self):
        self.assertTrue(rules.disk_alert({"a": 84.9}, 85, 92)[0])
        self.assertTrue(rules.disk_alert({"a": 85.0}, 85, 92)[0])
        self.assertEqual(rules.disk_alert({"a": 85.1}, 85, 92)[:2], (False, "warn"))
        self.assertEqual(rules.disk_alert({"a": 92.0}, 85, 92)[:2], (False, "warn"))
        self.assertEqual(rules.disk_alert({"a": 92.1}, 85, 92)[:2], (False, "crit"))

    def test_backup_older_than_26h_alerts(self):
        self.assertTrue(rules.backup_age("pg", {"ok": True, "lastSuccess": (AT - timedelta(hours=25)).isoformat()}, "lastSuccess", 26, AT)[0])
        self.assertFalse(rules.backup_age("pg", {"ok": True, "lastSuccess": (AT - timedelta(hours=27)).isoformat()}, "lastSuccess", 26, AT)[0])
        self.assertFalse(rules.backup_age("r2", None, "lastSuccess", 50, AT)[0])


class Fallback(unittest.TestCase):
    def test_issue_only_after_2h_undelivered_and_once_a_day(self):
        st = {"outbox": ["x"], "outboxSince": (AT - timedelta(hours=1)).isoformat()}
        self.assertFalse(mon.fallback_due(st, AT))
        st["outboxSince"] = (AT - timedelta(hours=3)).isoformat()
        self.assertTrue(mon.fallback_due(st, AT))
        st["lastIssue"] = (AT - timedelta(hours=5)).isoformat()
        self.assertFalse(mon.fallback_due(st, AT))
        self.assertFalse(mon.fallback_due({"outbox": [], "outboxSince": (AT - timedelta(hours=3)).isoformat()}, AT))

    def test_no_token_no_issue(self):
        self.assertFalse(mon.open_issue("x", {}))


if __name__ == "__main__":
    unittest.main()
