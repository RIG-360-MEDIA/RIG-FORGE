"""Repeatable READ-ONLY mirror of the dots.ocr output on t7 into a local folder.

  python -m forge_ingest.forge_doc.sync_ocr_mirror --dest <dir> [--host trijya-7-embed]

Only lists files and streams a tar of the missing/changed small files (.json/.md);
nothing on t7 is written or modified. Safe to re-run until the OCR job finishes:
it fetches only files whose size differs from the local copy. Mirrors
out/ (-> <dest>/out), out-retry/ (-> <dest>/out-retry), page-list.jsonl and logs/run.log.
"""
from __future__ import annotations

import argparse
import io
import os
import subprocess
import tarfile

RUN = "forge-ocr-run-20261216"
DIRS = ("out", "out-retry", "out-retry2")


def _ssh(host: str, cmd: str, **kw):
    return subprocess.run(["ssh", "-o", "ConnectTimeout=20", host, cmd], capture_output=True, **kw)


def remote_listing(host: str) -> dict:
    cmd = (f"cd ~/{RUN} && for d in {' '.join(DIRS)}; do [ -d $d ] && find $d -type f ! -name '*.tmp' "
           "-printf '%p\\t%s\\n'; done; for f in page-list.jsonl logs/run.log; do [ -f $f ] && "
           "printf '%s\\t%s\\n' $f $(stat -c %s $f); done; true")
    r = _ssh(host, cmd)
    if r.returncode != 0:
        raise RuntimeError("ssh listing failed: " + r.stderr.decode(errors="replace")[:300])
    out = {}
    for line in r.stdout.decode().splitlines():
        p, _, s = line.partition("\t")
        if p and s.strip().isdigit():
            out[p] = int(s)
    return out


def needed(listing: dict, dest: str) -> list:
    todo = []
    for p, size in sorted(listing.items()):
        lp = os.path.join(dest, *p.split("/"))
        if not os.path.exists(lp) or os.path.getsize(lp) != size:
            todo.append(p)
    return todo


def fetch(host: str, files: list, dest: str, batch: int = 400) -> int:
    got = 0
    for i in range(0, len(files), batch):
        part = files[i:i + batch]
        r = subprocess.run(["ssh", "-o", "ConnectTimeout=20", host, f"cd ~/{RUN} && tar cf - -T -"],
                           input=("\n".join(part) + "\n").encode(), capture_output=True)
        if r.returncode != 0 and not r.stdout:
            raise RuntimeError("ssh tar failed: " + r.stderr.decode(errors="replace")[:300])
        with tarfile.open(fileobj=io.BytesIO(r.stdout)) as tf:
            for m in tf:
                if not m.isfile() or m.name.startswith("/") or ".." in m.name.split("/"):
                    continue
                tgt = os.path.join(dest, *m.name.split("/"))
                os.makedirs(os.path.dirname(tgt), exist_ok=True)
                with open(tgt + ".part", "wb") as f:
                    f.write(tf.extractfile(m).read())
                os.replace(tgt + ".part", tgt)
                got += 1
    return got


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dest", required=True)
    ap.add_argument("--host", default="trijya-7-embed")
    a = ap.parse_args(argv)
    listing = remote_listing(a.host)
    todo = needed(listing, a.dest)
    n = fetch(a.host, todo, a.dest) if todo else 0
    pages = sum(1 for p in listing if p.startswith("out/") and p.endswith(".json"))
    print(f"remote files {len(listing)} (out json pages {pages}); fetched {n}; up to date {len(listing) - len(todo)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
