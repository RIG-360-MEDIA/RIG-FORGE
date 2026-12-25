"""Link extraction from listing pages and date helpers."""
from __future__ import annotations

import re
import urllib.parse
from dataclasses import dataclass
from html.parser import HTMLParser
from xml.etree import ElementTree
from sources import Source


GENERIC_TOKENS = {"view", "download", "click", "here", "pdf", "open", "read", "more", "details", "detail", "file", "of", "size",
                  "kb", "mb", "gb", "link", "देखें", "डाउनलोड", "फ़ाइल", "फाइल", "पीडीएफ"}


def generic_words(words: str) -> bool:
    """Link words that say nothing about the document ("View", "Download (2 MB)", "pdf of 171 KB file")."""
    tokens = [t for t in re.split(r"[\s()\[\]{},.:;!?'\"/|\\_-]+", words.lower()) if t and not re.fullmatch(r"[\d.]+(?:kb|mb|gb)?", t)]
    return all(t in GENERIC_TOKENS for t in tokens)
ROW_TAGS = {"tr", "li", "p", "div", "article", "dd", "dt"}


class _Links(HTMLParser):
    """<a href> targets and their words. Listings often say only "View" or
    "Download" in the link; then the words of its row (table row, list item)
    before the link name the document. Everything is kept as data."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.links: list[tuple[str, str]] = []
        self._href: str | None = None
        self._title = ""
        self._words: list[str] = []
        self._row: list[str] = []

    def handle_starttag(self, tag, attrs):
        if tag in ROW_TAGS and self._href is None:
            self._row = []
        if tag == "a":
            a = dict(attrs)
            self._href = a.get("href")
            self._title = a.get("title") or ""
            self._words = []

    def handle_data(self, data):
        if self._href is not None:
            self._words.append(data)
        else:
            self._row.append(data)
            if sum(len(x) for x in self._row) > 600:
                self._row = self._row[-20:]

    def handle_endtag(self, tag):
        if tag == "a" and self._href is not None:
            words = " ".join(" ".join(self._words).split())
            if self._title and self._title not in words:
                words = f"{words} {self._title}".strip()
            if generic_words(words):
                context = " ".join(" ".join(self._row).split())[-250:]
                words = f"{context} {words}".strip()
            self.links.append((self._href, words[:300]))
            self._href = None


@dataclass(frozen=True)
class Link:
    url: str
    words: str


def _clean_url(base: str, href: str) -> str | None:
    href = (href or "").strip()
    if not href or href.startswith(("#", "mailto:", "javascript:", "tel:")):
        return None
    url = urllib.parse.urljoin(base, href)
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https"):
        return None
    # Spaces in hrefs are common on government sites; quote the path, keep the query.
    path = urllib.parse.quote(urllib.parse.unquote(parts.path), safe="/%:@!$&'()*+,;=-._~")
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc.lower(), path, parts.query, ""))


def is_document(url: str, source: Source) -> bool:
    path = urllib.parse.urlsplit(url).path.lower()
    if path.endswith(".pdf"):
        return True
    return bool(source.link_pattern and re.search(source.link_pattern, url, re.I))


def extract_links(body: bytes, base_url: str, source: Source, stats: dict | None = None) -> list[Link]:
    """Document links on a listing page, deduplicated, own hosts only, filtered.
    stats["raw"]: document links before the word filters (the page's health: 0 after
    links were seen before means the page changed, not that nothing relevant was posted)."""
    if source.kind == "rss":
        pairs = _rss_links(body)
    else:
        p = _Links()
        p.feed(body.decode("utf-8", "replace"))
        p.close()
        pairs = p.links
    out: dict[str, Link] = {}
    raw: set[str] = set()
    for href, words in pairs:
        url = _clean_url(base_url, href)
        if not url or not source.allowed_host(url) or not is_document(url, source):
            continue
        raw.add(url)
        hay = f"{words} {urllib.parse.unquote(url)}"
        if source.include and not re.search(source.include, hay, re.I):
            continue
        if source.exclude and re.search(source.exclude, hay, re.I):
            continue
        if url not in out or len(words) > len(out[url].words):
            out[url] = Link(url, words)
    if stats is not None:
        stats["raw"] = len(raw)
    return list(out.values())


def _rss_links(body: bytes) -> list[tuple[str, str]]:
    root = ElementTree.fromstring(body)
    out = []
    for el in root.iter():
        tag = el.tag.split("}")[-1]
        if tag in ("item", "entry"):
            title, link = "", None
            for c in el:
                ct = c.tag.split("}")[-1]
                if ct == "title":
                    title = (c.text or "").strip()
                elif ct == "link":
                    link = (c.text or "").strip() or c.attrib.get("href")
                elif ct == "enclosure" and c.attrib.get("url"):
                    link = c.attrib["url"]
            if link:
                out.append((link, title))
    return out



_DMY = re.compile(r"(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](20\d{2})(?!\d)")
_YMD = re.compile(r"(?<!\d)(20\d{2})[./-](\d{1,2})[./-](\d{1,2})(?!\d)")
_STAMP = re.compile(r"(?<!\d)(20\d{2})(\d{2})(\d{2})\d{0,12}(?!\d)")  # upload stamps: 202611251251192771
_DDMMYYYY = re.compile(r"(?<!\d)(\d{2})(\d{2})(20\d{2})(?!\d)")  # Amdt_13082026


def latest_date(text: str) -> str | None:
    """The latest plausible date (YYYY-MM-DD) in a link's words and URL, or None."""
    found = []
    for rx, order in ((_DMY, "dmy"), (_YMD, "ymd"), (_STAMP, "ymd"), (_DDMMYYYY, "dmy")):
        for m in rx.finditer(text):
            a, b, c = (int(x) for x in m.groups()[:3])
            y, mo, d = (c, b, a) if order == "dmy" else (a, b, c)
            if 2000 <= y <= 2100 and 1 <= mo <= 12 and 1 <= d <= 31:
                found.append(f"{y:04d}-{mo:02d}-{d:02d}")
    return max(found) if found else None

