#!/usr/bin/env python3
"""
Gaps F5 + F6 drill on TRIJYA-3, in its own process (the live connector is not
touched): load the embedding model on the GPU under Forge's memory cap,
measure the VRAM it takes, then make the GPU fail (simulated CUDA out of
memory) and check that the SAME model answers on the CPU with the same
vectors, and that the fallback is recorded.

    cd ~/nas-connector && NAS_RAG_EMBED_DEVICE=cuda .venv/bin/python ~/forge-ops/scripts/ops/embed-drill.py [model]

Writes ~/forge-ops/embed-drill.json; exit 1 on any failed check.
"""
import json
import os
import subprocess
import sys
import time

sys.path.insert(0, os.path.expanduser("~/nas-connector"))
MODEL = sys.argv[1] if len(sys.argv) > 1 else "intfloat/multilingual-e5-large"
os.environ["NAS_RAG_EMBED_MODELS"] = MODEL
os.environ.setdefault("NAS_RAG_EMBED_DEVICE", "cuda")
import numpy as np  # noqa: E402
import rag_embed  # noqa: E402

OUT = os.path.expanduser("~/forge-ops/embed-drill.json")
TEXTS = [f"passage: Clause {i}. The minimum front setback for a plot of {300 + 50 * i} sq m on a "
         f"{9 + i} m road is {3 + i % 3} m; ground coverage shall not exceed {40 + i}%. " * 6 for i in range(16)]


def vram_used():
    try:
        out = subprocess.run(["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
                             capture_output=True, text=True, timeout=20).stdout
        return float(out.split()[0])
    except Exception:
        return None


class FailingGpu:
    """Stands in for the CUDA session: same providers, every run fails like
    a full GPU."""

    def __init__(self, real):
        self.real = real

    def get_providers(self):
        return self.real.get_providers()

    def get_inputs(self):
        return self.real.get_inputs()

    def run(self, *a, **k):
        raise RuntimeError("CUDA failure 2: out of memory (simulated by embed-drill)")


def main():
    checks = {}
    before = vram_used()
    t0 = time.time()
    gpu_vecs = np.array(rag_embed.embed(TEXTS, MODEL))
    t_gpu = time.time() - t0
    after = vram_used()
    s = rag_embed._states[MODEL]
    provider = s["session"].get_providers()[0]
    checks["gpu_used"] = provider == "CUDAExecutionProvider"
    delta = (after - before) if (after is not None and before is not None) else None
    checks["within_cap"] = delta is not None and delta <= rag_embed.GPU_MB + 1024  # cap + CUDA context/cuDNN
    s["session"] = FailingGpu(s["session"])
    t0 = time.time()
    cpu_vecs = np.array(rag_embed.embed(TEXTS, MODEL))
    t_cpu = time.time() - t0
    cos = (gpu_vecs * cpu_vecs).sum(1) / (np.linalg.norm(gpu_vecs, axis=1) * np.linalg.norm(cpu_vecs, axis=1))
    info = rag_embed.info()
    checks["same_vectors"] = float(cos.min()) > 0.999
    checks["fallback_recorded"] = info["cpu_fallbacks"].get(MODEL, 0) >= 1 and info["last_device"].get(MODEL) == "cpu"
    res = {"at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "model": MODEL, "provider": provider,
           "capMb": rag_embed.GPU_MB, "vramBeforeMb": before, "vramAfterMb": after, "vramDeltaMb": delta,
           "gpuSeconds16": round(t_gpu, 2), "cpuSeconds16": round(t_cpu, 2), "minCosine": round(float(cos.min()), 6),
           "info": {k: info[k] for k in ("served", "last_device", "cpu_fallbacks", "last_fallback")},
           "checks": checks, "ok": all(checks.values())}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as f:
        json.dump(res, f, indent=1)
    print(json.dumps(res))
    sys.exit(0 if res["ok"] else 1)


if __name__ == "__main__":
    main()
