"""bge-reranker-v2-m3 cross-encoder (gap C4, plan ST2.4.3).

Model: BAAI/bge-reranker-v2-m3 (Apache-2.0), ONNX export from
onnx-community/bge-reranker-v2-m3-ONNX, run with ONNX Runtime like the
connector's embedder (no PyTorch on the box for this).

Devices:
- GPU: model_fp16.onnx (about 1.1 GB of weights) with the CUDA arena capped at
  RAG_RERANK_GPU_MB (default 1600 MiB: 1400 is too small, the first run fails;
  measured 1.4-1.7 GB used with the CUDA context on 8 Dec, under 2 GB). Loaded only when nvidia-smi shows at least
  cap + RAG_RERANK_GPU_RESERVE_MB (default 2048) free, so ROBIN keeps room to
  grow. Unloaded after RAG_RERANK_IDLE_S (default 600 s) without requests, so
  the VRAM goes back when Forge is quiet.
- CPU: model_int8.onnx on RAG_RERANK_CPU_THREADS (default 6, the Forge CPU
  share in 01-ARCHITECTURE 1.4). Slower, so on the CPU only the first
  RAG_RERANK_CPU_MAX (default 20) passages are scored at 256 tokens; the rest
  keep their fused order after them. Used when the GPU is short, or when a
  GPU run fails (out of memory), never failing the request for that.
"""
from __future__ import annotations

import math
import os
import threading
import time

from . import gpu

REPO = os.environ.get("RAG_RERANK_REPO", "onnx-community/bge-reranker-v2-m3-ONNX")
MODEL_NAME = "BAAI/bge-reranker-v2-m3"
MODEL_DIR = os.path.expanduser(os.environ.get("RAG_MODEL_DIR", "~/.cache/rag-models"))
DEVICE = os.environ.get("RAG_RERANK_DEVICE", "cuda").strip().lower()
GPU_MB = int(os.environ.get("RAG_RERANK_GPU_MB", "1600"))
GPU_RESERVE_MB = int(os.environ.get("RAG_RERANK_GPU_RESERVE_MB", "2048"))
IDLE_S = int(os.environ.get("RAG_RERANK_IDLE_S", "600"))
CPU_THREADS = int(os.environ.get("RAG_RERANK_CPU_THREADS", "6"))
CPU_MAX = int(os.environ.get("RAG_RERANK_CPU_MAX", "20"))
MAX_LEN_GPU = 512
MAX_LEN_CPU = 256
# 4: at 8, 40 real bylaw passages (512 tokens) overflow the 1600 MiB arena;
# at 4 they fit, 1.69 GB total with the CUDA context, 0.42 s (t3, 8 Dec).
BATCH = int(os.environ.get("RAG_RERANK_BATCH", "4"))
MAX_PASSAGES = 100
# T1 (16 Dec), every switch off by default (behaviour as before):
# RAG_RERANK_SORT=1        batches of passages of similar length (less padding,
#                          the same scores; measured faster on t3).
# RAG_RERANK_OOM_RETRY=1   a GPU run that fails is retried once on the GPU one
#                          pair at a time before the GPU copy is dropped (the
#                          1600 MiB arena fails on some 4 x 512-token batches).
# RAG_RERANK_WARMUP_MAX=1  the start-up warm-up runs a full batch of full-length
#                          pairs, so the arena reaches its peak at start and
#                          holds it (ORT's arena does not shrink): the VRAM is
#                          taken while it is free, not mid-request.
# RAG_RERANK_IDLE_S=0      never unload after idle (keep the VRAM reserved).
SORT = os.environ.get("RAG_RERANK_SORT", "0").strip() == "1"
OOM_RETRY = os.environ.get("RAG_RERANK_OOM_RETRY", "0").strip() == "1"
WARMUP_MAX = os.environ.get("RAG_RERANK_WARMUP_MAX", "0").strip() == "1"


class GpuUnavailable(RuntimeError):
    """The request asked for the GPU (require_gpu) and the GPU copy is not available."""

_lock = threading.Lock()
_state: dict = {"gpu": None, "cpu": None, "last_used": 0.0, "gpu_refused": None, "fallbacks": 0,
                "gpu_loaded_at": None, "vram_delta_mb": None}


def _download(name: str) -> str:
    """The model file, downloaded once. A file already on disk is used as is:
    no Hub round trip on every load (the office link is slow and flaky)."""
    local = os.path.join(MODEL_DIR, REPO.replace("/", "__"))
    path = os.path.join(local, name)
    if os.path.isfile(path) and os.path.getsize(path) > 0:
        return path
    from huggingface_hub import hf_hub_download
    return hf_hub_download(REPO, name, local_dir=local)


def _session(model_file: str, cuda: bool):
    import onnxruntime as ort
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = CPU_THREADS
    opts.inter_op_num_threads = 1
    if cuda:
        try:
            ort.preload_dlls()
        except Exception:
            pass
        providers = [("CUDAExecutionProvider", {
            "device_id": 0, "gpu_mem_limit": GPU_MB * 1024 * 1024, "arena_extend_strategy": "kSameAsRequested",
        })]
    else:
        providers = ["CPUExecutionProvider"]
    sess = ort.InferenceSession(_download(model_file), sess_options=opts, providers=providers)
    if cuda and sess.get_providers()[0] != "CUDAExecutionProvider":
        raise RuntimeError("CUDA provider not available")
    return sess


def _tokenizer(max_len: int):
    from tokenizers import Tokenizer
    tok = Tokenizer.from_file(_download("tokenizer.json"))
    tok.enable_truncation(max_length=max_len, strategy="only_second")
    tok.enable_padding()
    return tok


def _gpu_allowed() -> tuple[bool, str]:
    if DEVICE != "cuda":
        return False, "RAG_RERANK_DEVICE is not cuda"
    free = gpu.free_mb()
    if free is None:
        return False, "nvidia-smi unavailable"
    need = GPU_MB + GPU_RESERVE_MB
    if free < need:
        return False, f"only {free} MiB free, need {need} (cap {GPU_MB} + reserve {GPU_RESERVE_MB})"
    return True, f"{free} MiB free"


def _load_gpu():
    ok, why = _gpu_allowed()
    if not ok:
        _state["gpu_refused"] = why
        return None
    try:
        # Files first (the first download takes minutes), so the VRAM sample
        # below brackets only the load and first run.
        _download("onnx/model_fp16.onnx")
        _download("tokenizer.json")
    except Exception as e:
        _state["gpu_refused"] = f"download failed: {type(e).__name__}"
        return None
    before = gpu.free_mb()
    try:
        s = {"session": _session("onnx/model_fp16.onnx", cuda=True), "tok": _tokenizer(MAX_LEN_GPU), "max": None}
    except Exception as e:
        _state["gpu_refused"] = f"load failed: {type(e).__name__}: {str(e)[:120]}"
        return None
    _state["gpu_refused"] = None
    _state["gpu_loaded_at"] = time.time()
    s["vram_before"] = before
    return s


def _load_cpu():
    return {"session": _session("onnx/model_int8.onnx", cuda=False), "tok": _tokenizer(MAX_LEN_CPU), "max": CPU_MAX}


def _order(s, query: str, passages: list[str]) -> list[int]:
    """Indexes in the order they are batched: as given, or (SORT) by token
    length, so a batch pads to a similar length instead of the longest."""
    if not SORT or len(passages) <= BATCH:
        return list(range(len(passages)))
    # Real tokens only: the tokenizer pads every pair of one call to the longest.
    lengths = [sum(e.attention_mask) for e in s["tok"].encode_batch([(query, p) for p in passages])]
    return sorted(range(len(passages)), key=lambda i: (lengths[i], i))


def _run(s, query: str, passages: list[str], batch: int | None = None) -> list[float]:
    import numpy as np
    batch = batch or BATCH
    names = {i.name for i in s["session"].get_inputs()}
    order = _order(s, query, passages)
    scores: list[float | None] = [None] * len(passages)
    for i in range(0, len(order), batch):
        idx = order[i:i + batch]
        enc = s["tok"].encode_batch([(query, passages[j]) for j in idx])
        feed = {"input_ids": np.array([e.ids for e in enc], dtype=np.int64),
                "attention_mask": np.array([e.attention_mask for e in enc], dtype=np.int64)}
        if "token_type_ids" in names:
            feed["token_type_ids"] = np.zeros_like(feed["input_ids"])
        logits = s["session"].run(None, feed)[0]
        for j, x in zip(idx, np.asarray(logits, dtype=np.float32).reshape(-1)):
            scores[j] = float(x)
    return scores  # type: ignore[return-value]


def _sigmoid(x: float) -> float:
    return 1.0 / (1.0 + math.exp(-x)) if x > -60 else 0.0


def rerank(query: str, passages: list[str], require_gpu: bool = False) -> dict:
    """Scores for every passage, in input order: logit and sigmoid (0-1).
    Passages the CPU path did not score get score None (keep fused order).
    require_gpu: raise GpuUnavailable instead of scoring on the CPU (the
    caller has a faster fallback than a 9 s CPU run)."""
    if not isinstance(query, str) or not query.strip():
        raise ValueError("query is required")
    if not isinstance(passages, list) or not all(isinstance(p, str) for p in passages):
        raise ValueError("passages must be a list of strings")
    if len(passages) > MAX_PASSAGES:
        raise ValueError(f"at most {MAX_PASSAGES} passages")
    if not passages:
        return {"scores": [], "device": "none", "ms": 0}
    t0 = time.time()
    with _lock:
        _state["last_used"] = time.time()
        device, logits = None, None
        fresh = _state["gpu"] is None
        if fresh:
            _state["gpu"] = _load_gpu()
        if _state["gpu"] is not None:
            try:
                try:
                    logits = _run(_state["gpu"], query, passages)
                except Exception:
                    if not OOM_RETRY:
                        raise
                    # One retry on the GPU, one pair at a time (the arena is
                    # already allocated; a smaller batch fits where 4 did not).
                    _state["oom_retries"] = _state.get("oom_retries", 0) + 1
                    logits = _run(_state["gpu"], query, passages, batch=1)
                device = "cuda"
                if fresh:
                    # The CUDA arena grows on the first run, so measure after it.
                    # nvidia-smi on WSL lists no per-process use: free-before
                    # minus free-after is the reranker's share (others may move it).
                    after, before = gpu.free_mb(), _state["gpu"].get("vram_before")
                    _state["vram_delta_mb"] = (before - after) if (before is not None and after is not None) else None
            except Exception as e:
                # Out of memory or a driver error: drop the GPU copy (frees its
                # VRAM) and answer from the CPU instead.
                _state["gpu"] = None
                _state["gpu_refused"] = f"run failed: {type(e).__name__}: {str(e)[:120]}"
                _state["fallbacks"] += 1
        if logits is None and require_gpu:
            raise GpuUnavailable(_state["gpu_refused"] or "GPU copy not loaded")
        if logits is None:
            if _state["cpu"] is None:
                _state["cpu"] = _load_cpu()
            n = min(len(passages), _state["cpu"]["max"] or len(passages))
            logits = _run(_state["cpu"], query, passages[:n]) + [None] * (len(passages) - n)
            device = "cpu"
    scores = [None if x is None else {"logit": round(x, 4), "score": round(_sigmoid(x), 6)} for x in logits]
    return {"scores": scores, "device": device, "ms": int((time.time() - t0) * 1000), "model": MODEL_NAME}


def warm_up() -> None:
    """Load the GPU copy at service start (if VRAM allows), so the first
    search does not pay the load. With WARMUP_MAX the warm-up is a full
    batch of full-length pairs, so the arena grows to its peak now and keeps
    that VRAM. Errors are recorded in status(), not raised."""
    try:
        if WARMUP_MAX:
            # A short query (truncation cuts only the passage) and passages
            # longer than MAX_LEN_GPU tokens: every row of the batch is full.
            long = " ".join(["regulation"] * (MAX_LEN_GPU * 2))
            rerank("maximum floor space index on a 12 m road", [long] * BATCH, require_gpu=True)
            _state["warmed_max"] = True
        else:
            rerank("warm up", ["warm up"])
    except Exception as e:
        _state["gpu_refused"] = f"warm-up failed: {type(e).__name__}: {str(e)[:120]}"


def unload_if_idle() -> bool:
    """Free the GPU copy after IDLE_S without requests (IDLE_S <= 0: never).
    Returns True if unloaded."""
    if IDLE_S <= 0:
        return False
    with _lock:
        if _state["gpu"] is not None and time.time() - _state["last_used"] > IDLE_S:
            _state["gpu"] = None
            import gc
            gc.collect()
            return True
    return False


def status() -> dict:
    return {
        "model": MODEL_NAME, "repo": REPO, "device_wanted": DEVICE,
        "gpu_loaded": _state["gpu"] is not None, "cpu_loaded": _state["cpu"] is not None,
        "gpu_cap_mb": GPU_MB, "gpu_reserve_mb": GPU_RESERVE_MB, "gpu_refused": _state["gpu_refused"],
        "vram_delta_mb_at_load": _state["vram_delta_mb"], "gpu_free_mb": gpu.free_mb(),
        "fallbacks": _state["fallbacks"], "idle_unload_s": IDLE_S,
        "oom_retries": _state.get("oom_retries", 0), "warmed_max": bool(_state.get("warmed_max")),
        "sort": SORT, "batch": BATCH,
    }
