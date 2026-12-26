"""One way in for web, team chat and WhatsApp: ask a question, open the page behind an answer, say if it was good."""

from __future__ import annotations

import inspect
import io
import logging
import os
import re
import threading
from collections.abc import Callable, Sequence
from dataclasses import replace
from pathlib import Path
from typing import Any, TypeVar

import psycopg
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .. import secrets_store
from ..answer.engine import Place, Reply, Turn
from ..answer.open import Desk, FirmDesk
from ..answer.words import say
from ..config import Settings
from ..index.embed import OneAtATime, OwnEmbedder
from ..office.listing import KINDS
from ..read.ask import Model, OwnModel
from ..search.found import Hit
from ..search.office import Person
from ..search.shut import Shut, is_shut
from ..search.pictures import WANTED, Eyes, Picture, kinds_wanted, only_pictures
from . import library
from .appfacts import AppFacts
from .facts import ask_back, facts_for, picked_for, reply_with, understood
from .rooms import Busy, FirmRoom, Plan, Pool
from .sign import FIRM, Gate, Refused
from .states import changes_of, rules_used, states_of
from .words import words_of
from .waiting import Show, Tell, Told, TooMany, Waiting

log = logging.getLogger("forge.door")
BIGGEST = 64 * 1024
BIGGEST_PICTURE = 12 * 1024 * 1024  # 8 MB of picture, written out as text
DOOR_KEY = "door.key"
NAME = r"^[A-Za-z0-9_-]{1,64}$"


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Folder(Strict):
    server: str | None = Field(default=None, max_length=120)  # None: on every server
    folder: str = Field(min_length=1, max_length=1000)


class Reader(Strict):
    user: str = Field(pattern=NAME)
    groups: list[str] = Field(default=[], max_length=50)
    shut: list[Folder] | None = Field(default=None, max_length=300)  # folders the app has shut for this person. Not said: no office file is opened

    def folders(self) -> tuple[Shut, ...] | None:
        return None if self.shut is None else tuple(Shut(one.server, one.folder) for one in self.shut)

    def names(self) -> list[str]:
        return [f"user:{self.user}", *(f"group:{group}" for group in self.groups)]


class Spoken(Strict):
    question: str = Field(max_length=4000)
    answer: str = Field(max_length=8000)


class Where(Strict):
    """name: what the app knows ("Town, State"). number and not_held: as they came back with the last answer."""

    name: str = Field(default="", max_length=120)
    number: int | None = None
    not_held: str = Field(default="", max_length=120)
    country: bool = False  # the rules of the whole country, never those of one state


class Question(Strict):
    readers: list[Reader] = Field(min_length=1, max_length=30)  # everyone who will see the answer; the first one asks
    question: str = Field(min_length=1, max_length=4000)
    place: Where | None = None
    project: str | None = Field(default=None, max_length=80)
    before: list[Spoken] = Field(default=[], max_length=10)
    day: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    grant: str = Field(default="", max_length=4000)  # the app's slip for app facts; handed back as it is
    app_only: bool = False  # answer only if app facts do
    rules_only: bool = False  # the screen of the bylaws: no office files, no pictures, no app facts


class Pickup(Strict):
    user: str = Field(pattern=NAME)  # the one who asked
    ticket: str = Field(min_length=20, max_length=64)


class PageAsk(Strict):
    readers: list[Reader] = Field(min_length=1, max_length=30)
    origin: str = Field(pattern="^(law|office|project)$")
    piece: int
    page: int | None = None


class PictureAsk(Strict):
    readers: list[Reader] = Field(min_length=1, max_length=30)
    picture: int


class Changed(Strict):
    readers: list[Reader] = Field(min_length=1, max_length=30)
    pieces: list[int] = Field(min_length=1, max_length=200)


class Look(Strict):
    readers: list[Reader] = Field(min_length=1, max_length=30)


class Search(Strict):
    readers: list[Reader] = Field(min_length=1, max_length=30)
    question: str = Field(min_length=1, max_length=4000)
    place: Where | None = None  # None: in the one place the question names, else everywhere
    how_many: int = Field(default=12, ge=1, le=30)


class FileSearch(Strict):
    readers: list[Reader] = Field(min_length=1, max_length=30)
    question: str = Field(min_length=1, max_length=4000)
    how_many: int = Field(default=12, ge=1, le=40)


class Papers(Strict):
    readers: list[Reader] = Field(min_length=1, max_length=30)
    place: Where | None = None  # None: all we hold


class PaperAsk(Strict):
    readers: list[Reader] = Field(min_length=1, max_length=30)
    paper: int
    place: int  # as it came with the paper
    first: int = Field(default=1, ge=1)
    last: int = Field(default=library.MOST_PAGES, ge=1)


class Attached(Strict):
    picture: str = Field(min_length=1, max_length=BIGGEST_PICTURE)


class Mark(Strict):
    reader: Reader
    answer: int
    good: bool
    why: str = Field(default="", max_length=2000)


Body = TypeVar("Body", bound=Strict)


_source = library.source_of


def _shown(one: Picture) -> dict[str, Any]:
    server, _, path = one.place.partition("/")
    return {"picture": one.id, "name": one.name, "folder": one.folder, "day": (one.taken or one.changed).isoformat(), "taken": one.taken is not None, "wide": one.wide, "high": one.high,
            "file": {"server": server, "path": f"/{path}"}}


def _said(files: bool, found: bool, language: str) -> str:
    return say(f"{'files' if files else 'pictures'}_{'found' if found else 'none'}", language)


def _language(question: str) -> str:
    """Good enough for one line of text, when no model reads the question."""
    if re.search(r"[\u0900-\u097f]", question):
        return "hi"
    return "hinglish" if re.search(r"\b(dikhao|dikhaiye|dikha|bhejo|chahiye|mujhe|ki|ka|ke|wal[aie]|hai|hain)\b", question, re.I) else "en"


def _reply(reply: Reply, number: int | None) -> dict[str, Any]:
    place = reply.place
    return {"answer": number, "status": reply.status, "language": reply.language, "text": reply.text, "missing": reply.missing, "warnings": reply.warnings,
            "note": reply.note, "place": place and {"number": place.id, "name": place.name, "not_held": place.not_held},
            "places": [{"number": one.id, "name": one.name, "not_held": one.not_held} for one in getattr(reply, "places", ())],  # all that a comparison answers for
            "parts": [{"text": part.text, "words": part.shown or part.words, "unclear": part.unclear, "source": _source(part.source),
                       "based_on": [_source(page) for page in part.based_on]} for part in reply.parts],
            "open": reply.open, "looked": reply.looked, "closest": [_source(hit) for hit in reply.closest], "seconds": reply.seconds}


class Door:
    def __init__(self, settings: Settings, plan: Plan, model: Model, embedder: Any, *, desks: int = 4, wait: float = 20, originals: Sequence[Path] = (), waiting: Waiting | None = None,
                 eyes: Eyes | None = None, app: AppFacts | None = None, states_file: Path | None = None) -> None:
        self.app, self.states_file = app, states_file
        self.waiting = waiting or Waiting(desks)
        self.settings, self.plan, self.model = settings, plan, model
        self.originals = [folder.resolve() for folder in originals]
        self.gate = Gate(self._key)
        self.law = Pool(lambda: Desk(plan.law, plan.law_build, model, embedder=embedder, settings=settings), desks, wait)
        self.firms = {key: Pool(lambda one=one: FirmDesk(one.database, one.build, embedder, settings=settings, eyes=eyes), desks, wait) for key, one in plan.firms.items()}

    def _key(self, firm: str) -> str | None:
        room = self.plan.firms.get(firm)
        return secrets_store.read(self.settings.secrets_dir, room.database, DOOR_KEY) if room else None

    def start(self, firm: str, asked: Question) -> str:
        """The question goes into the line, the ticket goes back at once."""
        return self.waiting.start(firm, asked.readers[0].user, lambda tell, show: self._told(firm, asked, tell, show))

    def _told(self, firm: str, asked: Question, tell: Tell, show: Show) -> dict[str, Any]:
        """The same answers to the same troubles as on the straight way in, for somebody who comes back later."""
        try:
            return self._answer(firm, asked, tell, show)
        except Busy:
            raise Told(429, "busy, try again in a moment") from None
        except HTTPException as problem:
            raise Told(problem.status_code, str(problem.detail)) from None
        except psycopg.errors.RaiseException as problem:
            log.warning("the database refused: %s", problem.diag.message_primary)
            raise Told(403, "not allowed") from None

    def ask(self, firm: str, asked: Question) -> dict[str, Any]:
        self.waiting.count(firm, asked.readers[0].user)
        return self._answer(firm, asked)

    def _answer(self, firm: str, asked: Question, tell: Tell | None = None, show: Show | None = None) -> dict[str, Any]:
        room = self.plan.firms[firm]
        picked = picked_for(None if asked.rules_only else self.app, self.model, asked.question, asked.grant)
        if picked.unsure and not picked.papers:
            return ask_back(picked)
        facts, failed = facts_for(self.app, firm, picked, asked.grant)
        if (facts or failed) and not picked.papers or failed and asked.app_only:
            return reply_with(facts, failed, understood(picked))
        if asked.app_only:  # the chat of the app goes on with it as always
            return {**reply_with([], False), "status": "no_model"}
        with self.law.desk() as law, self.firms[firm].desk() as own:
            readers = [own.person(reader.names(), reader.folders()) for reader in asked.readers]
            project = own.project(readers, asked.project) if asked.project else None
            if asked.project and project is None:
                raise HTTPException(404, "this project is not known, or not everyone here may see it")
            here = self._here(law, asked.place)
            kinds = kinds_wanted(asked.question) if only_pictures(asked.question) and not asked.rules_only else ()
            files = own.finder.files(readers, asked.question, [ending for ending, kind in KINDS.items() if kind in kinds]) if kinds else []
            pictures = None if asked.rules_only else self._pictures(own, readers, asked.question, kinds, files)
            if pictures is not None and only_pictures(asked.question):
                language = _language(asked.question)
                reply = Reply("pictures" if pictures or files else "not_found", language, _said(bool(kinds), bool(pictures or files), language), place=here, closest=files,
                              note=say("files_note" if kinds else "pictures_note", language) if pictures or files else "")
                number = own.save(asked.readers[0].names(), asked.question, reply, "pictures")
                return {**_reply(reply, number), "pictures": [_shown(one) for one in pictures], "held": law.places.holds(here), "facts": facts, "library": self._library(law)}
            answerer = law.answerer(here, None if asked.rules_only else lambda question, also: own.finder.find(readers, question, also, project=project))
            early = _early(answerer.answer, show)
            reply = answerer.answer(law.seal(room.in_house), asked.question, here, day=asked.day, tell=tell, **early,
                                    before=[Turn(turn.question, turn.answer) for turn in asked.before])
            if pictures and reply.status == "not_found":
                reply = replace(reply, text=say("pictures_too", reply.language), note=say("pictures_note", reply.language))
            return {**_reply(reply, own.save(asked.readers[0].names(), asked.question, reply, self.model.name)), "pictures": [_shown(one) for one in pictures or []],
                    "held": law.places.holds(reply.place or here), "facts": facts, "library": self._library(law),
                    "rules": rules_used(law, law.seal(room.in_house), [hit for part in reply.parts for hit in (part.source, *part.based_on)])}

    def states(self, firm: str) -> dict[str, Any]:
        with self.law.desk() as law:
            return {"library": self._library(law), "states": states_of(law.places, self.states_file)}

    def changed(self, firm: str, asked: Changed) -> dict[str, Any]:
        room = self.plan.firms[firm]
        with self.law.desk() as law:
            return {"changes": changes_of(law, law.seal(room.in_house), asked.pieces)}

    def search(self, firm: str, asked: Search) -> dict[str, Any]:
        room = self.plan.firms[firm]
        with self.law.desk() as law:
            place = library.meant(law.places, asked.question) if asked.place is None else None
            place = place or self._where(law, asked.place)
            return {"library": self._library(law), "place": place.name, "held": law.places.holds(place), "passages": library.search(law, law.seal(room.in_house), asked.question, place, asked.how_many)}

    def papers(self, firm: str, asked: Papers) -> dict[str, Any]:
        room = self.plan.firms[firm]
        with self.law.desk() as law:
            place = self._where(law, asked.place)
            return {"library": self._library(law), "place": place.name, "papers": library.papers(law, law.seal(room.in_house), place, library.country_of(law.places))}

    def paper(self, firm: str, asked: PaperAsk) -> dict[str, Any]:
        room = self.plan.firms[firm]
        with self.law.desk() as law:
            if asked.place not in law.places.by_id:
                raise HTTPException(404, "this place is not known")
            return library.paper(law, law.seal(room.in_house), asked.paper, asked.place, asked.first, max(asked.first, asked.last))

    def passage(self, firm: str, asked: PageAsk) -> dict[str, Any]:
        """The words of one passage, for the page that shows where an answer comes from."""
        got = None
        if asked.origin == "law":
            with self.law.desk() as law:
                country = library.country_of(law.places)
                got = library.passage(law, law.seal(self.plan.firms[firm].in_house), asked.piece, country) if country is not None else None
        else:
            with self.firms[firm].desk() as own:
                got = library.office_passage(own, [own.person(reader.names(), reader.folders()) for reader in asked.readers], asked.piece)
        if got is None:
            raise HTTPException(404, "no such page for you")
        return got

    def files(self, firm: str, asked: FileSearch) -> dict[str, Any]:
        with self.firms[firm].desk() as own:
            return {"files": library.office_files(own, [own.person(reader.names(), reader.folders()) for reader in asked.readers], asked.question, asked.how_many)}

    def _where(self, law: Desk, where: Where | None) -> Place:
        """A place that was named and is not known is said, never searched somewhere else."""
        if where is None:
            country = library.country_of(law.places)
            place = law.places.place(country) if country is not None else None
        else:
            place = self._here(law, where)
        if place is None:
            raise HTTPException(404, "this place is not known")
        return place

    def _library(self, law: Desk) -> dict[str, Any]:
        """Which library answered and how much is in it: the app takes no answer from a wrong or an empty one."""
        return {"name": self.plan.law, "states": len(law.places.held())}

    @staticmethod
    def _pictures(own: FirmDesk, readers: Sequence[Person], question: str, kinds: Sequence[str] = (), files: Sequence[Hit] = ()) -> list[Picture] | None:
        """None: not asked for, or not possible now. Trouble with pictures never costs the answer."""
        if own.pictures is None or not (kinds or WANTED.search(question)):
            return None
        try:
            return own.pictures.find(readers, question, files=[hit.file for hit in files])
        except psycopg.errors.RaiseException:
            raise
        except Exception:
            log.exception("the pictures could not be searched")
            return None

    def picture(self, firm: str, asked: PictureAsk) -> bytes:
        with self.firms[firm].desk() as own:
            small = own.pictures and own.pictures.small([own.person(reader.names(), reader.folders()) for reader in asked.readers], asked.picture)
        if not small:
            raise HTTPException(404, "no such picture for you")
        return small

    @staticmethod
    def _here(law: Desk, where: Where | None) -> Place | None:
        if where is None:
            return None
        if where.country:
            if (country := library.country_of(law.places)) is None:
                raise HTTPException(404, "this place is not known")
            return replace(law.places.place(country), alone=True)
        if where.number is not None:
            found = law.places.place(where.number, where.not_held) if where.number in law.places.by_id else None
            if found is None:
                raise HTTPException(404, "this place is not known")
            return found
        return law.places.finder(None)(where.name) if where.name else None

    def page(self, firm: str, asked: PageAsk) -> bytes | dict[str, Any]:
        """The picture of the page. An original that stays on the office drive is not here: then where it lies, and the app opens it with its own rules."""
        room = self.plan.firms[firm]
        if asked.origin == "law":
            with self.law.desk() as law:
                row = law.chat.execute("SELECT place, media, pages FROM open_page(%s, %s)", (law.seal(room.in_house), asked.piece)).fetchone()
        else:
            with self.firms[firm].desk() as own:
                row = None
                for reader in asked.readers:  # everyone who looks must be allowed to
                    row = own.chat.execute("SELECT place, media, pages FROM open_page(%s, %s)", (own.person(reader.names()).seal, asked.piece)).fetchone()
                    if row is None or is_shut(row[0], reader.folders()):
                        row = None
                        break
        if row is None or not row[2] or (asked.page is not None and asked.page not in row[2]):
            raise HTTPException(404, "no such page for you")
        number = asked.page or row[2][0]
        if asked.origin != "law" and "/" in row[0] and not row[0].startswith("/"):
            server, _, path = row[0].partition("/")
            return {"file": {"server": server, "path": f"/{path}", "page": number if row[1] == "pdf" else None}}
        return self._picture(Path(row[0]), number)

    def _picture(self, file: Path, page: int) -> bytes:
        file = file.resolve()
        if not any(file.is_relative_to(folder) for folder in self.originals) or not file.is_file() or file.suffix.lower() != ".pdf":
            raise HTTPException(404, "the original is not on this server")
        import pypdfium2 as pdfium

        with DRAWING:  # the PDF library is not made for two threads at once
            doc = pdfium.PdfDocument(str(file))
            try:
                sheet = doc[page - 1]
                scale = min(150 / 72, 2400 / max(sheet.get_size()))
                out = io.BytesIO()
                sheet.render(scale=scale).to_pil().save(out, "PNG")
            finally:
                doc.close()
        return out.getvalue()

    def mark(self, firm: str, given: Mark) -> None:
        with self.firms[firm].desk() as own:
            try:
                own.app.execute("SELECT save_feedback(%s, %s, %s, %s)", (own.person(given.reader.names()).seal, given.answer, given.good, given.why))
            except psycopg.errors.RaiseException:
                raise HTTPException(404, "no such answer of yours") from None


DRAWING = threading.Lock()


def _early(answer: Callable[..., Any], show: Show | None) -> dict[str, Any]:
    """Early pages, when the one who answers can give them: only pages of the library, never of the office."""
    if show is None or "show" not in inspect.signature(answer).parameters:
        return {}
    return {"show": lambda hits: show([_source(hit) for hit in hits if hit.origin == "law"])}


def create_app(door: Door) -> FastAPI:
    app = FastAPI(title="Forge door", docs_url=None, redoc_url=None, openapi_url=None)

    async def _let_in(request: Request, shape: type[Body], most: int = BIGGEST) -> tuple[str, Body]:
        said = request.headers.get("content-length", "")
        if said.isdigit() and int(said) > most:
            raise HTTPException(413, "too long")
        if most > BIGGEST and not request.headers.get("x-forge-firm"):
            raise HTTPException(401, "not let in")  # a big body is not even read without a signature to check it with
        held = bytearray()
        async for chunk in request.stream():
            held += chunk
            if len(held) > most:
                raise HTTPException(413, "too long")
        body = bytes(held)
        try:
            firm = door.gate.check(request.headers, request.url.path, body)
        except Refused:
            log.warning("a request was refused at the door")
            raise HTTPException(401, "not let in") from None
        try:
            return firm, shape.model_validate_json(body)
        except ValidationError as problem:
            raise HTTPException(422, [{"where": ".".join(map(str, e["loc"])), "what": e["msg"]} for e in problem.errors()][:10]) from None

    async def _work(what: Callable[..., Any], *given: Any) -> Any:
        try:
            return await run_in_threadpool(what, *given)
        except Busy:
            raise HTTPException(429, "busy, try again in a moment") from None
        except TooMany as problem:
            raise HTTPException(429, str(problem)) from None
        except HTTPException:
            raise
        except psycopg.errors.RaiseException as problem:  # the database said no: a wrong name or a group that is not open
            log.warning("the database refused: %s", problem.diag.message_primary)
            raise HTTPException(403, "not allowed") from None
        except Exception:
            log.exception("a request failed")  # the reason stays on the server
            raise HTTPException(500, "something went wrong here") from None

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"door": "open"}

    @app.post("/v1/ask")
    async def ask(request: Request) -> dict[str, Any]:
        firm, asked = await _let_in(request, Question)
        return await _work(door.ask, firm, asked)

    @app.post("/v1/start", status_code=202)
    async def start(request: Request) -> dict[str, str]:
        """For questions that may take minutes: a ticket now, the answer at /v1/look."""
        firm, asked = await _let_in(request, Question)
        return {"ticket": await _work(door.start, firm, asked)}

    @app.post("/v1/look")
    async def look(request: Request) -> dict[str, Any]:
        firm, given = await _let_in(request, Pickup)
        got = door.waiting.look(firm, given.user, given.ticket)
        if got is None:
            raise HTTPException(404, "no such ticket of yours")
        return got

    @app.post("/v1/page")
    async def page(request: Request) -> Response:
        firm, asked = await _let_in(request, PageAsk)
        got = await _work(door.page, firm, asked)
        headers = {"Cache-Control": "private, no-store"}
        return JSONResponse(got, headers=headers) if isinstance(got, dict) else Response(got, media_type="image/png", headers=headers)

    @app.post("/v1/picture")
    async def picture(request: Request) -> Response:
        """The small copy. The original stays on the office drive, and the app opens it there with its own rules."""
        firm, asked = await _let_in(request, PictureAsk)
        return Response(await _work(door.picture, firm, asked), media_type="image/jpeg", headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})

    @app.post("/v1/words")
    async def words(request: Request) -> dict[str, Any]:
        _, asked = await _let_in(request, Attached, BIGGEST_PICTURE)
        text = await _work(words_of, asked.picture)
        if text is None:
            raise HTTPException(422, "not a picture that can be read")
        return {"text": text}

    @app.post("/v1/states")
    async def states(request: Request) -> dict[str, Any]:
        firm, _ = await _let_in(request, Look)
        return await _work(door.states, firm)

    @app.post("/v1/changed")
    async def changed(request: Request) -> dict[str, Any]:
        firm, asked = await _let_in(request, Changed)
        return await _work(door.changed, firm, asked)

    @app.post("/v1/search")
    async def search(request: Request) -> dict[str, Any]:
        firm, asked = await _let_in(request, Search)
        return await _work(door.search, firm, asked)

    @app.post("/v1/papers")
    async def papers(request: Request) -> dict[str, Any]:
        firm, asked = await _let_in(request, Papers)
        return await _work(door.papers, firm, asked)

    @app.post("/v1/paper")
    async def paper(request: Request) -> dict[str, Any]:
        firm, asked = await _let_in(request, PaperAsk)
        return await _work(door.paper, firm, asked)

    @app.post("/v1/passage")
    async def passage(request: Request) -> dict[str, Any]:
        firm, asked = await _let_in(request, PageAsk)
        return await _work(door.passage, firm, asked)

    @app.post("/v1/files")
    async def files(request: Request) -> dict[str, Any]:
        firm, asked = await _let_in(request, FileSearch)
        return await _work(door.files, firm, asked)

    @app.post("/v1/mark")
    async def mark(request: Request) -> dict[str, bool]:
        firm, given = await _let_in(request, Mark)
        await _work(door.mark, firm, given)
        return {"kept": True}

    return app


def from_env() -> FastAPI:
    """Started with: uvicorn --factory forge_memory.door.app:from_env --workers 1 (one process: it remembers used requests)."""
    logging.basicConfig(level=logging.INFO)
    settings, plan = Settings.from_env(), Plan.read(Path(os.environ["FORGE_DOOR_FILE"]))
    folders = [Path(p) for p in os.environ.get("FORGE_ORIGINALS", "").split(":") if p]
    embedder = OneAtATime(OwnEmbedder(os.environ.get("FORGE_SEARCH_MODEL", "e5-large")))
    door = Door(settings, plan, OwnModel.from_env(), embedder, desks=int(os.environ.get("FORGE_DOOR_DESKS", "4")), originals=folders, eyes=_eyes(),
                states_file=Path(os.environ["FORGE_STATES_FILE"]) if os.environ.get("FORGE_STATES_FILE") else None)
    if site := os.environ.get("FORGE_APP_URL"):  # without it the door has no app facts
        door.app = AppFacts(site, door._key)
    return create_app(door)


def _eyes() -> Eyes | None:
    if not os.environ.get("FORGE_EYES_MODEL"):
        return None
    from ..index.eyes import Eyes as Own

    return Own(device="cpu")


__all__ = ["FIRM", "Door", "FirmRoom", "create_app", "from_env"]
