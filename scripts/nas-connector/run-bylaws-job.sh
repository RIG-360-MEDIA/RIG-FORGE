#!/usr/bin/env bash
# Gap F10: starts the bylaws backfill job (bylaws_job.py) when a run is queued
# or was interrupted. Crontab on TRIJYA-3: */5 (and POST /jobs/bylaws starts it
# at once). bylaws_job.py holds a lock, so a second copy exits immediately.
# Low priority (nice 10), like the whole-NAS indexer.
cd "$HOME/nas-connector" || exit 1
PY="$HOME/nas-connector/.venv/bin/python"
active="$("$PY" -c "import bylaws_job as b; c=b.open_db(); print(1 if b.active_run(c) else 0)" 2>/dev/null)"
[ "$active" = "1" ] || exit 0
pgrep -f "python bylaws_job.py run" > /dev/null && exit 0
export PATH="$HOME/ocr/bin:$PATH"  # tesseract for scanned bylaws
mkdir -p "$HOME/nas-indexer"
setsid nice -n 10 "$PY" bylaws_job.py run >> "$HOME/nas-indexer/bylaws-job.log" 2>&1 < /dev/null &
