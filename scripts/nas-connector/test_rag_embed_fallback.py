"""Gap F6: python test_rag_embed_fallback.py. When the GPU is busy or out of
memory, the SAME model serves on the CPU, the device is recorded, and /health
can show it. Fault injection with fake sessions (no model, no GPU); the real
model is checked on the box by scripts/ops/embed-drill.py."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ["NAS_RAG_EMBED_MODELS"] = "m"
os.environ["NAS_RAG_EMBED_DEVICE"] = "cuda"
import rag_embed  # noqa: E402


class Sess:
    def __init__(self, provider, fail=None):
        self.provider, self.fail, self.calls = provider, fail, 0

    def get_providers(self):
        return [self.provider, "CPUExecutionProvider"]


def fake_run(s, texts):
    s["session"].calls += 1
    if s["session"].fail:
        raise s["session"].fail
    return [[1.0, float(len(t))] for t in texts]


class Fallback(unittest.TestCase):
    def setUp(self):
        for d in (rag_embed._states, rag_embed._fallbacks, rag_embed._served, rag_embed._last_device, rag_embed._last_fallback, rag_embed._rebuilt_at):
            d.clear()
        rag_embed._run = fake_run
        self.loaded = []

        def fake_load(model_id, cpu_only=False):
            self.loaded.append(cpu_only)
            if not cpu_only and getattr(self, "load_fails", False):
                raise RuntimeError("CUDA failure 2: out of memory")
            prov = "CPUExecutionProvider" if cpu_only else "CUDAExecutionProvider"
            return {"session": Sess(prov, None if cpu_only else getattr(self, "gpu_fail", None)), "model_id": model_id}
        rag_embed._load = fake_load

    def test_gpu_serves_when_healthy(self):
        self.assertEqual(rag_embed.embed(["ab"], "m"), [[1.0, 2.0]])
        info = rag_embed.info()
        self.assertEqual(info["last_device"], {"m": "cuda"})
        self.assertEqual(info["served"]["m"]["cuda"], 1)
        self.assertEqual(info["cpu_fallbacks"], {})
        self.assertIsNone(info["last_fallback"])

    def test_gpu_oom_falls_back_to_cpu_same_answer(self):
        self.gpu_fail = RuntimeError("CUDA out of memory")
        out = rag_embed.embed(["abc", "d"], "m")
        self.assertEqual(out, [[1.0, 3.0], [1.0, 1.0]])
        info = rag_embed.info()
        self.assertEqual(info["last_device"], {"m": "cpu"})
        self.assertEqual(info["cpu_fallbacks"], {"m": 1})
        self.assertIn("out of memory", info["last_fallback"]["error"])
        # On an out-of-memory error the GPU session is rebuilt once and the
        # batch retried on the GPU (fragmented pool, 8 Dec); it still fails
        # here, so the CPU copy is loaded once.
        self.assertEqual(self.loaded, [False, False, True])
        rag_embed.embed(["x"], "m")
        # No second rebuild within 5 minutes: straight to the CPU copy.
        self.assertEqual(self.loaded, [False, False, True])
        self.assertEqual(rag_embed.info()["cpu_fallbacks"], {"m": 2})

    def test_gpu_full_at_load_time_uses_cpu(self):
        self.load_fails = True
        self.assertEqual(rag_embed.embed(["ab"], "m"), [[1.0, 2.0]])
        info = rag_embed.info()
        self.assertEqual(info["providers"], {"m": "CPUExecutionProvider"})
        self.assertEqual(info["last_device"], {"m": "cpu"})
        self.assertIn("out of memory", info["last_fallback"]["error"])

    def test_cpu_failure_is_raised(self):
        self.load_fails = True
        rag_embed.embed(["ab"], "m")
        rag_embed._states["m"]["session"].fail = ValueError("broken model")
        with self.assertRaises(ValueError):
            rag_embed.embed(["ab"], "m")

    def test_info_shows_gpu_cap(self):
        self.assertEqual(rag_embed.info()["gpu_mem_limit_mb"], rag_embed.GPU_MB)


if __name__ == "__main__":
    unittest.main()
