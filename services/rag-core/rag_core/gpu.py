"""GPU memory checks. The RTX 3080 Ti on TRIJYA-3 is shared with ROBIN's
speech-to-text and the connector's embedder: Forge's reranker may load on it
only when enough is free, and never takes more than its cap."""
from __future__ import annotations

import subprocess


def free_mb() -> int | None:
    """Free VRAM on GPU 0 in MiB, or None when nvidia-smi is missing or fails."""
    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.free", "--format=csv,noheader,nounits", "-i", "0"],
            capture_output=True, text=True, timeout=5, check=True,
        ).stdout.strip()
        return int(out.splitlines()[0])
    except Exception:
        return None


def used_by_pid(pid: int) -> int | None:
    """VRAM used by one process in MiB (None when unknown, 0 when not on the GPU)."""
    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-compute-apps=pid,used_memory", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=5, check=True,
        ).stdout
    except Exception:
        return None
    for line in out.splitlines():
        parts = [p.strip() for p in line.split(",")]
        if len(parts) == 2 and parts[0] == str(pid):
            try:
                return int(parts[1])
            except ValueError:
                return None
    return 0
