"""IndicXlit in its own process (run by rag_core/xlit.py; standalone, Python 3.10).

Why a separate process: ai4bharat-transliteration needs fairseq 0.12.2, which
fails on Python 3.11 ("mutable default ... CommonConfig", a known fairseq
issue), and it pulls PyTorch and TensorFlow. So it lives in its own venv
(~/forge-rag-core/.venv-xlit, Python 3.10) and talks JSON lines over stdin/stdout.

Three shims, all narrow (the third is in main()):
- `urduhack` is replaced by a no-op module: IndicXlit imports it only to
  normalise Urdu (Shahmukhi) input, which Forge never asks for, and its
  import chain breaks on current Keras (keras.src.engine missing).
- CUDA is hidden from PyTorch: transliteration runs on the CPU, so the GPU
  stays for ROBIN and the reranker.

Protocol: one JSON object per line in: {"words": [...], "k": 3}; out:
{"ok": true, "result": {word: [candidates...]}} or {"ok": false, "error": "..."}.
The first line out is {"ready": true} once the model is loaded.
"""
import json
import os
import sys
import types

os.environ["CUDA_VISIBLE_DEVICES"] = ""
sys.modules["urduhack"] = types.SimpleNamespace(normalize=lambda w: w)


def main():
    # The library prints progress to stdout; the protocol gets the real stdout,
    # everything else goes to stderr (the parent's log).
    out = sys.stdout
    sys.stdout = sys.stderr
    import argparse
    import torch
    torch.cuda.is_available = lambda: False
    # PyTorch >= 2.6 loads checkpoints with weights_only=True; fairseq's
    # checkpoint (AI4Bharat's official release) stores its args as an
    # argparse.Namespace. Allow exactly that class, not arbitrary pickles.
    torch.serialization.add_safe_globals([argparse.Namespace])
    torch.set_num_threads(int(os.environ.get("RAG_XLIT_THREADS", "2")))
    from ai4bharat.transliteration import XlitEngine
    engine = XlitEngine("hi", beam_width=10, rescore=True)
    out.write(json.dumps({"ready": True}) + "\n")
    out.flush()
    for line in sys.stdin:
        try:
            req = json.loads(line)
            k = max(1, min(int(req.get("k", 3)), 5))
            result = {}
            for w in req.get("words", [])[:64]:
                if isinstance(w, str) and w.isascii() and w.isalpha() and len(w) <= 40:
                    result[w] = list(engine.translit_word(w, topk=k).get("hi") or [])
            out.write(json.dumps({"ok": True, "result": result}, ensure_ascii=False) + "\n")
        except Exception as e:  # one bad request must not end the worker
            out.write(json.dumps({"ok": False, "error": f"{type(e).__name__}: {str(e)[:200]}"}) + "\n")
        out.flush()


if __name__ == "__main__":
    main()
