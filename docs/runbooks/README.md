# RIG Forge operator runbooks

Start here when an alert arrives or a planned change is due. Find the alert id in the table, open the runbook, follow the numbered steps. Each runbook has: Trigger, Preconditions, Steps, Verify, Rollback, Ledger entry.

Rules for every runbook:
- Never edit code on a box. Deploy from git.
- Never print a secret. Env names only.
- Rollbacks (RB-01, RB-02) are never blocked by the build lock, CI or review.
- File the ledger entry in `docs/quality/CLAIMS-LEDGER.md` before you call the job done.

| ID | Title | Alerts that point to it |
|---|---|---|
| [RB-01](RB-01-flag-rollback.md) | Roll back a behaviour flag | AL-17, AL-23 |
| [RB-02](RB-02-alias-swap-back.md) | Alias swap back | AL-07, AL-09, AL-23 |
| [RB-03](RB-03-provider-outage.md) | Provider outage or quota exhausted | AL-01, AL-03, AL-04, AL-05, AL-06, AL-22, AL-25 |
| [RB-04](RB-04-host-down.md) | Answer host or t3 services down | AL-01, AL-02, AL-05, AL-14, AL-15, AL-18, AL-19, AL-20 |
| [RB-05](RB-05-deploy-reindex-lock.md) | Deploy, reindex window and lock | none (planned change) |
| [RB-06](RB-06-production-sql.md) | Production SQL change | none (planned change) |
| [RB-07](RB-07-restore.md) | Restore from backup | AL-16 |
| [RB-08](RB-08-disk-full.md) | Disk full on t3 or t8 | AL-10 |
| [RB-09](RB-09-registry-review.md) | Registry review queue and unknown status | AL-08 |
| [RB-10](RB-10-drift-leak-anchor-gold.md) | Quality drift, holdout leak, anchor break, gold update | AL-11, AL-13, AL-27 |
| [RB-11](RB-11-stop-nightly-job.md) | Emergency stop of a nightly job | AL-12 |
| [RB-12](RB-12-holdout-and-eval-keys.md) | Holdout and eval key handling (owner only) | AL-26 |
| [RB-13](RB-13-out-of-band-intake.md) | Out-of-band bylaw intake build | AL-21 |
| [RB-14](RB-14-shelf-wrong-serve.md) | Shelf wrong-serve or not measured | AL-24, AL-28 |

Alert rules, thresholds and channel: [ALERTS.md](ALERTS.md).

Existing runbooks: [backups-and-monitoring.md](backups-and-monitoring.md), [deploy-and-rollback.md](deploy-and-rollback.md), [dpdp-erasure.md](dpdp-erasure.md), [practice-site.md](practice-site.md), [provider-data-terms.md](provider-data-terms.md), [security-exceptions.md](security-exceptions.md).

Items marked "not yet built (plan STx.yy)" in a runbook have an interim manual step next to them.

## Schedules (installed by the owner from git, never hand-edited on a box)

Nothing below runs until the owner adds it (each needs its env files first; names only here).

| Box | Cron (UTC) | Command | Needs |
|---|---|---|---|
| t3 | `*/15 * * * *` | `scripts/ops/t3-guards.sh --check` | - |
| t3 | `30 20 * * *` / `30 21 * * *` | `scripts/ops/nightly-eval.sh` / `--second-try` | NIGHTLY_GOLD_DIR, H-RET harness (S0.04) |
| t3 | after the nightly run | `npx tsx scripts/ops/shelf-replay.ts`, `rules-replay.ts`, `registry-replay.ts` | FORGE_RO_DATABASE_URL (OWN-07) |
| t3 | `15 2 * * *` (existing) | `scripts/ops/qdrant-backup.sh` with `QDRANT_BACKUP_ALIASES="bylaws_live nas_live" BACKUP_LOCK_CHECK=1 BACKUP_SPACE_CHECK=1` | aliases (S1.02) |
| t8 | `*/5 * * * *` | `scripts/ops/forge_probes.py --stream bylaws-search` and `--stream nas-search` | PROBES_ENABLED=1, OWN-19, S0.08 |
| t8 | `0 * * * *` / `30 * * * *` | `forge_probes.py --stream bylaws-answer` (+ `--stream bylaws-chat`) / `--stream nas-answer` | same |
| t8 | `*/5 * * * *` | `scripts/ops/forge_alert_rules.py` | - |
| t8 | `0 23 * * *` | `scripts/ops/offsite-sync.sh` | r2.env (OWN-05), age recipient |
| drill host | monthly | `scripts/ops/restore-drill-offsite.sh` | r2-read.env, owner's age identity, scratch Qdrant |
