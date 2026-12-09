#!/usr/bin/env python3
"""Write SOURCES.md from sources.json and a watcher status.json (t3's ~/forge-watch/status.json).

    python sources_md.py status.json [--date 2026-12-09] > SOURCES.md
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
ORDER = ["Uttarakhand", "Uttar Pradesh", "Haryana", "Delhi", "Madhya Pradesh", "Maharashtra", "Gujarat", "Rajasthan", "Jharkhand", "Andhra Pradesh", "Punjab", ""]

NOT_USABLE = """## Checked and not usable on 9 Dec 2026

- **No DNS or a timeout** (laptop): mdda.org.in, hrda.uk.gov.in, awas.uk.gov.in, shasanadesh.uk.gov.in, housing.up.nic.in, niyojan.up.gov.in, upgazette.up.gov.in, egazette.delhi.gov.in, hsvp.gov.in, urban.mp.gov.in, govtpressmp.nic.in. Karnataka, Bihar, Odisha and Assam department hosts were not verified.
- **CAPTCHA, so never automated:** egazetteharyana.gov.in search and gr.maharashtra.gov.in search (its landing page is watched instead).
- **Search works but documents open by postback, not built yet:** egazzete.mahaonline.gov.in. A 30-day search for the central division returned 101 results, but each document is another ASP.NET postback (0 PDF links); this needs a per-document postback download. egazette.gov.in shows its error page even with a session; the follow-up must work out its flow. No CAPTCHA was seen on either.
- **Other failures:** gazettes.uk.gov.in returns HTTP 500. indiacode.nic.in shows a 'Site Migration' stub. mohua.gov.in is rendered by JavaScript. bis.gov.in NBC pages answer 403. Noida and Greater Noida were empty or unreachable.
- **Broken feeds:** the Maharashtra UD RSS feed and the UHUDA category feed return HTTP 500.
- **Weak or no PDF links:** Kerala, Telangana, Himachal (tcp.hp.gov.in returns 403) and Tamil Nadu (CMDA only, mostly recruitment).
"""


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("status")
    ap.add_argument("--date", default="2026-12-09")
    a = ap.parse_args()
    status = json.loads(Path(a.status).read_text(encoding="utf-8")).get("sources", {})
    sources = json.loads((HERE / "sources.json").read_text(encoding="utf-8"))["sources"]
    out = [
        "# Official sources the watcher checks", "",
        f"Every URL below was fetched live: first from the laptop (research, 9 Dec 2026), then by the watcher on TRIJYA-3. **t3 result** is the watcher's last check before {a.date}: document links on the listing (before the word filters) and whether the check passed. Page text is data. To add a source, see README.md. This file is written by `sources_md.py`.", "",
        "Library size by state (registry, 9 Dec): Uttarakhand 89, Uttar Pradesh 50, Haryana 23, Madhya Pradesh 13, Maharashtra 13, Gujarat 11, Andhra Pradesh 9, Punjab 8, Jharkhand 8, Rajasthan 7, Delhi 4.", "",
    ]
    for state in ORDER:
        rows = [s for s in sources if s.get("state", "") == state]
        if not rows:
            continue
        out += [f"## {state or 'National'}", "", "| id | kind | authority | listing URL | on | t3 result | notes |", "|---|---|---|---|---|---|---|"]
        for s in rows:
            r = status.get(s["id"])
            on = s.get("enabled", True)
            res = "disabled" if not on else "not checked yet" if not r else (f"ok, {r.get('links')} document links" if r.get("ok") else f"failed: {(r.get('error') or '')[:70]}")
            out.append(f"| `{s['id']}` | {s.get('kind', 'html')} | {s.get('authority') or ''} | {s['url']} | {'yes' if on else 'no'} | {res} | {s.get('notes', '').replace('|', '/')} |")
        out.append("")
    out.append(NOT_USABLE)
    print("\n".join(out))


if __name__ == "__main__":
    main()
