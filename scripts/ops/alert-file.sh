#!/usr/bin/env bash
# Alert-file helper for the shell ops jobs (plan D-13; see scripts/ops/lib/alert-file.ts).
# Source it, then:  alert_file AL-10 false crit "t3 /mnt/c 86% used" [MAX_AGE_H]
# Writes $FORGE_OPS_DIR/alerts/<id>.json atomically; forge_monitor.py on t8 delivers it.

alert_file() {
  local id="$1" ok="$2" sev="$3" msg="$4" max="${5:-26}"
  local dir="${FORGE_OPS_DIR:-$HOME/forge-ops}/alerts"
  mkdir -p "$dir" || return 1
  python3 - "$dir" "$id" "$ok" "$sev" "$msg" "$max" <<'PY'
import json, os, sys
from datetime import datetime, timezone
d, i, ok, sev, msg, mx = sys.argv[1:7]
if not i.startswith("AL-"):
    sys.exit("bad alert id " + i)
body = {"id": i, "ok": ok == "true", "severity": sev, "msg": msg[:600],
        "at": datetime.now(timezone.utc).isoformat(), "maxAgeH": float(mx)}
p = os.path.join(d, i + ".json")
with open(p + ".tmp", "w") as f:
    f.write(json.dumps(body) + "\n")
os.replace(p + ".tmp", p)
PY
}
