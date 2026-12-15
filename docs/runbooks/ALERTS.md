# RIG Forge alert rules (plan ST7.02.02, AR7-05)

One table of alerts. Every alert has a signal, a threshold, a window, a severity, a channel and a runbook. Channel for all of them (D-13): the existing RIG Telegram channel, through `scripts/ops/forge_monitor.py` on t8 (messages start with "[RIG Forge]"); a job hands an alert over by writing `~/forge-ops/alerts/AL-xx.json` (t3 files are shipped to t8 by `box_report.py`). Fallback when Telegram cannot be reached for 2 hours: a GitHub issue (T7-X3, `FORGE_ALERT_GH_TOKEN` on t8). `page` alerts re-alert every 6 h while failing, `warn` every 24 h; one recovered message when clear.

Thresholds that code reads live in the JSON block at the end of this file (`scripts/ops/forge_alert_rules.py` parses it): change a threshold by PR here, never in code.

Status column: **wired** = evaluated by code in this repo today; **needs X** = the rule is defined but its signal does not exist yet (the alert may not be listed as coverage until it is wired and drilled, ST7.02.04).

| ID | Signal | Fires when | Sev | Runbook | Evaluated by | Status |
|---|---|---|---|---|---|---|
| AL-01 | bylaws answer probe | 2 consecutive hourly failures, or availability < 99% over the last 24 h | page | [RB-03](RB-03-provider-outage.md) / [RB-04](RB-04-host-down.md) | forge_alert_rules.py (probes.csv) | wired; probes need OWN-19 + S0.08 |
| AL-02 | bylaws search probe | 2 consecutive 5-minute failures | page | [RB-04](RB-04-host-down.md) | forge_alert_rules.py | wired; probes need OWN-19 + S0.08 |
| AL-03 | latency | M-OPS-01 p95 over 24 h > D-03 target (20 s English bylaws, 40 s NAS) with >= 20 requests; fewer: "not measured" | warn | [RB-03](RB-03-provider-outage.md) | - | needs `rag_trace` read (S0.08, OWN-07) |
| AL-04 | error rate | M-OPS-03 > 5% over 1 h with >= 20 requests | page | [RB-03](RB-03-provider-outage.md) | - | needs `rag_trace` read |
| AL-05 | degraded rate | M-OPS-04 > 10% over 1 h | warn | [RB-03](RB-03-provider-outage.md) / [RB-04](RB-04-host-down.md) | - | needs `rag_trace` read |
| AL-06 | provider quota headroom | any chain member below 20% of its daily quota before 18:00 IST | warn | [RB-03](RB-03-provider-outage.md) | - | needs provider router stats (S4.03) |
| AL-07 | registry drift | M-OPS-05 drift > 0 or unstamped points > 0 on the live alias | page | [RB-02](RB-02-alias-swap-back.md) | - | needs drift checker (S2.04) |
| AL-08 | unknown status | registry documents with status `unknown` rise vs yesterday | warn | [RB-09](RB-09-registry-review.md) | registry-replay snapshot | needs a daily count job |
| AL-09 | alias target | `bylaws_live` / `nas_live` target differs from the expected target in the ledger | page | [RB-02](RB-02-alias-swap-back.md) | - | needs aliases (S1.02) |
| AL-10 | disk | t3 or t8 data disk (incl. `/mnt/c`) > 85% warn, > 92% page (t3 guards alert from 80%) | page | [RB-08](RB-08-disk-full.md) | t3-guards.sh, forge_alert_rules.py | wired |
| AL-11 | quality drift | ST7.01.05: M-CTX-01 down > 2 points vs 7-night median or last gate, unexplained | warn | [RB-10](RB-10-drift-leak-anchor-gold.md) | nightly-eval.ts | wired |
| AL-12 | nightly / weekly run failed or skipped twice | a FAILED night, or a night skipped on both tries | warn | [RB-11](RB-11-stop-nightly-job.md) | nightly-eval.sh/.ts | wired |
| AL-13 | holdout leak | `forge-holdout` canary scan hit | page | [RB-10](RB-10-drift-leak-anchor-gold.md) | forge-holdout | needs forge-holdout (OWN-23) |
| AL-14 | monitoring down | no probe result for 30 min | page | [RB-04](RB-04-host-down.md) | forge_alert_rules.py | wired |
| AL-15 | Qdrant health | collection status not green, or `GET /collections` fails | page | [RB-04](RB-04-host-down.md) | t3-guards.sh | wired |
| AL-16 | backup age | last good snapshot or pg_dump older than 26 h; off-site older than 50 h | warn | [RB-07](RB-07-restore.md) | forge_alert_rules.py, forge_monitor.py | wired |
| AL-17 | box code drift | `drift-check.sh` exit 1 | warn | [RB-01](RB-01-flag-rollback.md) | forge_monitor.py | wired (existing) |
| AL-18 | GPU memory | answer-host GPU > 95% for 10 min | warn | [RB-04](RB-04-host-down.md) | gpu-monitor.sh | needs a status file from gpu-monitor |
| AL-19 | NAS answer probe | 2 consecutive hourly failures, or availability < 98% over 24 h | page | [RB-04](RB-04-host-down.md) | forge_alert_rules.py | wired; probes need OWN-19 + S0.08 |
| AL-20 | NAS search probe | 2 consecutive 5-minute failures | page | [RB-04](RB-04-host-down.md) | forge_alert_rules.py | wired; probes need OWN-19 + S0.08 |
| AL-21 | bylaw intake staleness (M-OPS-08) | oldest unindexed change > 7 days (warn) or 14 days (page, D-23) | warn / page | [RB-13](RB-13-out-of-band-intake.md) | - | needs the watcher detection log (S7.04) |
| AL-22 | eval and judging budget | month-to-date eval spend above 80% of the D-22 cap | warn | [RB-03](RB-03-provider-outage.md) | weekly-answers.ts (budget guard) | wired for weekly runs |
| AL-23 | config drift | `config_hash` differs from the last judged value without a content-only ledger row, or H-MON blocks | page | [RB-01](RB-01-flag-rollback.md) / [RB-02](RB-02-alias-swap-back.md) | - | needs `/api/config-status` (ST0.02.05) |
| AL-24 | live shelf wrong-serve | nightly SHELF-PROBE replay: >= 1 wrong-serve, or < 300 near-misses | page | [RB-14](RB-14-shelf-wrong-serve.md) | shelf-replay.ts (`SHELF_REPLAY_ALERTS=1`) | wired, off until the shelf is on |
| AL-25 | unsigned trace completeness | M-OPS-09 < 100% over 24 h with >= 5 unsigned requests | warn | [RB-03](RB-03-provider-outage.md) | - | needs `rag_trace` read |
| AL-26 | eval signature abuse | > 5 rejected signed requests in 1 h, or an audit row from an unexpected source IP | page | [RB-12](RB-12-holdout-and-eval-keys.md) | - | needs the eval-traffic audit table (S0.08) |
| AL-27 | ledger anchor | daily anchor run failed, or ledger head not reachable from the latest anchor | page | [RB-10](RB-10-drift-leak-anchor-gold.md) | forge-holdout | needs forge-holdout |
| AL-28 | rules replay (M-OPS-11, TH-31) | unexplained outcome change in the nightly rules replay, registry replay failure, or the replay failed to run | page | [RB-14](RB-14-shelf-wrong-serve.md) pattern | rules-replay.ts, registry-replay.ts | wired |

## Thresholds (read by code)

```json
{
  "probes": {
    "streams": {
      "bylaws-answer": { "alert": "AL-01", "intervalMin": 60, "offsetMin": 0, "consecutive": 2, "minAvailability24h": 0.99 },
      "bylaws-search": { "alert": "AL-02", "intervalMin": 5, "offsetMin": 0, "consecutive": 2, "minAvailability24h": null },
      "nas-answer": { "alert": "AL-19", "intervalMin": 60, "offsetMin": 30, "consecutive": 2, "minAvailability24h": 0.98 },
      "nas-search": { "alert": "AL-20", "intervalMin": 5, "offsetMin": 0, "consecutive": 2, "minAvailability24h": null }
    },
    "monitoringDownMin": 30,
    "minRecordedShare": 0.99,
    "coldStartRetryS": 90,
    "timeoutS": 60
  },
  "disk": { "warnPct": 85, "pagePct": 92 },
  "backupAge": { "snapshotH": 26, "pgDumpH": 26, "offsiteH": 50 },
  "drift": { "points": 2, "window": 7, "minN": 100 },
  "budget": { "warnShareOfCap": 0.8 }
}
```
