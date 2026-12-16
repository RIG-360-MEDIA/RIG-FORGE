"""Unit tests for the reranker's device handling (T1, 16 Dec): no model, no GPU.
A fake ONNX session and tokenizer stand in for the real ones.
Run: python -m unittest discover -s tests   (from services/rag-core)"""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from rag_core import rerank  # noqa: E402


class _Enc:
    def __init__(self, n, width):
        self.ids = list(range(width))
        self.attention_mask = [1] * n + [0] * (width - n)


class _Tok:
    """Tokens = words; pads a batch to its longest pair (as tokenizers does)."""

    def __init__(self):
        self.batches = []

    def encode_batch(self, pairs):
        lens = [len(q.split()) + len(p.split()) for q, p in pairs]
        self.batches.append(lens)
        width = max(lens)
        return [_Enc(n, width) for n in lens]


class _Input:
    def __init__(self, name):
        self.name = name


class _Session:
    """Logit = number of tokens in the row; fails when a batch is wider than `fail_over` rows."""

    def __init__(self, fail_over=None):
        self.fail_over = fail_over
        self.calls = 0

    def get_inputs(self):
        return [_Input("input_ids"), _Input("attention_mask")]

    def run(self, _out, feed):
        import numpy as np
        self.calls += 1
        ids = feed["input_ids"]
        if self.fail_over is not None and ids.shape[0] > self.fail_over:
            raise RuntimeError("BFCArena: Available memory is smaller than requested bytes")
        return [np.array([[float(ids.shape[1])] for _ in range(ids.shape[0])], dtype=np.float32)]


def _reset(gpu=None, cpu=None):
    rerank._state.update({"gpu": gpu, "cpu": cpu, "last_used": 0.0, "gpu_refused": None, "fallbacks": 0,
                          "gpu_loaded_at": None, "vram_delta_mb": None, "oom_retries": 0})


class RunOrder(unittest.TestCase):
    def setUp(self):
        self._sort, self._batch = rerank.SORT, rerank.BATCH

    def tearDown(self):
        rerank.SORT, rerank.BATCH = self._sort, self._batch

    def test_sorted_batches_keep_input_order_of_scores(self):
        rerank.BATCH = 2
        passages = ["a " * 9, "b", "c " * 5, "d d"]
        tok = _Tok()
        s = {"session": _Session(), "tok": tok, "max": None}
        rerank.SORT = False
        plain = rerank._run(s, "q", passages)
        rerank.SORT = True
        tok.batches.clear()
        ranked = rerank._run(s, "q", passages)
        self.assertEqual(len(ranked), 4)
        # Sorted: the two short pairs share a batch, the two long ones the other.
        self.assertEqual(tok.batches[1:], [[2, 3], [6, 10]])
        # Each score belongs to its own passage: the longest passage pads to the widest batch either way.
        self.assertEqual(ranked[0], 10.0)
        self.assertEqual(plain[0], 10.0)
        self.assertEqual(ranked[1], 3.0)  # padded only to its short batch now (was 10)


class DeviceHandling(unittest.TestCase):
    def setUp(self):
        self._saved = (rerank.OOM_RETRY, rerank.BATCH, rerank.IDLE_S, rerank._load_gpu, rerank._load_cpu)

    def tearDown(self):
        rerank.OOM_RETRY, rerank.BATCH, rerank.IDLE_S, rerank._load_gpu, rerank._load_cpu = self._saved
        _reset()

    def _gpu(self, fail_over=None):
        return {"session": _Session(fail_over), "tok": _Tok(), "max": None, "vram_before": None}

    def test_require_gpu_refuses_fast_instead_of_cpu(self):
        rerank._load_gpu = lambda: None
        cpu_used = []
        rerank._load_cpu = lambda: cpu_used.append(1) or {"session": _Session(), "tok": _Tok(), "max": 20}
        _reset()
        with self.assertRaises(rerank.GpuUnavailable):
            rerank.rerank("q", ["p1", "p2"], require_gpu=True)
        self.assertEqual(cpu_used, [])
        out = rerank.rerank("q", ["p1", "p2"])  # default: the CPU path, as before
        self.assertEqual(out["device"], "cpu")

    def test_oom_retry_keeps_the_gpu_copy(self):
        rerank.BATCH = 4
        rerank.OOM_RETRY = True
        gpu = self._gpu(fail_over=1)
        _reset(gpu=gpu)
        out = rerank.rerank("q", ["p"] * 6)
        self.assertEqual(out["device"], "cuda")
        self.assertIs(rerank._state["gpu"], gpu)
        self.assertEqual(rerank._state["oom_retries"], 1)

    def test_without_oom_retry_a_failed_run_drops_to_cpu_as_before(self):
        rerank.BATCH = 4
        rerank.OOM_RETRY = False
        _reset(gpu=self._gpu(fail_over=1))
        rerank._load_cpu = lambda: {"session": _Session(), "tok": _Tok(), "max": 20}
        out = rerank.rerank("q", ["p"] * 6)
        self.assertEqual(out["device"], "cpu")
        self.assertIsNone(rerank._state["gpu"])
        self.assertEqual(rerank._state["fallbacks"], 1)

    def test_failed_run_with_require_gpu_is_refused(self):
        rerank.BATCH = 4
        rerank.OOM_RETRY = False
        _reset(gpu=self._gpu(fail_over=1))
        rerank._load_gpu = lambda: None
        with self.assertRaises(rerank.GpuUnavailable):
            rerank.rerank("q", ["p"] * 6, require_gpu=True)

    def test_idle_zero_never_unloads(self):
        gpu = self._gpu()
        _reset(gpu=gpu)
        rerank.IDLE_S = 0
        self.assertFalse(rerank.unload_if_idle())
        self.assertIs(rerank._state["gpu"], gpu)
        rerank.IDLE_S = 1
        self.assertTrue(rerank.unload_if_idle())  # last_used = 0: idle for ages


if __name__ == "__main__":
    unittest.main()
