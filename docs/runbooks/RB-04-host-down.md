# RB-04 Answer host, search host or t3 services down

Use this when search or answers fail, the monitor is silent, Qdrant is unhealthy, or the GPU is full. Hosts: t3 (Qdrant, connector, embeddings, local model), t8 (monitor, Postgres backups), Render (the app).

## Trigger (alerts)
- AL-01, AL-19 answer probes (page). AL-02, AL-20 search probes (page).
- AL-14 monitoring down (page). AL-15 Qdrant health (page). AL-05 degraded rate (warn).
- AL-18 GPU memory (warn).

## Preconditions
- SSH to t3 and t8 (tailnet). Repo checkout on a machine that can run `ops-box-deploy.sh`.
- Rule C-09: never edit code on a box. Restore from git only.

## Steps
1. Check the public side.
   ```
   curl -s "$APP_URL/api/health"
   curl -s "$APP_URL/api/health/search"
   ```
2. Check t3 services (Qdrant, connector, embeddings).
   ```
   curl -s -H "api-key: $(cat ~/qdrant/api-key)" http://127.0.0.1:6333/collections
   curl -s http://127.0.0.1:8787/embed/info
   nvidia-smi --query-gpu=memory.used,memory.total --format=csv
   ```
3. If a service is down, restart it the way the deploy script does. Redeploy the last good commit: `bash scripts/ops/connector-deploy.sh <git-ref>` (refuses during a reindex). If the ops scripts drifted: `scripts/ops/ops-box-deploy.sh <git-ref>`.
4. Windows Update (OWN-09): check whether the box rebooted. In PowerShell, `Get-WinEvent -LogName System -MaxEvents 20` and look for restart events. After a reboot, services may need a start. Extend the update pause with the owner.
5. GPU slot (OWN-13, AL-18): see `~/forge-ops/gpu.jsonl` (written by `gpu-monitor.sh`). If Collect holds more than its slot, ask the Collect owner to release it. Do not kill Collect processes.
6. Monitor silent (AL-14): on t8 run `python3 ~/forge-ops/scripts/ops/forge_monitor.py --dry-run --force-app`. GitHub `Search monitor` is the cross-check; run it by hand from the Actions tab.
7. Disk full is the usual cause on a restart loop: go to [RB-08](RB-08-disk-full.md).

## Verify
- All four probe streams pass: `forge_probes.py --stream bylaws-search|nas-search|bylaws-answer|nas-answer`.
- Collections are green and point counts match `backup-status.json`.
- AL-14 clears, and the next daily digest arrives.

## Rollback
- Redeploy the previous commit with the same script. For a lost disk: [RB-07](RB-07-restore.md).

## Ledger entry to file
- Incident row: start, end, host, root cause, who restarted what, commit deployed.
- Reference: [backups-and-monitoring.md](backups-and-monitoring.md).
