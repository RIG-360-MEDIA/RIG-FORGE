# RB-01 Roll back a behaviour flag

Use this when a behaviour flag (a quality switch such as the shelf, rules-first or a new retrieval mode) makes answers worse, or the live config no longer matches what was judged. Speed matters. Do the kill-switch first. Do the pull request later.

## Trigger (alerts)
- AL-23 config drift (page). AL-17 box code drift (warn).
- A wrong answer, a quality alert (AL-11) or an owner report tied to a recent flag change.
- Also from RB-14 (shelf) and AL-28 (rules-first off).

## Preconditions
- Admin login to the app. A browser session is enough.
- Know the flag name (see `config/flags.json`) and the safe value (usually off).
- The build lock, `deploy-check`, CI and review do NOT block this runbook. Never wait for them.

## Steps
1. Set the flag off with the runtime kill-switch. The result must be a (`code_tree_hash`, `config_hash`) pair listed in `config/judged-hashes.json`, or the B0 preset. A per-flag change that gives an untested combination is refused. If it is refused, use the B0 preset.
   Not yet built (plan ST0.02.06): `POST /api/admin/flags/override`. Interim: the owner edits the flag in the Render environment dashboard, then saves. Render restarts the service. Allow about 3 minutes.
   ```
   POST /api/admin/flags/override   {"flag":"<FLAG_NAME>","value":false}
   ```
2. Wait up to 60 seconds. The change takes effect with no deploy.
3. Confirm the live state. Not yet built (plan): `GET /api/config-status`. Interim: `GET /api/version` for the commit, and compare the Render env value by eye.
   ```
   curl -s "$APP_URL/api/config-status"
   ```
4. Check that the new (`code_tree_hash`, `config_hash`) pair is in `config/judged-hashes.json` (not yet built, plan ST0.02.05; interim: the last judged pair is in the ledger).
5. Without urgency, open a revert PR on `config/flags.json` with the same value. The owner approves it afterwards.
6. If the problem is an alias or index version, go to [RB-02](RB-02-alias-swap-back.md). If the box code was edited by hand, see [RB-04](RB-04-host-down.md).

## Verify
- Run the search and answer probes: `python3 ~/forge-ops/scripts/ops/forge_probes.py --stream bylaws-search` and `--stream bylaws-answer` (on t8).
- AL-23 clears within one monitor cycle (15 minutes) once the pair is judged.
- The bad behaviour no longer reproduces on the question that raised the alert.

## Rollback
- To turn the flag back ON: use the normal PR path with a passing gate. Do not use the kill-switch to switch things on.
- If the kill-switch made things worse: set the B0 preset (all quality flags off on current code).

## Ledger entry to file
- One regression row in `docs/quality/CLAIMS-LEDGER.md` (class LG-3): flag, old and new value, time of override, who, alert id, config hashes before and after.
- Link the revert PR in the row. See [RB-05](RB-05-deploy-reindex-lock.md) for the forward deploy rules.
