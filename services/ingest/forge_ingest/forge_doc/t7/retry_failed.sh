#!/bin/bash
# RIG Forge: re-run the dots.ocr pages that failed, AFTER the main supervisor has finished.
# Idle (sleep + pgrep only, no GPU, no python) until supervise.sh exits. Honours STOP and the shared gpu.lock
# (run_ocr_retry.py takes the flock around every generate call, exactly like run_ocr.py).
# Launch:  setsid nohup bash retry_failed.sh >> logs/retry.log 2>&1 &
# Pass 1: parse-error pages + pages whose attempt hit an ERROR (OOM) and have no output; MAX_NEW=6144, REP_PEN=1.05, 200 dpi -> out-retry/
# Pass 2: whatever pass 1 still failed; DPI=150, MAX_NEW=8192, REP_PEN=1.10 -> out-retry2/ (dpi is stored in each json; bbox conversion reads it)
cd ~/forge-ocr-run-20261216 || exit 1
exec 9> retry.lock; flock -n 9 || { echo "$(date +%T) retry wrapper already running"; exit 0; }
log() { echo "$(date +%F\ %T) retry: $*" >> logs/retry.log; }
log "wrapper started pid $$; waiting for supervise.sh"
while pgrep -f '^/bin/bash ./supervise.sh' > /dev/null; do
  [ -e STOP ] && { log "STOP seen while waiting; exiting without running"; exit 0; }
  sleep 60
done
[ -e STOP ] && { log "STOP present after main job; not running"; exit 0; }
log "supervisor gone; building retry list"
export HF_HOME=$HOME/forge-ocr-bakeoff-20261216/hf PYTHONPATH=$HOME/forge-ocr-bakeoff-20261216/models TOKENIZERS_PARALLELISM=false
PY=$HOME/forge-ocr-bakeoff-20261216/venv-dots/bin/python
python3 - "$1" <<'PYE'
import json, os, re, sys
rows = [json.loads(l) for l in open("page-list.jsonl") if l.strip()]
attempted = set()
for l in open("logs/run.log", errors="replace"):
    if "ERROR" in l:
        for m in re.finditer(r"\('([^']+)', (\d+)\)", l): attempted.add((m.group(1), int(m.group(2))))
def jp(d, r): return "%s/%s/p%04d.json" % (d, r["pdf"][:-4], r["page"])
def failed(d, r):
    p = jp(d, r)
    if not os.path.exists(p): return True
    try: return bool(json.load(open(p)).get("parse_error"))
    except Exception: return True
p1 = [r for r in rows if (not os.path.exists(jp("out", r)) and (r["pdf"], r["page"]) in attempted) or
      (os.path.exists(jp("out", r)) and failed("out", r))]
never = [r for r in rows if not os.path.exists(jp("out", r)) and (r["pdf"], r["page"]) not in attempted]
open("retry-list.jsonl", "w").write("".join(json.dumps(r) + "\n" for r in p1))
print("pass1 pages", len(p1), "| never attempted (not retried here)", len(never))
PYE
log "pass 1: $(wc -l < retry-list.jsonl) pages"
[ -s retry-list.jsonl ] && MAX_NEW=6144 REP_PEN=1.05 DPI=200 nice -n 10 $PY run_ocr_retry.py . retry-list.jsonl --out out-retry >> logs/retry-run.log 2>&1
log "pass 1 exit $?"
[ -e STOP ] && { log "STOP seen; skipping pass 2"; exit 0; }
python3 - <<'PYE'
import json, os
rows = [json.loads(l) for l in open("retry-list.jsonl") if l.strip()]
def bad(r):
    p = "out-retry/%s/p%04d.json" % (r["pdf"][:-4], r["page"])
    if not os.path.exists(p): return True
    try: return bool(json.load(open(p)).get("parse_error"))
    except Exception: return True
p2 = [r for r in rows if bad(r)]
open("retry-list2.jsonl", "w").write("".join(json.dumps(r) + "\n" for r in p2))
print("pass2 pages", len(p2))
PYE
log "pass 2: $(wc -l < retry-list2.jsonl) pages"
[ -s retry-list2.jsonl ] && MAX_NEW=8192 REP_PEN=1.10 DPI=150 nice -n 10 $PY run_ocr_retry.py . retry-list2.jsonl --out out-retry2 >> logs/retry-run.log 2>&1
log "pass 2 exit $?; done"
