#!/usr/bin/env bash
# Gap F5: minute-level GPU memory record on TRIJYA-3 (read-only: queries only,
# touches no process). One JSON line per minute in ~/forge-ops/gpu.jsonl:
# total/used VRAM, utilisation, temperature, per-process memory when the
# driver reports it (under WSL it usually does not), and what Forge's embed
# process says about itself (/embed/info: device, cap, GPU->CPU fallbacks).
# Rotates at 20 MB (one old file kept).
# Cron: * * * * *
set -uo pipefail
OUT="$HOME/forge-ops/gpu.jsonl"
mkdir -p "$HOME/forge-ops"
SMI="$(command -v nvidia-smi || echo /usr/lib/wsl/lib/nvidia-smi)"
gpu="$(timeout 20 "$SMI" --query-gpu=memory.used,memory.total,utilization.gpu,temperature.gpu --format=csv,noheader,nounits 2>/dev/null | head -1)"
apps="$(timeout 20 "$SMI" --query-compute-apps=pid,process_name,used_memory --format=csv,noheader,nounits 2>/dev/null)"
embed="$(curl -s --max-time 5 http://127.0.0.1:8787/embed/info 2>/dev/null)"
python3 - "$gpu" "$apps" "$embed" >> "$OUT" <<'PY'
import json, sys, time
gpu, apps, embed = sys.argv[1], sys.argv[2], sys.argv[3]
rec = {"at": time.strftime("%Y-%m-%dT%H:%M:%S%z")}
try:
    used, total, util, temp = [float(x) for x in gpu.split(",")]
    rec.update(usedMb=used, totalMb=total, freeMb=total - used, util=util, tempC=temp)
except Exception:
    rec["error"] = "nvidia-smi gave no reading"
rec["processes"] = [{"pid": int(p), "name": n.strip(), "usedMb": float(m)} for p, n, m in
                    (l.split(",") for l in apps.splitlines() if l.count(",") == 2 and l.split(",")[2].strip().replace(".", "").isdigit())]
try:
    e = json.loads(embed)
    rec["forgeEmbed"] = {"device": e.get("device"), "capMb": e.get("gpu_mem_limit_mb"), "providers": e.get("providers"),
                         "fallbacks": e.get("cpu_fallbacks"), "lastDevice": e.get("last_device")}
except Exception:
    rec["forgeEmbed"] = None
print(json.dumps(rec))
PY
if [ "$(stat -c %s "$OUT" 2>/dev/null || echo 0)" -gt 20971520 ]; then mv -f "$OUT" "$OUT.1"; fi
