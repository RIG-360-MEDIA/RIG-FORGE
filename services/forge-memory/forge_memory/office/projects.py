"""Which project a file belongs to. The project list comes from the app, never from a model.

Folder names, the client, the address and the title block vote. When they disagree, a person decides once for the folder.

The list the app gives (JSON):
{"version": 1, "projects": [{"ref": "app:17", "name": "Lake villa", "codes": ["LV-01"], "also_called": [], "client": null,
                             "address": null, "town": null, "plot": null, "who": ["group:staff"]}]}
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field

# Words that many project names hold; alone they point to nothing.
GENERIC = frozenset("villa house residence residential home office project tower building apartment apartments flat flats complex farm interior interiors "
                    "renovation extension school hospital hotel showroom store shop factory plot sector phase block new the for of at and mr mrs ms dr sh smt "
                    "family ji work works drawing drawings site city road".split())
# Words of folder names that say what lies there, not whose it is.
FOLDERS = GENERIC | frozenset("working submission tender concept final sent latest set files documents docs data design cad 3d".split())
WHO = re.compile(r"^(user|group):[^,|\s][^,|\n]{0,99}$")
MANY, SHARE = 3, 0.3  # so many files of a folder speak for another project, and such a part of those that say anything


@dataclass(frozen=True)
class Project:
    ref: str
    name: str
    codes: tuple[str, ...] = ()
    also_called: tuple[str, ...] = ()
    client: str | None = None
    address: str | None = None
    town: str | None = None
    plot: str | None = None
    who: tuple[str, ...] = ()


@dataclass(frozen=True)
class FileSeen:
    """What one file says about its project."""

    item: int
    server: str
    folders: tuple[str, ...]
    name: str
    text: str = ""  # words of the first pages
    client: str = ""
    site: str = ""  # address as written on the paper
    project_line: str = ""


@dataclass(frozen=True)
class Tie:
    ref: str
    source: str  # folder, name, title block, client, address, a person
    sure: float


@dataclass(frozen=True)
class Decision:
    folder: str
    candidates: Mapping[str, int]  # project -> how many files speak for it
    files: int


@dataclass
class Voted:
    ties: dict[int, list[Tie]] = field(default_factory=dict)
    decisions: list[Decision] = field(default_factory=list)


def norm(text: str) -> str:
    return f" {' '.join(re.findall(r'[^\W_]+', text.casefold()))} "


def _text(one: object, what: str, most: int = 300) -> str | None:
    if one is None:
        return None
    if not isinstance(one, str) or not one.strip() or len(one) > most:
        raise ValueError(f"a project with a wrong {what}")
    return one.strip()


def read_projects(data: object) -> list[Project]:
    """The list of the app, checked. A list that is wrong anywhere is not used at all."""
    if not isinstance(data, dict) or data.get("version") != 1 or not isinstance(data.get("projects"), list):
        raise ValueError('the list needs "version": 1 and "projects"')
    found, known = [], set()
    for one in data["projects"]:
        if not isinstance(one, dict) or not isinstance(one.get("ref"), str) or not re.fullmatch(r"app:[\w\-.]{1,60}", one["ref"]) or one["ref"] in known:
            raise ValueError("each project needs its own ref like app:17")
        name = _text(one.get("name"), "name", 200)
        if name is None:
            raise ValueError("a project without a name")
        lists = {key: tuple(_text(x, key, 80) or "" for x in (one.get(key) or ())) for key in ("codes", "also_called")}
        who = tuple(one.get("who") or ())
        if not all(isinstance(x, str) and WHO.match(x) for x in who):
            raise ValueError("write who as user:... or group:...")
        known.add(one["ref"])
        found.append(Project(one["ref"], name, lists["codes"], lists["also_called"], _text(one.get("client"), "client"),
                             _text(one.get("address"), "address"), _text(one.get("town"), "town", 80), _text(one.get("plot"), "plot", 40), who))
    return found


class Matcher:
    """Finds which projects a piece of text means."""

    def __init__(self, projects: Sequence[Project]) -> None:
        self.projects = list(projects)
        words = Counter(word for p in projects for word in set(norm(" ".join((p.name, *p.also_called))).split()) - GENERIC)
        self.own = {p.ref: [w for w in norm(p.name).split() if w not in GENERIC and not w.isdigit() and words[w] == 1] for p in projects}
        clients = Counter(norm(p.client) for p in projects if p.client)
        self.clients = {p.ref: norm(p.client) for p in projects if p.client and clients[norm(p.client)] == 1}

    def named(self, text: str, *, loose: bool = False) -> set[str]:
        """By name, other name or code. loose: a folder name may hold only the one telling word of the name."""
        hay = norm(text)
        found = set()
        for p in self.projects:
            phrases = [norm(x) for x in (p.name, *p.also_called, *p.codes)]
            own = self.own[p.ref]
            held = [w for w in own if f" {w} " in hay]
            if any(len(x) > 3 and x in hay for x in phrases) or (len(held) >= 2 and len(held) == len(own)):
                found.add(p.ref)
            elif loose and (telling := [w for w in hay.split() if w not in FOLDERS and not w.isdigit()]) \
                    and set(telling) <= set(own) and max(map(len, telling)) >= 4:
                found.add(p.ref)  # a folder is often called by a part of the name: "Lake villa" for "Lake villa for Verma"
        return found

    def client_of(self, text: str) -> set[str]:
        hay = norm(text)
        return {ref for ref, client in self.clients.items() if len(client) > 6 and client in hay}

    def address_of(self, text: str) -> set[str]:
        """The plot number and the town, both."""
        hay = norm(text)
        return {p.ref for p in self.projects if p.plot and p.town and norm(p.town) in hay
                and re.search(rf" (?:plot|khasra)(?: no| number)? {re.escape(norm(p.plot).strip())} ", hay)}


def evidence(f: FileSeen, match: Matcher) -> dict[str, set[str]]:
    """project -> the kinds of proof this file itself holds."""
    found: dict[str, set[str]] = {}
    for kind, refs in (("name", match.named(f.name)), ("title block", match.named(f.project_line) | match.named(f.site)),
                       ("client", match.client_of(f"{f.client} {f.text}")), ("address", match.address_of(f"{f.site} {f.text}"))):
        for ref in refs:
            found.setdefault(ref, set()).add(kind)
    return found


def claim(f: FileSeen, match: Matcher) -> tuple[str, set[str]]:
    """(the nearest folder whose name means a project, those projects); else the folder of the file and nothing."""
    for depth in range(len(f.folders), 0, -1):
        if refs := match.named(f.folders[depth - 1], loose=True):
            return "/".join((f.server, *f.folders[:depth])), refs
    return "/".join((f.server, *f.folders)), set()


def _answer(folder: str, answers: Mapping[str, Mapping]) -> Mapping | None:
    parts = folder.split("/")
    return next((answers[key] for n in range(len(parts), 0, -1) if (key := "/".join(parts[:n])) in answers), None)


def _own_ties(found: Mapping[str, set[str]]) -> list[Tie]:
    """Its own name or two kinds of proof make a fact; one kind read from the inside is a guess."""
    return [Tie(ref, sorted(kinds)[0] if len(kinds) == 1 else " and ".join(sorted(kinds)), 0.9 if "name" in kinds else 0.85 if len(kinds) > 1 else 0.6)
            for ref, kinds in sorted(found.items())]


def _unit(folder: str, claimed: set[str], files: Sequence[tuple[FileSeen, dict]], result: Voted) -> None:
    said = [found for _, found in files if found]
    votes = Counter(ref for found in said for ref in found)
    if claimed:
        foreign = sum(not set(found) & claimed for found in said)
        if len(claimed) > 1 or (foreign >= MANY and foreign >= SHARE * len(said)):
            result.decisions.append(Decision(folder, {**{ref: 0 for ref in claimed}, **votes}, len(files)))
            return
        ref = next(iter(claimed))
        for f, found in files:
            others = [Tie(t.ref, t.source, min(t.sure, 0.6)) for t in _own_ties(found) if t.ref != ref]
            result.ties[f.item] = [Tie(ref, "folder", 0.95 if ref in found else 0.85), *others]
        return
    several = sum(len(found) > 1 for found in said)
    if len(votes) > 1 and sum(n >= MANY for n in votes.values()) > 1 and several < len(said):
        result.decisions.append(Decision(folder, dict(votes), len(files)))  # a folder that holds two projects: a person says what it is
        return
    for f, found in files:
        if found:
            result.ties[f.item] = _own_ties(found)


def vote(files: Iterable[FileSeen], projects: Sequence[Project], answers: Mapping[str, Mapping] | None = None) -> Voted:
    """answers: folder -> {"refs": [...]} (none: office general) or {"by_file": true}; it counts for everything below the folder."""
    match, result, units = Matcher(projects), Voted(), {}
    known = {p.ref for p in projects}
    for f in files:
        folder, claimed = claim(f, match)
        given = _answer("/".join((f.server, *f.folders)), answers or {})
        if given is None:
            units.setdefault((folder, frozenset(claimed)), []).append((f, evidence(f, match)))
        elif given.get("by_file"):
            if found := evidence(f, match):
                result.ties[f.item] = _own_ties(found)
        elif refs := [ref for ref in given.get("refs", ()) if ref in known]:
            result.ties[f.item] = [Tie(ref, "a person", 1.0) for ref in refs]
    for (folder, claimed), held in units.items():
        _unit(folder, set(claimed), held, result)
    result.decisions.sort(key=lambda d: (-d.files, d.folder))
    return result
