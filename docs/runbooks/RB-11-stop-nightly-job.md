# RB-11 Emergency stop of a nightly job starving CI

Use this when a nightly or weekly job runs too long, overlaps CI or a reindex, or keeps failing. Kill only your own process. t3 is shared with other products.

## Trigger (alerts)
- AL-12 nightly or weekly run failed or skipped twice (warn).
- CI jobs stuck pending on the self-hosted runner, or a build slowed by the nightly run.

## Preconditions
- SSH to the box that runs the job (t3 or t8). Lock file: `~/forge-ops/locks/nightly.lock` (written by `nightly-eval.sh` with its PID).
- Rule: never kill by name pattern (`pkill`, `killall`, `grep | xargs kill`). Other products run similar processes on the same box.

## Steps
1. Check whether CI or a build is the busy side.
   ```
   bash ~/forge-ops/scripts/ops/ci-busy-guard.sh; echo "ci exit=$?"
   bash ~/forge-ops/scripts/ops/build-lock-check.sh; echo "build exit=$?"
   ```
   Exit 0 means free or idle. Exit 1 means busy, held or unknown.
2. Disable the schedule first. Edit the crontab and put `#` in front of the `nightly-eval.sh` line. Do not delete the line.
   ```
   crontab -l | grep nightly-eval
   crontab -e
   ```
3. Read the PID from the lock file and check that it is the nightly job.
   ```
   PID="$(awk '{print $1}' ~/forge-ops/locks/nightly.lock)"   # first word = PID
   ps -o pid,etime,cmd -p "$PID"
   ```
4. If the command line is `nightly-eval.sh`, stop it politely, then wait 30 seconds.
   ```
   kill -TERM "$PID"
   ```
   If it is still there after 2 minutes, `kill -KILL "$PID"`. Only that PID. Its children stop with it; check with `ps --ppid "$PID"` before and kill children by their own PID only.
5. If the lock file is gone or the PID is not a nightly job, do nothing more. Never search for it by name.
6. The next scheduled run is safe to skip. A `--second-try` run needs the owner's OK.

## Verify
- `ps -p "$PID"` shows nothing. CI picks up its queued jobs. `ci-busy-guard.sh` exits 0.
- The lock file is removed or its PID is dead.

## Rollback
- Uncomment the cron line when CI is healthy and the owner agrees. Run `bash ~/forge-ops/scripts/ops/nightly-eval.sh` once by hand and watch it.

## Ledger entry to file
- Row: which job, start and stop times, PID, why, schedule state (disabled or re-enabled), a failed night is recorded as FAILED, never a partial metric row.
- See [RB-05](RB-05-deploy-reindex-lock.md) for the lock rules and [RB-08](RB-08-disk-full.md) if disk starved CI.
