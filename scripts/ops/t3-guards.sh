#!/usr/bin/env bash
# Early ops guards on t3 (plan ST0.11.02, RT1-26; RISK-45; gaps F4, F5).
# t3 serves the production Qdrant index; P1 builds and experiments run there
# too. Disks have filled before (Hetzner 18 Nov, t8 4 Dec). Read-only checks.
#
#   t3-guards.sh --check            cron (every 15 min): writes alert files
#                                   AL-10-t3 (disk) and AL-15-t3 (Qdrant) and
#                                   ~/forge-ops/t3-guards.json
#   t3-guards.sh --preflight        every build / experiment calls this first;
#                                   exit 1 (and a REFUSE line) when a limit is hit
#   t3-guards.sh --watchdog PID     runs beside a job; stops PID (SIGTERM) when
#                                   production search p95 stays > P95_STOP_MS for
#                                   P95_STOP_S, or a disk reaches DISK_REFUSE_PCT
#
# Thresholds: scripts/ops/t3-guards.conf (or T3_GUARDS_CONF).
# Test hooks: T3G_DF_CMD ("path pct" rows), T3G_MEM_CMD ("availMb swapPct"),
# T3G_P95_CMD (p95 ms or "unknown"), T3G_QDRANT_CMD ("green" | "red: ..." | "unknown"),
# T3G_MAX_READINGS (bounds the watchdog loop).
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=/dev/null
. "${T3_GUARDS_CONF:-$HERE/t3-guards.conf}"
# shellcheck source=/dev/null
. "$HERE/alert-file.sh"
OPS="${FORGE_OPS_DIR:-$HOME/forge-ops}"
DISK_PAGE_PCT="${DISK_PAGE_PCT:-92}"
log() { echo "[$(date -u +%FT%TZ)] t3-guards: $*"; }

read_disks() {
  if [ -n "${T3G_DF_CMD:-}" ]; then sh -c "$T3G_DF_CMD"; return; fi
  for p in $DISK_PATHS; do
    if [ -d "$p" ]; then df -P "$p" | awk -v p="$p" 'NR==2 { gsub("%", "", $5); print p, $5 }'; else echo "$p -1"; fi
  done
}

read_mem() {
  if [ -n "${T3G_MEM_CMD:-}" ]; then sh -c "$T3G_MEM_CMD"; return; fi
  awk '/^MemAvailable/ {a=$2} /^SwapTotal/ {st=$2} /^SwapFree/ {sf=$2}
       END { printf "%d %d\n", a/1024, (st > 0) ? (st - sf) * 100 / st : 0 }' /proc/meminfo
}

read_p95() {
  if [ -n "${T3G_P95_CMD:-}" ]; then sh -c "$T3G_P95_CMD"; return; fi
  python3 - "$SEARCH_PROBE_FILE" "$SEARCH_PROBE_MAX_AGE_S" <<'PY'
import json, sys, time
from datetime import datetime
try:
    d = json.load(open(sys.argv[1]))
    t = datetime.fromisoformat(d["at"].replace("Z", "+00:00")).timestamp()
    print(int(d["p95Ms"]) if time.time() - t <= float(sys.argv[2]) else "unknown")
except Exception:
    print("unknown")
PY
}

read_qdrant() {
  if [ -n "${T3G_QDRANT_CMD:-}" ]; then sh -c "$T3G_QDRANT_CMD"; return; fi
  local key=""
  [ -f "$QDRANT_API_KEY_FILE" ] && key="$(tr -d '\r\n' < "$QDRANT_API_KEY_FILE")"
  QKEY="$key" python3 - "$QDRANT_LOCAL_URL" <<'PY'
import json, os, sys, urllib.request
base, key = sys.argv[1].rstrip("/"), os.environ.get("QKEY", "")
def get(p):
    r = urllib.request.Request(base + p, headers={"api-key": key} if key else {})
    return json.load(urllib.request.urlopen(r, timeout=20))["result"]
try:
    bad = [c["name"] for c in get("/collections")["collections"] if get("/collections/" + c["name"]).get("status") != "green"]
    print("red: " + " ".join(bad) if bad else "green")
except Exception:
    print("unknown")
PY
}

# Prints problems as "REFUSE <reason>" / "WARN <reason>" lines.
evaluate() {
  local mode="$1"
  while read -r path pct; do
    [ -z "$path" ] && continue
    if [ "$pct" -lt 0 ] 2>/dev/null; then echo "REFUSE disk $path unknown (not mounted)"; continue; fi
    if [ "$pct" -ge "$DISK_REFUSE_PCT" ]; then echo "REFUSE disk $path ${pct}% used (limit ${DISK_REFUSE_PCT}%)"
    elif [ "$pct" -ge "$DISK_ALERT_PCT" ]; then echo "WARN disk $path ${pct}% used (alert at ${DISK_ALERT_PCT}%)"; fi
  done < <(read_disks)
  read -r avail swap < <(read_mem)
  [ "${avail:-0}" -lt "$MEM_MIN_AVAIL_MB" ] && echo "REFUSE memory ${avail:-?} MB available (minimum ${MEM_MIN_AVAIL_MB} MB)"
  [ "${swap:-0}" -gt "$SWAP_MAX_PCT" ] && echo "REFUSE swap ${swap}% used (limit ${SWAP_MAX_PCT}%)"
  if [ "$mode" = preflight ]; then
    local p95
    p95="$(read_p95)"
    if [ "$p95" != unknown ] && [ "$p95" -gt "$P95_STOP_MS" ]; then echo "REFUSE production search p95 ${p95} ms > ${P95_STOP_MS} ms"; fi
  fi
  local q
  q="$(read_qdrant)"
  case "$q" in green|unknown) ;; *) echo "REFUSE qdrant collection not green ($q)" ;; esac
  return 0
}

preflight() {
  local problems
  problems="$(evaluate preflight)"
  if printf '%s\n' "$problems" | grep -q '^REFUSE'; then
    printf '%s\n' "$problems" | while read -r l; do [ -n "$l" ] && log "preflight $l"; done
    log "preflight: REFUSED, do not start the build"
    return 1
  fi
  printf '%s\n' "$problems" | while read -r l; do [ -n "$l" ] && log "preflight $l"; done
  log "preflight: ok"
  return 0
}

check() {
  local disks max=0 qd
  disks="$(read_disks)"
  while read -r _ pct; do [ "${pct:--1}" -gt "$max" ] 2>/dev/null && max="$pct"; done <<< "$disks"
  local sev=warn ok=true
  [ "$max" -ge "$DISK_ALERT_PCT" ] && ok=false
  [ "$max" -ge "$DISK_PAGE_PCT" ] && sev=crit
  alert_file AL-10-t3 "$ok" "$sev" "t3 disk: $(printf '%s' "$disks" | tr '\n' ';' | sed 's/;$//') (alert at ${DISK_ALERT_PCT}%, page at ${DISK_PAGE_PCT}%; RB-08)" 1
  qd="$(read_qdrant)"
  if [ "$qd" = green ]; then alert_file AL-15-t3 true crit "t3 qdrant collections green" 1
  else alert_file AL-15-t3 false crit "t3 qdrant: $qd (RB-04)" 1; fi
  python3 - "$OPS/t3-guards.json" "$disks" "$(read_mem)" "$qd" <<'PY'
import json, sys
from datetime import datetime, timezone
out, disks, mem, qd = sys.argv[1:5]
d = {l.split()[0]: int(l.split()[1]) for l in disks.splitlines() if l.strip()}
a, s = (mem.split() + ["0", "0"])[:2]
json.dump({"at": datetime.now(timezone.utc).isoformat(), "diskPct": d, "memAvailMb": int(a), "swapPct": int(s), "qdrant": qd}, open(out, "w"))
PY
  log "check: disk max ${max}%, qdrant $qd"
}

watchdog() {
  local pid="$1" over=0 readings=0 need
  need="$(awk -v s="$P95_STOP_S" -v i="$WATCH_INTERVAL_S" 'BEGIN { n = s / i; print (n == int(n)) ? n : int(n) + 1 }')"
  log "watchdog: watching PID $pid (stop when p95 > ${P95_STOP_MS} ms for ${P95_STOP_S} s = $need readings)"
  while kill -0 "$pid" 2>/dev/null; do
    readings=$((readings + 1))
    if [ -n "${T3G_MAX_READINGS:-}" ] && [ "$readings" -gt "$T3G_MAX_READINGS" ]; then log "watchdog: reading limit reached"; return 0; fi
    local p95
    p95="$(read_p95)"
    if [ "$p95" != unknown ] && [ "$p95" -gt "$P95_STOP_MS" ]; then over=$((over + 1)); else over=0; fi
    if [ "$over" -ge "$need" ]; then
      log "watchdog: production search p95 ${p95} ms above ${P95_STOP_MS} ms for ${P95_STOP_S} s: stopping PID $pid"
      kill -TERM "$pid" 2>/dev/null
      return 2
    fi
    if evaluate watch | grep -q '^REFUSE disk'; then
      log "watchdog: disk limit reached: stopping PID $pid"
      kill -TERM "$pid" 2>/dev/null
      return 2
    fi
    sleep "$WATCH_INTERVAL_S"
  done
  log "watchdog: PID $pid finished"
  return 0
}

case "${1:-}" in
  --preflight) preflight ;;
  --check) check ;;
  --watchdog) [ -n "${2:-}" ] || { echo "usage: $0 --watchdog PID" >&2; exit 64; }; watchdog "$2" ;;
  *) echo "usage: $0 --check | --preflight | --watchdog PID" >&2; exit 64 ;;
esac
