#!/bin/bash
# One look at the office drive (forge_memory.office.intake). The connector runs beside the drive; it is reached through a tunnel that lives as long as this run.
FN=$HOME/forge-next; S=$FN/intake; mkdir -p $S; chmod 700 $S
PORT=${FORGE_INTAKE_PORT:-18787}
[ -n "$FORGE_DRIVE_HOST" ] || { echo "set FORGE_DRIVE_HOST (user@address of the computer beside the drive) in etc/intake.env"; exit 2; }
ssh -N -o BatchMode=yes -o ConnectTimeout=15 -o ExitOnForwardFailure=yes -i "$HOME/.ssh/to_trijya3" -L 127.0.0.1:$PORT:127.0.0.1:8787 "$FORGE_DRIVE_HOST" & T=$!
trap 'kill $T 2>/dev/null' EXIT
for i in $(seq 1 20); do curl -s -m 2 -o /dev/null http://127.0.0.1:$PORT/health && break; sleep 1; done
export OMP_NUM_THREADS=4
nice -n 10 bash $FN/run/svc-card.sh ${FORGE_INTAKE_CODE:-current} forge_memory.office.intake ${FORGE_INTAKE_DB:-forge_firm_trijya} --state $S \
  --rules $FN/office/rules.json --baseline $FN/office/office-list.jsonl --connector http://127.0.0.1:$PORT --card $FN/run/card.sh "$@"
