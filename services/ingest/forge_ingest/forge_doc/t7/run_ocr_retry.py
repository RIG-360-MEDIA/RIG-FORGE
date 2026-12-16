"""RETRY copy of run_ocr.py (the running original is untouched): adds REP_PEN (repetition_penalty) and records retry settings.
Original doc: RIG Forge dots.ocr re-read runner (t7). Resumable, STOP-file aware, atomic per-page output.
usage: run_ocr.py <runroot> <page-list.jsonl> [--limit N] [--out OUTDIR]
env: BATCH (default 1), MEM_FRACTION (default 0.8), MAX_NEW (default 8192), DPI (200)
Page list rows: {pdf: <file name>, page: <1-based>, tier, reason}; PDFs live in <runroot>/pdfs/.
Output: <out>/<pdfstem>/p<NNNN>.json (written LAST = done marker) and p<NNNN>.md.
"""
import argparse, fcntl, json, os, signal, sys, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "pylib"))
BAKE = os.path.expanduser("~/forge-ocr-bakeoff-20261216")
ap = argparse.ArgumentParser(); ap.add_argument("root"); ap.add_argument("plist")
ap.add_argument("--limit", type=int, default=0); ap.add_argument("--out", default=None)
a = ap.parse_args()
ROOT = os.path.abspath(a.root); OUT = a.out or os.path.join(ROOT, "out")
STOP = os.path.join(ROOT, "STOP"); LOCK = os.path.expanduser("~/collect-spikes/gpu.lock")
BATCH = int(os.environ.get("BATCH", "1")); DPI = int(os.environ.get("DPI", "200"))
MAXNEW = int(os.environ.get("MAX_NEW", "6144")); REP_PEN = float(os.environ.get("REP_PEN", "1.05"))
import pymupdf, torch
from PIL import Image
from transformers import AutoConfig, AutoModelForCausalLM, AutoProcessor
from qwen_vl_utils import process_vision_info
PROMPT = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "prompt.txt"), encoding="utf-8").read()
term = {"v": False}
def _sig(*_): term["v"] = True
signal.signal(signal.SIGTERM, _sig); signal.signal(signal.SIGINT, _sig)
def log(*x): print(time.strftime("%H:%M:%S"), *x, flush=True)

def stem(p): return os.path.splitext(p)[0]
def paths(r):
    d = os.path.join(OUT, stem(r["pdf"])); b = os.path.join(d, "p%04d" % r["page"])
    return d, b + ".json", b + ".md"
def atomic(path, text):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f: f.write(text); f.flush(); os.fsync(f.fileno())
    os.replace(tmp, path)
def render(r):
    doc = pymupdf.open(os.path.join(ROOT, "pdfs", r["pdf"]))
    pm = doc[r["page"] - 1].get_pixmap(matrix=pymupdf.Matrix(DPI / 72, DPI / 72), alpha=False)
    doc.close()
    return Image.frombytes("RGB", (pm.width, pm.height), pm.samples)
def to_md(cells):
    out = []
    for c in cells:
        t = (c.get("text") or "").strip(); cat = c.get("category", "")
        if not t: continue
        out.append(("# " + t) if cat == "Title" else ("## " + t) if cat == "Section-header" else t)
    return "\n\n".join(out) + "\n"

rows = [json.loads(l) for l in open(a.plist, encoding="utf-8") if l.strip()]
todo = [r for r in rows if not os.path.exists(paths(r)[1])]
if a.limit: todo = todo[:a.limit]
log(f"pages in list {len(rows)}, todo {len(todo)}, batch {BATCH}, out {OUT}")
if not todo: sys.exit(0)
torch.cuda.set_per_process_memory_fraction(float(os.environ.get("MEM_FRACTION", "0.8")))
MP = os.path.join(BAKE, "models", "DotsOCR"); t0 = time.time()
cfg = AutoConfig.from_pretrained(MP, trust_remote_code=True); cfg.vision_config.attn_implementation = "sdpa"
model = AutoModelForCausalLM.from_pretrained(MP, config=cfg, attn_implementation="sdpa", torch_dtype=torch.bfloat16, device_map="cuda", trust_remote_code=True)
proc = AutoProcessor.from_pretrained(MP, trust_remote_code=True); proc.tokenizer.padding_side = "left"
log("model loaded", round(time.time() - t0, 1), "s")

def infer(batch):
    imgs = [render(r) for r in batch]
    msgs = [[{"role": "user", "content": [{"type": "image", "image": im}, {"type": "text", "text": PROMPT}]}] for im in imgs]
    texts = [proc.apply_chat_template(m, tokenize=False, add_generation_prompt=True) for m in msgs]
    pi, _ = process_vision_info(msgs)
    inp = proc(text=texts, images=pi, padding=True, return_tensors="pt").to("cuda")
    with open(LOCK, "a") as lk:
        fcntl.flock(lk, fcntl.LOCK_EX)
        try:
            with torch.inference_mode():
                out = model.generate(**inp, max_new_tokens=MAXNEW, do_sample=False, repetition_penalty=REP_PEN)
        finally: fcntl.flock(lk, fcntl.LOCK_UN)
    return proc.batch_decode(out[:, inp.input_ids.shape[1]:], skip_special_tokens=True)

done = fails = 0; tstart = time.time(); consec = 0
for i in range(0, len(todo), BATCH):
    if term["v"] or os.path.exists(STOP): log("STOP requested; exiting cleanly after", done, "pages"); break
    batch = todo[i:i + BATCH]; t = time.time()
    try:
        raws = infer(batch)
    except Exception as e:
        fails += len(batch); consec += 1; torch.cuda.empty_cache()
        log("ERROR", [(r["pdf"], r["page"]) for r in batch], type(e).__name__, str(e)[:200])
        if consec >= 5: log("5 consecutive failures; exiting"); sys.exit(2)
        continue
    consec = 0; sec = (time.time() - t) / len(batch)
    for r, raw in zip(batch, raws):
        d, jp, mp = paths(r); os.makedirs(d, exist_ok=True)
        try: cells = json.loads(raw); perr = None
        except Exception as e: cells = None; perr = "unparsed-json: " + str(e)[:100]
        if cells is not None and not isinstance(cells, list): cells, perr = None, "json-not-list"
        md = to_md(cells) if cells else raw
        atomic(mp, md)
        atomic(jp, json.dumps({"pdf": r["pdf"], "page": r["page"], "tier": r.get("tier"), "reason": r.get("reason"),
            "model": "dots.ocr bf16 sdpa", "dpi": DPI, "batch": len(batch), "sec": round(sec, 2),
            "retry": {"max_new": MAXNEW, "repetition_penalty": REP_PEN}, "parse_error": perr, "cells": cells, "raw": raw if perr else None}, ensure_ascii=False))
        done += 1
        log(f"{r['pdf']} p{r['page']} t{r.get('tier')} {sec:.1f}s/page {len(raw)}ch {perr or ''}")
    if done % 20 == 0: log(f"PROGRESS done {done} fails {fails} mean {(time.time()-tstart)/max(done,1):.1f}s/page peak {torch.cuda.max_memory_allocated()/2**30:.1f}GB")
log("finished", done, "pages,", fails, "failures, elapsed", round(time.time() - tstart))
