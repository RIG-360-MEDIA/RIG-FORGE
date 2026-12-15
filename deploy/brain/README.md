# deploy/brain: the production 27B server on t7

Plan ST4.02.01 L4 (WP-33), bundle B2 (answers). This folder is the box side of the brain. The app side
(health/version/tokenize client, limiter) is `lib/llm/brain-client.ts` and `lib/llm/concurrency.ts` (#40).

## What it serves

Exactly the server B0 measured (evidence S0.09 B0-ANS-BYDEV `run.md`), so B0, the B1 gate and the B2 eval
describe production:

| Item | Value (all in `brain.conf`) |
|---|---|
| Runtime | official ggml-org llama.cpp release `b11344`, both archives sha256-pinned |
| Model | Collect's Ollama blob `qwen3.8:27b` Q4_K_M, `sha256-f5f1dd89...`, 16,810,714,464 B, used read-only |
| Alias | `qwen3.8-27b-q4_k_m` (the app's `LOCAL_LLM_MODEL`) |
| Bind | `100.72.225.89:11665` (tailnet). Production reaches it only through the Cloudflare Access tunnel (owner item 4) |
| Flags | `-ngl all -fa on -c 32768 -np 2 -ctk q8_0 -ctv q8_0 --jinja --reasoning-budget 0 --spec-type draft-mtp --spec-draft-n-max 3 --metrics --no-webui` |
| Logging | no `--verbose`, no request or prompt logging: `LOG_BODIES=false` |
| VRAM | 18.85 of 24.56 GB (B0). It does not load beside another 27B on the same GPU (OWN-13) |

`serve-27b.sh --print-command` prints the exact command; a test pins it word for word to B0's.

## Health

`health-check.sh`: `GET /health` must be 200 (llama-server answers 503 while loading) and `GET /v1/models`
must list the alias; each request gives up after `HEALTH_TIMEOUT_S` (10 s). `/metrics` shows slot use.
Polled from t3 every 5 minutes into a log (host check only, not the user route):

```
*/5 * * * * BRAIN_URL=http://100.72.225.89:11665 ~/forge-brain-check/deploy/brain/health-check.sh >> ~/forge-brain-check/health.log 2>&1
```

The #40 app route `/api/health/brain` stays "not configured": llama-server does not serve the #40
`/health` + `/version` + `/tokenize` contract (waiver W2-05/06). `write-version.sh` writes the #40 VERSION
fields to `VERSION.json` next to the release so the record exists on the box.

## Timeouts

| Where | Value | Why |
|---|---|---|
| App `LOCAL_LLM_TIMEOUT_MS` | 120000 | B0: item p50 23 s, p95 39 s; the 25 s default cuts answers (b2-plan F-8) |
| App `ASSISTANT_REQUEST_TIMEOUT_MS` | 120000 | the 45 s router total would cut them too |
| App first token (`LLM_FIRST_TOKEN_TIMEOUT_MS_LOCAL`) | 20000 (default) | B0 per-call p95 is 18 s for the whole call |
| App limiter | 2 in flight, 2 queued, 15 s queue wait, then 429 and failover | matches the 2 server slots |
| llama-server HTTP timeout | 600 s (llama.cpp default, not changed) | the app always gives up first |
| Health requests | 10 s | |

The app values are set in Render env / `config/flags.json` by the B2 flags PR, not by these scripts;
`brain.conf` states them (`APP_*`) so server and app are described in one place.

## Install (t7, from a tag; never hand-edit on the box)

1. On the laptop: merge, then tag the commit, e.g. `git tag brain-2026-12-16-1 <sha> && git push origin brain-2026-12-16-1`.
2. On t7 (WSL): clone or fetch the repo to `~/forge-brain-src`, `git checkout brain-2026-12-16-1`.
3. Copy the two llama.cpp archives to `~/forge-brain/dist/` (B0 has them; `deploy.sh` checks the sha256).
4. `~/forge-brain-src/deploy/brain/deploy.sh --check-only` (refuses a dirty or untagged checkout).
5. `~/forge-brain-src/deploy/brain/deploy.sh` installs the runtime, the release and the user unit, and
   checks the model file; it does NOT start the server. `--restart` also restarts the unit, waits for
   health (up to 10 minutes) and writes `VERSION.json`. Only after OWN-13 is settled (GPU owner).

Rollback: deploy the previous tag (`current` points at `releases/<sha>`; older releases stay).

## Not covered here (owner items)

- The Cloudflare tunnel hostname and Access policy (owner item 4) and the Render env change (item 7).
- Starting WSL and the unit after a Windows reboot (owner item 11; t7's Windows side refuses SSH).
- OWN-09 (Windows Update pause) and OWN-13 (sharing the t7 GPU with Collect, RIG-Video, mesh-llm).
