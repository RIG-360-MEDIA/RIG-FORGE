"""Checking one source: listing, new files, rolling re-checks."""
from __future__ import annotations

import json
import socket
import sqlite3
import urllib.error
import urllib.parse
from dataclasses import dataclass, field
from common import MAX_LISTING_BYTES, MAX_PDF_BYTES, Settings, iso, log, now_utc
from fetch import Http, fetch_form
from links import Link, extract_links, latest_date
from sources import Source
from store import extract_text, safe_name, store_quarantine


@dataclass
class CheckResult:
    source: Source
    ok: bool
    error: str | None
    links: int | None
    items: list[dict]
    download_failures: list[str] = field(default_factory=list)


def _item(source: Source, link: Link, sha: str, foundAt: str, text: str, previous: str | None) -> dict:
    return {
        "sourceId": source.id, "state": source.state, "authority": source.authority, "url": link.url, "listingUrl": source.url,
        "anchorText": link.words, "sha256": sha, "fileName": safe_name(link.url), "foundAt": foundAt, "text": text[:20000],
        "previousSha256": previous,
        # The date the listing shows for it (row words or URL): when it was published there. Data, for the reviewer.
        "listedDate": latest_date(f"{link.words} {urllib.parse.unquote(link.url)}"),
    }


def fetch_document(http: Http, settings: Settings, source: Source, url: str, headers: dict | None = None):
    status, h, body = http.get(url, source.delay_s, MAX_PDF_BYTES, headers, legacy=source.tls_legacy, timeout=max(source.timeout_s, 120))
    if status == 304:
        return None, h
    sha, path = store_quarantine(settings, body)
    return (sha, path), h


def check_source(db: sqlite3.Connection, http: Http, settings: Settings, source: Source, dry: bool = False, extract=extract_text) -> CheckResult:
    at = iso(now_utc())
    row = db.execute("SELECT * FROM sources WHERE id=?", (source.id,)).fetchone()
    baseline = row is None or row["last_ok"] is None
    try:
        def listing() -> bytes:
            if source.kind == "form":
                return fetch_form(http, source)
            return http.get(source.url, source.delay_s, MAX_LISTING_BYTES, legacy=source.tls_legacy, timeout=source.timeout_s)[2]

        try:
            body = listing()
        except (TimeoutError, socket.timeout, urllib.error.URLError) as e:
            if isinstance(e, urllib.error.HTTPError):
                raise
            log(f"{source.id}: {type(e).__name__}, one retry")  # slow government servers: one retry, then a failed check
            body = listing()
        stats: dict = {}
        base = (source.form or {}).get("post", source.url) if source.kind == "form" else source.url
        links = extract_links(body, base, source, stats)
    except Exception as e:  # recorded as a failed check, never fatal to the run
        err = f"{type(e).__name__}: {str(e)[:250]}"
        log(f"{source.id}: listing failed: {err}")
        if not dry:
            db.execute(
                "INSERT INTO sources(id, first_check, last_check, failures, last_error) VALUES(?,?,?,1,?) "
                "ON CONFLICT(id) DO UPDATE SET last_check=excluded.last_check, failures=failures+1, last_error=excluded.last_error",
                (source.id, at, at, err),
            )
            db.commit()
        return CheckResult(source, False, err, None, [])

    items: list[dict] = []
    # Known to ANY source: two listings of one department often link the same
    # files (tcpharyana home and What's New), and a URL is recorded once.
    urls = [l.url for l in links]
    known: dict[str, sqlite3.Row] = {}
    for i in range(0, len(urls), 500):
        chunk = urls[i:i + 500]
        for r in db.execute(f"SELECT * FROM seen WHERE url IN ({','.join('?' * len(chunk))})", chunk):
            known[r["url"]] = r
    new_links = [l for l in links if l.url not in known]
    log(f"{source.id}: {stats['raw']} document links, {len(links)} relevant, {len(new_links)} new{' (baseline: recorded, not queued)' if baseline else ''}")
    if not dry:
        for l in links:
            if l.url in known:
                db.execute("UPDATE seen SET last_seen=?, words=? WHERE url=?", (at, l.words, l.url))
            else:
                db.execute(
                    "INSERT OR IGNORE INTO seen(url, source, words, first_seen, last_seen, baseline) VALUES(?,?,?,?,?,?)",
                    (l.url, source.id, l.words, at, at, 1 if baseline else 0),
                )
        db.commit()

    if not baseline and not dry:
        for l in new_links[: source.max_new]:
            items += _take(db, http, settings, source, l, None, at, extract)
        # New links that failed before (robots, 5xx, not a PDF) are tried again on later checks.
        for r in db.execute("SELECT * FROM seen WHERE source=? AND baseline=0 AND sha256 IS NULL AND error IS NOT NULL ORDER BY last_fetch LIMIT ?", (source.id, source.max_new)).fetchall():
            if r["url"] in {l.url for l in links} and r["url"] not in {l.url for l in new_links}:
                items += _take(db, http, settings, source, Link(r["url"], r["words"] or ""), None, at, extract)
        # Rolling re-check of known files for changed bytes (oldest-checked first).
        old = db.execute(
            "SELECT * FROM seen WHERE source=? AND baseline=0 AND sha256 IS NOT NULL ORDER BY COALESCE(last_fetch,'') LIMIT ?",
            (source.id, settings.recheck_per_source),
        ).fetchall()
        for r in old:
            if r["url"] not in {l.url for l in links}:
                continue
            items += _recheck(db, http, settings, source, r, at, extract)

    if not dry:
        db.execute(
            "INSERT INTO sources(id, first_check, last_check, last_ok, failures, last_error, links, max_links) VALUES(?,?,?,?,0,NULL,?,?) "
            "ON CONFLICT(id) DO UPDATE SET last_check=excluded.last_check, last_ok=excluded.last_ok, failures=0, last_error=NULL, "
            "links=excluded.links, max_links=MAX(COALESCE(max_links,0), excluded.links)",
            (source.id, at, at, at, stats["raw"], stats["raw"]),
        )
        db.commit()
    failures = [f"{r['url']}: {r['error']}" for r in db.execute(
        "SELECT url, error FROM seen WHERE source=? AND baseline=0 AND sha256 IS NULL AND error IS NOT NULL", (source.id,))] if not dry else []
    return CheckResult(source, True, None, stats["raw"], items, failures)


def _take(db, http, settings, source, link: Link, previous: str | None, at: str, extract) -> list[dict]:
    try:
        got, h = fetch_document(http, settings, source, link.url)
    except Exception as e:
        err = f"{type(e).__name__}: {str(e)[:200]}"
        log(f"  {link.url}: download failed: {err}")
        db.execute("UPDATE seen SET error=?, last_fetch=? WHERE url=?", (err, at, link.url))
        db.commit()
        return []
    sha, path = got  # type: ignore[misc]
    db.execute(
        "UPDATE seen SET sha256=?, etag=?, last_modified=?, last_fetch=?, error=NULL WHERE url=?",
        (sha, h.get("ETag"), h.get("Last-Modified"), at, link.url),
    )
    db.commit()
    if db.execute("SELECT 1 FROM outbox WHERE sha256=?", (sha,)).fetchone():
        log(f"  {link.url}: same bytes as a file already queued ({sha[:12]})")
        return []
    item = _item(source, link, sha, at, extract(settings, path), previous)
    db.execute("INSERT OR IGNORE INTO outbox(sha256, item, created) VALUES(?,?,?)", (sha, json.dumps(item, ensure_ascii=False), at))
    db.commit()
    log(f"  queued {link.url} ({sha[:12]})")
    return [item]


def _recheck(db, http, settings, source, r: sqlite3.Row, at: str, extract) -> list[dict]:
    headers = {}
    if r["etag"]:
        headers["If-None-Match"] = r["etag"]
    if r["last_modified"]:
        headers["If-Modified-Since"] = r["last_modified"]
    try:
        got, h = fetch_document(http, settings, source, r["url"], headers)
    except Exception as e:
        db.execute("UPDATE seen SET error=?, last_fetch=? WHERE url=?", (f"{type(e).__name__}: {str(e)[:200]}", at, r["url"]))
        db.commit()
        return []
    if got is None or got[0] == r["sha256"]:
        db.execute("UPDATE seen SET last_fetch=? WHERE url=?", (at, r["url"]))
        db.commit()
        return []
    log(f"  {r['url']}: content changed ({r['sha256'][:12]} -> {got[0][:12]})")
    db.execute("UPDATE seen SET sha256=NULL WHERE url=?", (r["url"],))
    return _take(db, http, settings, source, Link(r["url"], r["words"] or ""), r["sha256"], at, extract)

