"""
Sentence embeddings for Forge's RAG, computed on TRIJYA-3 instead of the
HuggingFace API (whose free tier has a small monthly allowance: a large
re-index used it up in October 2026 and took every bylaws search down).

Runs the SAME models as the HuggingFace API from the official ONNX export in
each model's own repository, with the sentence-transformers settings that
repository publishes (pooling mode, normalisation, max sequence length), read
from its config files rather than hard-coded. For BAAI/bge-small-en-v1.5 this
was checked against vectors the API produced: cosine 1.000000.

Several models can be served at once (NAS_RAG_EMBED_MODELS, comma-separated;
the first is the default). That is what lets a new index be built with a new
model while search keeps using the old one. Forge names the model in every
request, so vectors from two models are never mixed.

ONNX Runtime rather than PyTorch: far smaller, faster on CPU. Each model is
loaded lazily on first use; texts are embedded NAS_RAG_EMBED_MICROBATCH at a
time (memory stays bounded for large models), one request at a time, on
NAS_RAG_EMBED_THREADS CPU threads, so this cannot saturate a box that also
runs other work.
"""
import json
import os
import threading

MODELS = [m.strip() for m in os.environ.get("NAS_RAG_EMBED_MODELS", os.environ.get("NAS_RAG_EMBED_MODEL", "BAAI/bge-small-en-v1.5")).split(",") if m.strip()]
MODEL_ID = MODELS[0]  # the default
THREADS = max(1, int(os.environ.get("NAS_RAG_EMBED_THREADS", "4")))
MICROBATCH = max(1, int(os.environ.get("NAS_RAG_EMBED_MICROBATCH", "16")))
MAX_BATCH = 128
DEVICE = os.environ.get("NAS_RAG_EMBED_DEVICE", "cpu").strip().lower()  # cpu | cuda
GPU_MB = max(512, int(os.environ.get("NAS_RAG_EMBED_GPU_MB", "4096")))
# Each model is downloaded into its own plain folder (real files, side by
# side). Not the HuggingFace cache: it stores files as symlinks into a shared
# blobs folder, and ONNX Runtime refuses a model whose separate weights file
# (onnx/model.onnx_data, used by large models) resolves outside the model's
# own directory ("External data path escapes model directory").
MODEL_DIR = os.path.expanduser(os.environ.get("NAS_RAG_MODEL_DIR", "~/.cache/rag-models"))

_lock = threading.Lock()  # model loading


class _QueueLock:
    """One micro-batch on the model at a time, live searches first.

    The whole-NAS indexer sends 64-passage batches back to back. With one lock
    held per request, a live search's 1-text query waited for the whole batch
    in front of it (about 70 s when the GPU was full and batches ran on the
    CPU), so Forge's 90 s embed timeout was hit and the search failed. Now the
    lock is taken per micro-batch, and a waiting urgent request (a search:
    URGENT_MAX texts or fewer) goes before any waiting bulk one, so a search
    waits for at most one micro-batch. Bulk requests still finish in order.
    """

    def __init__(self):
        self._c = threading.Condition()
        self._busy = False
        self._urgent_waiting = 0

    def acquire(self, urgent):
        with self._c:
            if urgent:
                self._urgent_waiting += 1
            try:
                while self._busy or (not urgent and self._urgent_waiting > 0):
                    self._c.wait()
                self._busy = True
            finally:
                if urgent:
                    self._urgent_waiting -= 1

    def release(self):
        with self._c:
            self._busy = False
            self._c.notify_all()


URGENT_MAX = max(1, int(os.environ.get("NAS_RAG_EMBED_URGENT_MAX", "4")))
_run_lock = _QueueLock()
_states = {}  # model id -> dict(session, tokenizer, pooling, normalize, inputs)


def _providers(ort):
    """CUDA when asked for and available, always with CPU as the fallback.

    NAS_RAG_EMBED_DEVICE=cuda uses the GPU (needs the onnxruntime-gpu package
    with its CUDA/cuDNN extras: `onnxruntime-gpu[cuda,cudnn]`). The GPU on
    TRIJYA-3 is shared with Ollama, so the memory this may take is capped
    (NAS_RAG_EMBED_GPU_MB, default 4096; e5-large needs about 2.2 GB for
    its weights plus room for a 16-text batch); if the GPU cannot be used at all,
    ONNX Runtime runs the same model on the CPU and the vectors are the same.
    """
    if DEVICE != "cuda" or "CUDAExecutionProvider" not in ort.get_available_providers():
        return ["CPUExecutionProvider"]
    try:
        ort.preload_dlls()  # the CUDA/cuDNN libraries installed by the pip extras
    except Exception:
        pass
    return [
        ("CUDAExecutionProvider", {
            "device_id": 0,
            "gpu_mem_limit": GPU_MB * 1024 * 1024,
            "arena_extend_strategy": "kSameAsRequested",
            # Gap F5: no exhaustive cuDNN search (it allocates large scratch
            # buffers outside the arena cap).
            "cudnn_conv_algo_search": "HEURISTIC",
        }),
        "CPUExecutionProvider",
    ]


def _load(model_id, cpu_only=False):
    import numpy as np  # noqa: F401  (fail early if missing)
    import onnxruntime as ort
    from huggingface_hub import hf_hub_download
    from tokenizers import Tokenizer

    local = os.path.join(MODEL_DIR, model_id.replace("/", "__"))
    get = lambda f: hf_hub_download(model_id, f, local_dir=local)  # downloaded once, then reused
    model_path = get("onnx/model.onnx")
    try:
        # Large models keep their weights in a separate file next to the
        # graph; ONNX Runtime finds it there. Small ones have none.
        get("onnx/model.onnx_data")
    except Exception:
        pass
    pooling_cfg = json.load(open(get("1_Pooling/config.json")))
    modules = json.load(open(get("modules.json")))
    st_cfg = json.load(open(get("sentence_bert_config.json")))

    if pooling_cfg.get("pooling_mode_cls_token"):
        pooling = "cls"
    elif pooling_cfg.get("pooling_mode_mean_tokens"):
        pooling = "mean"
    else:
        raise RuntimeError(f"{model_id}: unsupported pooling {pooling_cfg}")
    normalize = any(m.get("type", "").endswith("Normalize") for m in modules)
    max_len = int(st_cfg.get("max_seq_length", 512))

    tok = Tokenizer.from_file(get("tokenizer.json"))
    tok.enable_truncation(max_length=max_len)
    tok.enable_padding()

    opts = ort.SessionOptions()
    opts.intra_op_num_threads = THREADS
    opts.inter_op_num_threads = 1
    providers = ["CPUExecutionProvider"] if cpu_only else _providers(ort)
    sess = ort.InferenceSession(model_path, sess_options=opts, providers=providers)
    return {"session": sess, "model_id": model_id, "tokenizer": tok, "pooling": pooling, "normalize": normalize,
            "inputs": {i.name for i in sess.get_inputs()}, "max_len": max_len}


def info() -> dict:
    """What this box serves, without loading anything (also in /health, gap F6)."""
    return {"model": MODEL_ID, "models": MODELS, "threads": THREADS, "microbatch": MICROBATCH,
            "device": DEVICE, "gpu_mem_limit_mb": GPU_MB if DEVICE == "cuda" else None,
            "loaded": MODEL_ID in _states, "loaded_models": sorted(_states),
            "providers": {m: s["session"].get_providers()[0] for m, s in _states.items()},
            "cpu_fallbacks": dict(_fallbacks), "served": {m: dict(v) for m, v in _served.items()},
            "last_device": dict(_last_device), "last_fallback": dict(_last_fallback) or None}


_fallbacks = {}  # model id -> micro-batches the GPU could not run, done on the CPU
_served = {}  # model id -> {"cuda": micro-batches, "cpu": micro-batches}
_last_device = {}  # model id -> device that served the last micro-batch
_last_fallback = {}  # {"model", "at", "error"} of the latest GPU failure


def _device(sess):
    return "cuda" if sess.get_providers()[0] == "CUDAExecutionProvider" else "cpu"


def _count(model_id, device):
    d = _served.setdefault(model_id, {"cuda": 0, "cpu": 0})
    d[device] = d.get(device, 0) + 1
    _last_device[model_id] = device


def _note_fallback(model_id, err):
    import sys
    import time
    _last_fallback.update({"model": model_id, "at": int(time.time()), "error": f"{type(err).__name__}: {str(err)[:200]}"})
    print(f"rag_embed: GPU failed for {model_id}, served on CPU: {_last_fallback['error']}", file=sys.stderr, flush=True)


def _load_safe(model_id):
    """Gap F6: a GPU that is full when the model first loads must not fail
    every request: the same model is loaded on the CPU instead."""
    try:
        return _load(model_id)
    except Exception as e:
        if DEVICE != "cuda":
            raise
        _note_fallback(model_id, e)
        return _load(model_id, cpu_only=True)


_rebuilt_at = {}  # model id -> time of the last GPU session rebuild


def _is_alloc_error(err):
    m = str(err).lower()
    return "bfc_arena" in m or "failed to allocate" in m or "out of memory" in m or "cudaerrormemoryallocation" in m


def _may_rebuild(model_id):
    import time
    now = time.time()
    if now - _rebuilt_at.get(model_id, 0) < 300:
        return False
    _rebuilt_at[model_id] = now
    return True


_RUN_OPTIONS = None


def _run_options():
    """Shrink the GPU memory pool after each run (ONNX Runtime
    memory.enable_memory_arena_shrinkage), so long bulk runs do not
    fragment it until every batch fails."""
    global _RUN_OPTIONS
    if _RUN_OPTIONS is None:
        import onnxruntime as ort
        ro = ort.RunOptions()
        ro.add_run_config_entry("memory.enable_memory_arena_shrinkage", "gpu:0")
        _RUN_OPTIONS = ro
    return _RUN_OPTIONS


def _run_safe(s, texts):
    """Run on the GPU; if it fails, run the same model on the CPU.

    The GPU on TRIJYA-3 is shared with Ollama (Forgie's model and RIG
    SURVEILLANCE's), and when they hold most of its 12 GB a batch can fail to
    get memory. That must never fail a search, so the batch is done on the
    CPU instead (same model, same vectors, just slower). The CPU copy is
    loaded once, on the first failure. Which device served is counted
    (`served`, `last_device`) and the failure logged (gap F6).
    """
    try:
        out = _run(s, texts)
        _count(s["model_id"], _device(s["session"]))
        return out
    except Exception as e:
        if _device(s["session"]) == "cpu":
            raise
        # A fragmented GPU memory pool (BFC arena) fails every later batch
        # even with free VRAM (8 Dec: hours of bulk ingest, then all CPU).
        # Rebuild the GPU session once (at most every 5 minutes) and retry
        # on the GPU before falling back to the CPU.
        if _is_alloc_error(e) and _may_rebuild(s["model_id"]):
            try:
                fresh = _load(s["model_id"])
                s["session"] = fresh["session"]
                out = _run(s, texts)
                _count(s["model_id"], _device(s["session"]))
                _note_fallback(s["model_id"], RuntimeError(f"GPU session rebuilt after: {e}"))
                return out
            except Exception as e2:
                e = e2
        if "cpu" not in s:
            s["cpu"] = _load(s["model_id"], cpu_only=True)
        _fallbacks[s["model_id"]] = _fallbacks.get(s["model_id"], 0) + 1
        _note_fallback(s["model_id"], e)
        out = _run(s["cpu"], texts)
        _count(s["model_id"], "cpu")
        return out


def _run(s, texts):
    import numpy as np

    enc = s["tokenizer"].encode_batch(texts)
    ids = np.array([e.ids for e in enc], dtype=np.int64)
    mask = np.array([e.attention_mask for e in enc], dtype=np.int64)
    feed = {"input_ids": ids, "attention_mask": mask}
    if "token_type_ids" in s["inputs"]:
        feed["token_type_ids"] = np.array([e.type_ids for e in enc], dtype=np.int64)
    sess = s["session"]
    run_opts = _run_options() if _device(sess) == "cuda" else None
    hidden = sess.run(None, feed, run_opts)[0]  # (batch, seq, dim)
    if s["pooling"] == "cls":
        vec = hidden[:, 0, :]
    else:
        m = mask[:, :, None].astype(hidden.dtype)
        vec = (hidden * m).sum(axis=1) / np.clip(m.sum(axis=1), 1e-9, None)
    if s["normalize"]:
        vec = vec / np.clip(np.linalg.norm(vec, axis=1, keepdims=True), 1e-12, None)
    return vec.astype(float).tolist()


def embed(texts, model=None):
    """List of strings -> list of float lists. Raises on any problem; the
    caller turns that into an HTTP error so Forge falls back to the API."""
    model = model or MODEL_ID
    if model not in MODELS:
        raise LookupError(f"this connector serves {', '.join(MODELS)}, not {model}")
    if not isinstance(texts, list) or not texts or not all(isinstance(t, str) for t in texts):
        raise ValueError("texts must be a non-empty list of strings")
    if len(texts) > MAX_BATCH:
        raise ValueError(f"at most {MAX_BATCH} texts per request")
    with _lock:  # load each model once
        if model not in _states:
            _states[model] = _load_safe(model)
        s = _states[model]
    urgent = len(texts) <= URGENT_MAX
    # Embed in length order: each micro-batch is padded to its longest
    # text, so grouping similar lengths avoids computing on padding (the
    # padding is masked out, so results are the same). Restore the order
    # before returning. One micro-batch at a time on the model (bounded CPU
    # and memory), searches first: see _QueueLock.
    order = sorted(range(len(texts)), key=lambda i: len(texts[i]))
    vecs = [None] * len(texts)
    for i in range(0, len(order), MICROBATCH):
        idx = order[i:i + MICROBATCH]
        _run_lock.acquire(urgent)
        try:
            out = _run_safe(s, [texts[k] for k in idx])
        finally:
            _run_lock.release()
        for j, v in zip(idx, out):
            vecs[j] = v
    return vecs
