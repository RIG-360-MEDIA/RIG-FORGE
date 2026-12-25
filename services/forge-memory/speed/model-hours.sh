#!/bin/bash
# Everything about the answers that only the real model can show, the most valuable first. Every row is written at once; started again it goes on where it stopped.
#   model-hours.sh DATABASE BUILD WORK_FOLDER       settings (FORGE_*) must be loaded, the folder with this program is the working folder
# In WORK_FOLDER: bench.jsonl (20 questions with keys), fresh.jsonl (60), known/*.jsonl (practice with the words of the page). Results: WORK_FOLDER/out.
set -u
DB=$1; BUILD=$2; W=$3; O=$W/out; mkdir -p "$O"; export FORGE_WORK_DIR=$W/keep
export OMP_NUM_THREADS=${OMP_NUM_THREADS:-4}  # on a busy computer more threads for the search model make it many times slower
export FORGE_MODEL_WAIT=${FORGE_MODEL_WAIT:-300} FORGE_MODEL_PATIENCE=${FORGE_MODEL_PATIENCE:-120}
M="$PY -m forge_memory.exam"; ALL=${ALL_CUTS:-short_hand,short_notes,tries_together}
say(){ echo "$(date +%T) $*" | tee -a "$O/progress.txt"; }
there(){ until curl -s -m 3 "$FORGE_MODEL_URL/health" | grep -q ok; do sleep 5; done; }
step(){ # step NAME CUTS command...: once only; a result that misses its finish line is a result as well (code 1), anything else is tried again, six times at most
  local name=$1 cuts=$2; shift 2; [ -e "$O/$name.done" ] && return
  for try in 1 2 3 4 5 6; do
    there; say "$name (cuts: ${cuts:-none}), try $try"
    FORGE_CUTS=$cuts "$@" > "$O/$name.txt" 2> "$O/$name.err"; local code=$?
    if [ $code -le 1 ] && ! grep -q Traceback "$O/$name.err"; then touch "$O/$name.done"; say "$name ready: $(grep -v "^[0-9]* of " "$O/$name.txt" | tail -4 | cut -c1-700)"; return; fi
    say "$name stopped with code $code: $(tail -1 "$O/$name.err" | cut -c1-200)"; sleep 30
  done
}
fresh(){ # fresh NAME CUTS: sit the 60 fresh questions, then the causes
  step "$1" "$2" $M.run "$DB" "$BUILD" "$W/fresh.jsonl" --name "$1" --workers 2 --later
  step "$1-causes" "" $M.causes "$W/fresh.jsonl" "$FORGE_WORK_DIR/exams/fresh--$1.jsonl" "$FORGE_WORK_DIR/exams/fresh--$1.steps" --show
}
bench(){ step "$1" "$2" $M.bench "$DB" "$BUILD" "$W/bench.jsonl" --people "$3" --in-all 20 --out "$O/$1.json"; }

bench bench-1 "" 1,3
bench bench-cuts "$ALL" 1,3
step together "" $M.together tests/cases/beside.jsonl tests/cases/beside2.jsonl tests/cases/beside3.jsonl
fresh fresh ""
step known "" $M.known "$DB" "$BUILD" "$O/known.jsonl" "$W"/known/*.jsonl --workers 3
bench bench-many "" 5,10
for cut in ${ALL//,/ }; do bench "bench-$cut" "$cut" 1; done
fresh fresh-cuts "$ALL"
bench bench-many-cuts "$ALL" 5,10
say "all done"
