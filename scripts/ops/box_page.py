#!/usr/bin/env python3
"""What a machine without its own way to t8 says about itself: free disk, services, last backup.

  box_page.py t7 --serve 100.72.225.89:55490    one small page on the private network, read by forge_monitor.py on t8
  box_page.py laptop --print                    the same as one line of JSON (the laptop sends it to t8 by ssh)

Numbers and names of parts only: no paths, no addresses, no data. What to look at stands in boxes.json. Stdlib only.
"""
from __future__ import annotations

import argparse
import json
import shutil
import socket
import subprocess
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BOXES = Path(__file__).with_name("boxes.json")


def disk(path: str) -> dict:
    try:
        u = shutil.disk_usage(path)
        return {"usedPct": round(u.used * 100 / u.total, 1), "freeGb": round(u.free / 1e9, 1)}
    except OSError as e:
        return {"error": e.__class__.__name__}


def port_open(port: int) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=3):
            return True
    except OSError:
        return False


def unit_active(name: str) -> bool:
    try:
        return subprocess.run(["systemctl", "--user", "is-active", "-q", name], timeout=10).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def result_of(what: dict) -> dict:
    """What a job wrote about its last run: when, and whether it was fine. With `parts`, only those parts count."""
    try:
        said = json.loads(Path(what["path"]).expanduser().read_text(encoding="utf8"))
    except (OSError, ValueError):
        return {"at": None, "ok": False, "error": "no result file"}
    if "parts" not in what:
        return {"at": said.get(what["at"]), "ok": said.get("ok") is True, "error": said.get("error")}
    parts = {p.get("part"): p for p in said.get("parts", [])}
    bad = [name for name in what["parts"] if not (parts.get(name) or {}).get("ok")]
    return {"at": said.get(what["at"]), "ok": not bad, "error": f"not fine: {', '.join(bad)}" if bad else None}


def report(box: str, what: dict) -> dict:
    now = datetime.now(timezone.utc)
    services = {name: port_open(port) for name, port in what.get("ports", {}).items()}
    services.update({name: unit_active(name) for name in what.get("units", [])})
    return {
        "box": box,
        "at": now.isoformat(timespec="seconds"),
        "disks": {name: disk(d["path"]) for name, d in what["disks"].items()},
        "services": services,
        "results": {name: result_of(r) for name, r in what.get("results", {}).items()},
    }


def serve(address: str, box: str, what: dict) -> None:
    class Page(BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802 - name set by http.server
            if self.path != "/box.json":
                self.send_error(404)
                return
            body = json.dumps(report(box, what)).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_: object) -> None:
            """Asked every 15 minutes: nothing worth a line."""

    host, _, port = address.rpartition(":")
    ThreadingHTTPServer((host, int(port)), Page).serve_forever()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("box")
    way = ap.add_mutually_exclusive_group(required=True)
    way.add_argument("--serve", metavar="HOST:PORT")
    way.add_argument("--print", action="store_true")
    args = ap.parse_args()
    what = json.loads(BOXES.read_text(encoding="utf8"))[args.box]
    if args.serve:
        serve(args.serve, args.box, what)
    else:
        print(json.dumps(report(args.box, what)))


if __name__ == "__main__":
    main()
