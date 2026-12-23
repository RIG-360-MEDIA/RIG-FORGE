"""One way in for web, team chat and WhatsApp: ask a question, open the page behind an answer, say if it was good."""

from __future__ import annotations

import io
import logging
import os
import threading
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any, TypeVar

import psycopg
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .. import secrets_store
from ..answer.engine import Place, Reply, Turn
from ..answer.open import Desk, FirmDesk
from ..config import Settings
from ..index.embed import OwnEmbedder
from ..read.ask import Model, OwnModel
from ..search.found import Hit
from .rooms import Busy, FirmRoom, Plan, Pool
from .sign import FIRM, Gate, Refused

log = logging.getLogger("forge.door")
BIGGEST = 64 * 1024
DOOR_KEY = "door.key"
NAME = r"^[A-Za-z0-9_-]{1,64}$"


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Reader(Strict):
    user: str = Field(pattern=NAME)
    groups: list[str] = Field(default=[], max_length=50)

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


class Question(Strict):
    readers: list[Reader] = Field(min_length=1, max_length=30)  # everyone who will see the answer; the first one asks
    question: str = Field(min_length=1, max_length=4000)
    place: Where | None = None
    project: str | None = Field(default=None, max_length=80)
    before: list[Spoken] = Field(default=[], max_length=10)
    day: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")


class PageAsk(Strict):
    readers: list[Reader] = Field(min_length=1, max_length=30)
    origin: str = Field(pattern="^(law|office|project)$")
    piece: int
    page: int | None = None


class Mark(Strict):
    reader: Reader
    answer: int
    good: bool
    why: str = Field(default="", max_length=2000)


Body = TypeVar("Body", bound=Strict)


def _source(hit: Hit) -> dict[str, Any]:
    return {"origin": hit.origin, "piece": hit.piece, "paper": hit.paper, "page": hit.page, "spots": hit.spots, "dated": hit.dated and hit.dated.isoformat(),
            "clause": hit.clause, "project": hit.project, "standing": hit.words, "place": hit.of_place, "read_from": hit.how}


def _reply(reply: Reply, number: int | None) -> dict[str, Any]:
    place = reply.place
    return {"answer": number, "status": reply.status, "language": reply.language, "text": reply.text, "missing": reply.missing, "warnings": reply.warnings,
            "note": reply.note, "place": place and {"number": place.id, "name": place.name, "not_held": place.not_held},
            "parts": [{"text": part.text, "words": part.shown or part.words, "unclear": part.unclear, "source": _source(part.source),
                       "based_on": [_source(page) for page in part.based_on]} for part in reply.parts],
            "open": reply.open, "looked": reply.looked, "closest": [_source(hit) for hit in reply.closest], "seconds": reply.seconds}


class OneAtATime:
    """The search model is shared by all desks, and used by one of them at a time."""

    def __init__(self, inner: OwnEmbedder) -> None:
        self.inner, self.name, self.dims, self._lock = inner, inner.name, inner.dims, threading.Lock()

    def question(self, text: str) -> Sequence[float]:
        with self._lock:
            return self.inner.question(text)


class Door:
    def __init__(self, settings: Settings, plan: Plan, model: Model, embedder: Any, *, desks: int = 4, wait: float = 20, originals: Sequence[Path] = ()) -> None:
        self.settings, self.plan, self.model = settings, plan, model
        self.originals = [folder.resolve() for folder in originals]
        self.gate = Gate(self._key)
        self.law = Pool(lambda: Desk(plan.law, plan.law_build, model, embedder=embedder, settings=settings), desks, wait)
        self.firms = {key: Pool(lambda one=one: FirmDesk(one.database, one.build, embedder, settings=settings), desks, wait) for key, one in plan.firms.items()}

    def _key(self, firm: str) -> str | None:
        room = self.plan.firms.get(firm)
        return secrets_store.read(self.settings.secrets_dir, room.database, DOOR_KEY) if room else None

    def ask(self, firm: str, asked: Question) -> dict[str, Any]:
        room = self.plan.firms[firm]
        with self.law.desk() as law, self.firms[firm].desk() as own:
            readers = [own.person(reader.names()) for reader in asked.readers]
            project = own.project(readers, asked.project) if asked.project else None
            if asked.project and project is None:
                raise HTTPException(404, "this project is not known, or not everyone here may see it")
            here = self._here(law, asked.place)
            answerer = law.answerer(here, lambda question, also: own.finder.find(readers, question, also, project=project))
            reply = answerer.answer(law.seal(room.in_house), asked.question, here, day=asked.day,
                                    before=[Turn(turn.question, turn.answer) for turn in asked.before])
            return _reply(reply, own.save(asked.readers[0].names(), asked.question, reply, self.model.name))

    @staticmethod
    def _here(law: Desk, where: Where | None) -> Place | None:
        if where is None:
            return None
        if where.number is not None:
            found = law.places.place(where.number, where.not_held) if where.number in law.places.by_id else None
            if found is None:
                raise HTTPException(404, "this place is not known")
            return found
        return law.places.finder(None)(where.name) if where.name else None

    def page(self, firm: str, asked: PageAsk) -> bytes:
        room = self.plan.firms[firm]
        if asked.origin == "law":
            with self.law.desk() as law:
                row = law.chat.execute("SELECT place, media, pages FROM open_page(%s, %s)", (law.seal(room.in_house), asked.piece)).fetchone()
        else:
            with self.firms[firm].desk() as own:
                row = None
                for reader in asked.readers:  # everyone who looks must be allowed to
                    row = own.chat.execute("SELECT place, media, pages FROM open_page(%s, %s)", (own.person(reader.names()).seal, asked.piece)).fetchone()
                    if row is None:
                        break
        if row is None or not row[2] or (asked.page is not None and asked.page not in row[2]):
            raise HTTPException(404, "no such page for you")
        return self._picture(Path(row[0]), asked.page or row[2][0])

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


def create_app(door: Door) -> FastAPI:
    app = FastAPI(title="Forge door", docs_url=None, redoc_url=None, openapi_url=None)

    async def _let_in(request: Request, shape: type[Body]) -> tuple[str, Body]:
        body = b""
        async for chunk in request.stream():
            body += chunk
            if len(body) > BIGGEST:
                raise HTTPException(413, "too long")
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

    @app.post("/v1/page")
    async def page(request: Request) -> Response:
        firm, asked = await _let_in(request, PageAsk)
        return Response(await _work(door.page, firm, asked), media_type="image/png", headers={"Cache-Control": "private, no-store"})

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
    return create_app(Door(settings, plan, OwnModel.from_env(), embedder, desks=int(os.environ.get("FORGE_DOOR_DESKS", "4")), originals=folders))


__all__ = ["FIRM", "Door", "FirmRoom", "create_app", "from_env"]
