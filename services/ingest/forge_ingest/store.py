"""Embedding (connector /embed) and the versioned Qdrant collection (gap E8).

Writes go ONLY to a collection named <corpus>__e5__<chunker>__<yyyymmdd>;
any other name is refused before a request is made, so the live collections
(trijya_bylaws_e5, nas_documents_e5) and the dev copies can never be written
by this service. A build never edits a sealed collection: a new build gets a
new name (add a suffix such as 20261208b for a second build on one day).
"""
from __future__ import annotations

import hashlib
import json
import re
import shutil
import subprocess
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

VERSIONED = re.compile(r"^[a-z][a-z0-9]{1,30}__e5__[a-z][a-z0-9]{1,20}__\d{8}[a-z]?$")
IST = timezone(timedelta(hours=5, minutes=30))


class RefusedWrite(RuntimeError):
    pass


def check_versioned(collection: str) -> str:
    if not VERSIONED.match(collection or ""):
        raise RefusedWrite(f"refusing to write to '{collection}': not a versioned collection name (<corpus>__e5__<chunker>__<yyyymmdd>)")
    return collection


def collection_name(corpus: str, chunker: str, day: str) -> str:
    return check_versioned(f"{corpus}__e5__{chunker}__{day}")


def point_id(org: str, server: str, path: str, index: int) -> str:
    """Same id scheme as lib/rag/qdrant.ts pointId and nas_indexer.point_id."""
    h = hashlib.sha256(f"{org}:{server}:{path}:{index}".encode()).hexdigest()
    return f"{h[0:8]}-{h[8:12]}-{h[12:16]}-{h[16:20]}-{h[20:32]}"


def _http(method: str, url: str, body=None, headers=None, timeout: int = 300):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={"Content-Type": "application/json", **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read() or b"{}")


class Qdrant:
    def __init__(self, url: str, key_file: str):
        self.url = url
        with open(key_file) as f:
            self._key = f.read().strip()

    def call(self, method: str, path: str, body=None, timeout: int = 300):
        return _http(method, self.url + path, body, {"api-key": self._key}, timeout)

    def exists(self, collection: str) -> bool:
        try:
            self.call("GET", f"/collections/{collection}")
            return True
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return False
            raise

    def info(self, collection: str) -> dict:
        return self.call("GET", f"/collections/{collection}")["result"]

    def count(self, collection: str, flt=None) -> int:
        body = {"exact": True, **({"filter": flt} if flt else {})}
        return int(self.call("POST", f"/collections/{collection}/points/count", body)["result"]["count"])

    def ensure_versioned(self, collection: str, dim: int):
        check_versioned(collection)
        if not self.exists(collection):
            try:
                self.call("PUT", f"/collections/{collection}", {
                    "vectors": {"size": dim, "distance": "Cosine", "on_disk": True},
                    "on_disk_payload": True,
                })
            except urllib.error.HTTPError as e:
                if e.code != 409:  # 409: another shard created it a moment ago
                    raise
        size = self.info(collection)["config"]["params"]["vectors"]["size"]
        if size != dim:
            raise RefusedWrite(f"{collection} has {size}-dim vectors, this build makes {dim}")
        for field, schema in (("organizationId", "keyword"), ("server", "keyword"), ("path", "keyword"),
                              ("chunkIndex", "integer"), ("docId", "keyword"), ("kind", "keyword"),
                              ("jurisdictionState", "keyword"), ("sha256", "keyword"), ("page", "integer")):
            self.call("PUT", f"/collections/{collection}/index?wait=true", {"field_name": field, "field_schema": schema})

    def delete_doc(self, collection: str, doc_key: dict):
        check_versioned(collection)
        must = [{"key": k, "match": {"value": v}} for k, v in doc_key.items()]
        self.call("POST", f"/collections/{collection}/points/delete?wait=true", {"filter": {"must": must}})

    def upsert(self, collection: str, points: list):
        check_versioned(collection)
        for i in range(0, len(points), 128):
            self.call("PUT", f"/collections/{collection}/points?wait=true", {"points": points[i:i + 128]}, timeout=600)

    def aliases(self) -> dict:
        res = self.call("GET", "/aliases")["result"]["aliases"]
        return {a["alias_name"]: a["collection_name"] for a in res}

    def swap_alias(self, alias: str, collection: str):
        actions = []
        if alias in self.aliases():
            actions.append({"delete_alias": {"alias_name": alias}})
        actions.append({"create_alias": {"collection_name": collection, "alias_name": alias}})
        self.call("POST", "/collections/aliases", {"actions": actions})


def gpu_busy_pct() -> int:
    """GPU utilisation now (0 when nvidia-smi is missing)."""
    exe = shutil.which("nvidia-smi")
    if not exe:
        return 0
    try:
        out = subprocess.run([exe, "--query-gpu=utilization.gpu", "--format=csv,noheader,nounits"],
                             capture_output=True, text=True, timeout=10).stdout
        return max(int(x) for x in out.split() if x.strip().isdigit())
    except Exception:
        return 0


def is_night(now: datetime | None = None) -> bool:
    h = (now or datetime.now(IST)).astimezone(IST).hour
    return h >= 22 or h < 7


def bulk_gpu_allowed(night_only: bool, now: datetime | None = None) -> bool:
    """Decision D-3: may bulk embedding use the shared GPU now?"""
    return not night_only or is_night(now)


def seconds_to_night(now: datetime | None = None) -> int:
    """Seconds until 22:00 IST (0 at night)."""
    t = (now or datetime.now(IST)).astimezone(IST)
    if is_night(t):
        return 0
    start = t.replace(hour=22, minute=0, second=0, microsecond=0)
    return int((start - t).total_seconds())


class Embedder:
    """multilingual-e5-large through the connector, "passage: " prefix. Small
    batches by day, larger at night; waits while the shared GPU is busy or the
    connector is slow (a live search is in front), and backs off on errors."""

    def __init__(self, settings, log=print):
        self.s = settings
        self.log = log
        self.latencies: list = []
        self.waited_s = 0.0
        self._checked = 0.0
        self._cpu_seen = None

    def _batch_size(self) -> int:
        return self.s.embed_batch_night if is_night() else self.s.embed_batch_day

    def _busy(self) -> int:
        """Sustained GPU use: the lowest of three readings a second apart, so
        the spike from our own last batch does not count as someone else."""
        lows = []
        for k in range(3):
            lows.append(gpu_busy_pct())
            if lows[-1] < self.s.gpu_busy_pct:
                break
            time.sleep(1)
        return min(lows)

    def _wait_for_night(self):
        """D-3: by day, bulk embedding waits for the night window."""
        if bulk_gpu_allowed(getattr(self.s, "gpu_night_only", False)):
            return
        wait = seconds_to_night()
        self.log(f"  D-3: bulk GPU work waits for night (22:00 IST), {wait // 60} min")
        while not bulk_gpu_allowed(self.s.gpu_night_only):
            time.sleep(min(300, max(30, seconds_to_night())))
        self.waited_s += wait

    def _wait_for_room(self):
        self._wait_for_night()
        if time.time() - self._checked < 30:
            return
        self._checked = time.time()
        waited = 0
        while waited < 600:
            busy = self._busy()
            if busy < self.s.gpu_busy_pct:
                break
            time.sleep(15)
            waited += 15
        if waited:
            self.waited_s += waited
            self.log(f"  embed waited {waited}s for the GPU (last reading {busy}%)")
        self._wait_while_connector_on_cpu()

    def _connector_on_cpu(self) -> bool:
        """The connector falls back to CPU when its CUDA run fails (seen on
        8 Dec: every micro-batch, GPU memory taken by other work). On CPU a
        micro-batch takes ~5-10 s and a live search waits behind it."""
        try:
            info = _http("GET", self.s.connector_url + "/embed/info", timeout=30)
        except Exception:
            return False
        served = (info.get("served") or {}).get(self.s.embed_model) or {}
        last = (info.get("last_device") or {}).get(self.s.embed_model)
        cpu_now = served.get("cpu", 0)
        grew = self._cpu_seen is not None and cpu_now > self._cpu_seen
        self._cpu_seen = cpu_now
        return last == "cpu" or grew

    def _wait_while_connector_on_cpu(self):
        """By day, bulk embedding waits while the connector embeds on CPU, so
        live searches are not slowed; at night (IST) it goes on."""
        waited = 0
        while not is_night() and self._connector_on_cpu():
            if waited % 600 == 0:
                self.log(f"  connector is embedding on CPU: bulk paused for live search ({waited}s so far)")
            time.sleep(60)
            waited += 60
        self.waited_s += waited

    def embed(self, texts: list) -> list:
        out = []
        i = 0
        while i < len(texts):
            n = self._batch_size()
            batch = [self.s.passage_prefix + t for t in texts[i:i + n]]
            self._wait_for_room()
            # A connector restart (deploys by other work on the box) drops the
            # request: short timeout, up to ~25 minutes of retries in total.
            for attempt in range(10):
                t0 = time.time()
                try:
                    r = _http("POST", self.s.connector_url + "/embed", {"model": self.s.embed_model, "texts": batch}, timeout=180)
                    break
                except Exception as e:
                    if attempt == 9:
                        raise
                    pause = min(300, 10 * 2 ** attempt)
                    self.log(f"embed failed ({type(e).__name__}); retry in {pause}s")
                    time.sleep(pause)
                    self.waited_s += pause
            took = time.time() - t0
            vecs = r.get("vectors") or []
            if len(vecs) != len(batch) or any(len(v) != self.s.embed_dim for v in vecs):
                raise RuntimeError(f"embedding returned {len(vecs)} vectors, wanted {len(batch)} x {self.s.embed_dim}")
            out.extend(vecs)
            i += len(batch)
            if i % 500 < len(batch):
                self.log(f"  embedded {i}/{len(texts)}")
            self.latencies.append(took / max(1, len(batch)))
            med = sorted(self.latencies[-50:])[len(self.latencies[-50:]) // 2]
            # Live searches already jump the connector's queue (urgent lane), so
            # queueing behind other bulk work is not a reason to stop; only a
            # model that has become slow for everyone (CPU fallback) is.
            if len(self.latencies) > 10 and took > 20 and took / len(batch) > 3 * med:
                time.sleep(5)
                self.waited_s += 5
        return out
