# RB-03 Provider outage, quota exhausted, latency or error spikes

Use this when the answer path is slow, failing, degraded, or out of free quota. The code has per-provider circuit breakers (`lib/llm/circuit-breaker.ts`). When every provider is open, the app shows the retrieved passages with citations (sources-only mode).

## Trigger (alerts)
- AL-01 bylaws answer probe (page, with RB-04). AL-03 latency (warn). AL-04 error rate (page).
- AL-05 degraded rate (warn). AL-06 provider quota headroom (warn).
- AL-22 eval and judging budget (warn). AL-25 unsigned trace completeness (warn).

## Preconditions
- Render dashboard access (logs and environment).
- Know the failover order: env `ASSISTANT_PROVIDER_ORDER`. Provider keys are in `OPENAI_API_KEYS`, `GROQ_API_KEYS`, `GEMINI_API_KEYS`, `CEREBRAS_API_KEYS`. Never paste key values anywhere.

## Steps
1. Check the app and provider health.
   ```
   curl -s "$APP_URL/api/health/providers"
   curl -s "$APP_URL/api/health"
   ```
2. Read breaker state. In Render logs, search for `[llm-breaker]` lines. They show open, half-open and closed changes.
3. Decide:
   - One provider open, others closed: do nothing. Traffic fails over by itself. Watch AL-05.
   - All open: the app is in sources-only mode. Check each provider's status page. Wait. Do not restart in a loop.
   - Local model down: see [RB-04](RB-04-host-down.md).
4. Quota (AL-06): see which chain member is below 20 percent. Move it down in `ASSISTANT_PROVIDER_ORDER` in the Render environment (owner OK, a restart follows). Groq key note (OWN-12): keys are owner-held; add or rotate through the owner only.
5. Budget (AL-22): the owner decides under D-22. Pause weekly runs and hourly answer probes first. Never pause the search probes.
6. AL-25: find the unsigned requests in the trace log. If a client lost its signing config, see [RB-12](RB-12-holdout-and-eval-keys.md).

## Verify
- `forge_probes.py --stream bylaws-answer` (and `nas-answer`) passes twice in a row.
- AL-04 and AL-05 back under their thresholds for one hour.
- `forge_probes.py --availability` shows at least 99 percent for the last 24 hours.

## Rollback
- Put `ASSISTANT_PROVIDER_ORDER` back to the previous value. Previous value is in the ledger row.

## Ledger entry to file
- An incident row in `docs/quality/CLAIMS-LEDGER.md`: start and end time, providers affected, mode (failover or sources-only), minutes degraded, any env change.
- Provider data terms: [provider-data-terms.md](provider-data-terms.md).
