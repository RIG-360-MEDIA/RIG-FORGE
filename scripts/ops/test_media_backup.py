"""Tests for media_backup.py (second copy of chat pictures and files). Stdlib only:
python3 test_media_backup.py. A fake app and file store on 127.0.0.1; never a real one."""
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).parent))
import media_backup as b  # noqa: E402

AT = datetime(2026, 12, 9, 22, 50, tzinfo=timezone.utc)
SECRET = "only-for-this-test"
MARK = b"age-encryption.org/v1\n"
# Stands in for age: the header, then the bytes turned over, so no plaintext reaches the disk.
FAKE_AGE = """import sys
out = sys.argv[sys.argv.index('-o') + 1]
data = sys.stdin.buffer.read()
open(out, 'wb').write(b'age-encryption.org/v1\\n' + bytes(255 - c for c in data))
"""
FAKE_DECRYPT = """import sys
data = sys.stdin.buffer.read()
sys.stdout.buffer.write(bytes(255 - c for c in data[22:]))
"""


class Fake:
    """objects: key -> bytes. page: items per manifest page."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}
        self.gone: set[str] = set()
        self.broken: set[str] = set()
        self.page = 2
        self.fail_page: int | None = None
        self.downloads: list[str] = []
        self.secrets_seen: list[str | None] = []
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def send(self, code: int, body: bytes, length: int | None = None):
                self.send_response(code)
                self.send_header("Content-Length", str(len(body) if length is None else length))
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self):
                url = urlsplit(self.path)
                if url.path == "/api/cron/media-manifest":
                    fake.secrets_seen.append(self.headers.get("x-media-backup-secret"))
                    if self.headers.get("x-media-backup-secret") != SECRET:
                        return self.send(401, b'{"data":null,"error":"Unauthorized"}')
                    start = int(parse_qs(url.query).get("cursor", ["0"])[0] or 0)
                    if fake.fail_page is not None and start >= fake.fail_page * fake.page:
                        return self.send(500, b'{"data":null,"error":"x"}')
                    keys = sorted(fake.objects)
                    items = [{"key": k, "url": f"{fake.url}/o/{k}?exp=1&sig=abc"} for k in keys[start:start + fake.page]]
                    nxt = str(start + fake.page) if start + fake.page < len(keys) else None
                    return self.send(200, json.dumps({"data": {"items": items, "nextCursor": nxt}, "error": None}).encode())
                key = url.path[len("/o/"):]
                fake.downloads.append(key)
                if key in fake.gone:
                    return self.send(404, b"Not found")
                body = fake.objects[key]
                if key in fake.broken:  # the connection ends early
                    return self.send(200, body[:2], length=len(body))
                return self.send(200, body)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.fake = Fake()
        self.addCleanup(self.fake.close)
        (self.tmp / "age.py").write_text(FAKE_AGE)
        (self.tmp / "dec.py").write_text(FAKE_DECRYPT)
        (self.tmp / "pub").write_text("age1testtesttesttesttesttest\n")
        self.fake.objects = {f"messages/c1/{n}.jpg": f"picture {n}".encode() for n in range(10)}

    def cfg(self, **over):
        values = dict(app_url=self.fake.url, secret=SECRET, root=self.tmp / "media", status=self.tmp / "status.json",
                      recipient=str(self.tmp / "pub"), age_cmd=[sys.executable, str(self.tmp / "age.py")],
                      decrypt_cmd=[sys.executable, str(self.tmp / "dec.py")])
        values.update(over)
        return b.Config(**values)

    def run_at(self, days: float = 0, **over) -> dict:
        kw = {k: over.pop(k) for k in ("accept_smaller",) if k in over}
        return b.run(self.cfg(**over), AT + timedelta(days=days), **kw)

    def index(self) -> dict:
        return json.loads((self.tmp / "media" / "index.json").read_text())["files"]

    def stored(self) -> list[Path]:
        return sorted((self.tmp / "media" / "files").glob("*.age"))


class Copying(Base):
    def test_every_key_is_copied_encrypted_with_its_checksum(self):
        st = self.run_at()
        self.assertTrue(st["ok"], st)
        self.assertEqual((st["files"], st["new"]), (10, 10))
        self.assertEqual(st["lastSuccess"], AT.isoformat())
        entry = self.index()["messages/c1/3.jpg"]
        self.assertEqual(entry["size"], len(b"picture 3"))
        self.assertEqual(entry["sha256"], hashlib.sha256(b"picture 3").hexdigest())
        for f in self.stored():
            self.assertTrue(f.read_bytes().startswith(MARK))
            self.assertNotIn(b"picture", f.read_bytes())

    def test_file_names_do_not_reveal_the_key(self):
        self.fake.objects = {"messages/convoid123/1700000000000-deadbeef.pdf": b"x"}
        self.run_at()
        name = self.stored()[0].name
        for part in ("convoid123", "1700000000000", "deadbeef", "pdf", "messages"):
            self.assertNotIn(part, name)

    def test_the_second_night_downloads_only_new_keys(self):
        self.run_at()
        self.fake.downloads.clear()
        self.fake.objects["groups/c1/new.png"] = b"new"
        st = self.run_at(1)
        self.assertEqual(self.fake.downloads, ["groups/c1/new.png"])
        self.assertEqual((st["new"], st["files"]), (1, 11))

    def test_the_index_has_its_own_encrypted_copy(self):
        self.run_at()
        self.assertTrue((self.tmp / "media" / "index.json.age").read_bytes().startswith(MARK))

    def test_the_secret_is_sent_in_a_header_and_written_nowhere(self):
        self.run_at()
        self.assertEqual(set(self.fake.secrets_seen), {SECRET})
        for f in self.tmp.rglob("*"):
            if f.is_file():
                self.assertNotIn(SECRET.encode(), f.read_bytes(), f.name)

    def test_no_recipient_means_no_copy_at_all(self):
        st = self.run_at(recipient="")
        self.assertFalse(st["ok"])
        self.assertEqual(self.fake.downloads, [])

    def test_a_cut_download_is_not_kept_and_is_fetched_again(self):
        self.fake.broken = {"messages/c1/4.jpg"}
        st = self.run_at()
        self.assertFalse(st["ok"])
        self.assertNotIn("messages/c1/4.jpg", self.index())
        self.assertEqual(len(self.stored()), 9)
        self.assertEqual(list((self.tmp / "media" / "files").glob("*.part")), [])
        self.fake.broken = set()
        self.assertTrue(self.run_at(1)["ok"])
        self.assertEqual(len(self.stored()), 10)

    def test_a_failing_encryptor_leaves_nothing(self):
        (self.tmp / "age.py").write_text("import sys\nsys.exit(1)\n")
        st = self.run_at()
        self.assertFalse(st["ok"])
        self.assertEqual(self.stored(), [])

    def test_one_object_already_gone_at_the_source_is_counted_not_failed(self):
        self.fake.gone = {"messages/c1/4.jpg"}
        st = self.run_at()
        self.assertTrue(st["ok"], st)
        self.assertEqual(st["gone"], 1)

    def test_everything_gone_at_the_source_is_an_error(self):
        self.fake.gone = set(self.fake.objects)
        self.assertFalse(self.run_at()["ok"])

    def test_error_texts_carry_no_key_and_no_link(self):
        self.fake.broken = {"messages/c1/4.jpg"}
        text = json.dumps(self.run_at())
        self.assertNotIn("messages/", text)
        self.assertNotIn("sig=", text)

    def test_the_secret_is_not_sent_over_plain_http_to_another_host(self):
        st = self.run_at(app_url="http://forge.test.invalid")
        self.assertFalse(st["ok"])
        self.assertIn("https", st["error"])


class Removing(Base):
    def test_a_deleted_picture_goes_after_30_days_not_before(self):
        self.run_at()
        del self.fake.objects["messages/c1/0.jpg"]
        self.assertEqual(self.run_at(1)["removed"], 0)
        self.assertEqual(self.run_at(30)["removed"], 0)
        st = self.run_at(31.5)
        self.assertEqual((st["removed"], st["files"]), (1, 9))
        self.assertNotIn("messages/c1/0.jpg", self.index())
        self.assertEqual(len(self.stored()), 9)

    def test_a_key_that_comes_back_starts_its_30_days_again(self):
        self.run_at()
        body = self.fake.objects.pop("messages/c1/0.jpg")
        self.run_at(1)
        self.fake.objects["messages/c1/0.jpg"] = body
        self.run_at(2)
        del self.fake.objects["messages/c1/0.jpg"]
        self.run_at(3)
        self.assertEqual(self.run_at(32)["removed"], 0)

    def refused(self, keep: int):
        self.run_at()
        self.fake.objects = dict(list(self.fake.objects.items())[:keep])
        first = self.run_at(1)
        later = self.run_at(40)
        for st in (first, later):
            self.assertFalse(st["ok"])
            self.assertEqual(st["removed"], 0)
            self.assertEqual(st["lastSuccess"], AT.isoformat())
        self.assertEqual(len(self.stored()), 10)
        self.assertTrue(all(not e.get("missingSince") for e in self.index().values()))

    def test_an_empty_list_removes_nothing(self):
        self.refused(0)

    def test_a_list_more_than_a_fifth_smaller_removes_nothing(self):
        self.refused(7)

    def test_a_fifth_smaller_is_still_normal(self):
        self.run_at()
        self.fake.objects = dict(list(self.fake.objects.items())[:8])
        self.assertTrue(self.run_at(1)["ok"])

    def test_a_person_can_accept_a_real_big_clean_up(self):
        self.run_at()
        self.fake.objects = dict(list(self.fake.objects.items())[:5])
        self.assertTrue(self.run_at(1, accept_smaller=True)["ok"])
        self.assertEqual(self.run_at(32)["removed"], 5)

    def test_a_list_that_breaks_half_way_removes_nothing(self):
        self.run_at()
        del self.fake.objects["messages/c1/0.jpg"]
        self.run_at(1)
        self.fake.fail_page = 2
        st = self.run_at(40)
        self.assertFalse(st["ok"])
        self.assertIn("500", st["error"])
        self.assertEqual(len(self.stored()), 10)

    def test_a_lost_index_removes_nothing(self):
        self.run_at()
        (self.tmp / "media" / "index.json").unlink()
        st = self.run_at(40)
        self.assertFalse(st["ok"])
        self.assertEqual(len(self.stored()), 10)

    def test_a_left_over_file_of_a_broken_run_does_not_live_on_for_ever(self):
        self.run_at()
        left = self.tmp / "media" / "files" / "0123456789abcdef.age"
        left.write_bytes(MARK)
        self.run_at(1)
        self.assertTrue(left.exists())
        self.run_at(400)
        self.assertFalse(left.exists())
        self.assertEqual(len(self.stored()), 10)


class Checking(Base):
    def test_a_sample_of_20_is_unlocked_and_compared(self):
        self.fake.objects = {f"messages/c1/{n}.jpg": f"p{n}".encode() for n in range(25)}
        self.fake.page = 10
        self.run_at()
        st = b.check(self.cfg(), AT)
        self.assertEqual((st["check"]["ok"], st["check"]["checked"], st["check"]["bad"]), (True, 20, 0))
        self.assertEqual(st["lastSuccess"], AT.isoformat())

    def test_a_damaged_copy_is_found(self):
        self.run_at()
        self.stored()[0].write_bytes(MARK + b"rubbish")
        st = b.check(self.cfg(), AT)
        self.assertEqual((st["check"]["ok"], st["check"]["bad"]), (False, 1))

    def test_no_way_to_unlock_is_a_failed_check(self):
        self.run_at()
        self.assertFalse(b.check(self.cfg(decrypt_cmd=None), AT)["check"]["ok"])

    def test_the_nightly_run_keeps_the_last_check_result(self):
        self.run_at()
        b.check(self.cfg(), AT)
        self.assertTrue(self.run_at(1)["check"]["ok"])


AGE = shutil.which("age")
KEYGEN = shutil.which("age-keygen")


@unittest.skipUnless(AGE and KEYGEN, "age not installed")
class RealAge(Base):
    def test_copy_and_check_with_real_age(self):
        key = self.tmp / "id.key"
        subprocess.run([KEYGEN, "-o", str(key)], check=True, capture_output=True)
        pub = subprocess.run([KEYGEN, "-y", str(key)], check=True, capture_output=True, text=True).stdout
        (self.tmp / "pub").write_text(pub)
        cfg = self.cfg(age_cmd=[AGE], decrypt_cmd=[AGE, "-d", "-i", str(key)])
        self.assertTrue(b.run(cfg, AT)["ok"])
        self.assertTrue(b.check(cfg, AT)["check"]["ok"])


if __name__ == "__main__":
    unittest.main()
