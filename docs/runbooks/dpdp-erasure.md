# DPDP: retention and erasure of RAG and assistant data (gap A14)

Scope: what Forge stores about a person's document questions and assistant
chats, how long it is kept, and how to erase it on request under India's
Digital Personal Data Protection Act, 2023 (DPDP). Provider-side data (what
leaves Forge) is in `provider-data-terms.md`.

Legal timelines and grounds below are the owner's to confirm with counsel; this
runbook describes what the system does, not legal advice.

## 1. What is stored, where, for how long

| Data | Table / place | Holds | Kept |
|---|---|---|---|
| Search question log | `RagQueryLog` (Supabase) | user id, question with ID numbers masked, state, outcome, passage references (path, passage number, score; never passage text), provider, model | 365 days, then deleted by `/api/cron/rag-retention` (`RAG_LOG_RETENTION_DAYS`, minimum 30) |
| Answer feedback | `RagFeedback` (Supabase) | user id, query log id, thumbs, reason tags, comment (masked) | 365 days, same job |
| Assistant chats | `AssistantConversation`, `AssistantMessage` | the conversation and every message; tool calls stored as summaries only (gap A3) | until the person deletes them or erasure |
| Answer cache | `AssistantResponseCache` | reply keyed by a hash of user + query | minutes (`expiresAt`), not attributable without the key |
| Usage counters | `AssistantUsage` | hourly counts per user and provider, no content | kept (billing/limits); erased with the account |
| Confirmed actions | `AssistantAuditLog` | actions the person confirmed (send, create) | kept for accountability; the link to the deleted chat is cleared |
| Admin edit history | `RagDocumentHistory`, `RuleHistory`, `NasFolderPolicyHistory` | which admin changed a registry row, rule or folder policy | kept (append-only audit) |
| Document index | Qdrant `nas_documents_e5`, `trijya_bylaws_e5` (t3) | document passages, not questions | follows the source file; ID documents excluded (gap A1) |
| Server logs | Render logs | request lines, `[dpdp-erasure]`, `[llm-breaker]` records; no question text by design | Render's log retention (owner to confirm the plan's window) |
| Backups | Supabase backups; `C:\forge-backups\qdrant` (t3) | snapshots of the above | Supabase plan window; Qdrant nightly, see backup runbook |

Masking: identity numbers (Aadhaar, PAN, passport, bank account and similar;
`lib/privacy/sensitive.ts`) are masked before a question or comment is stored.

## 2. Retention job

- Route: `POST /api/cron/rag-retention` with header `x-cron-secret` (CRON_SECRET).
- Schedule: daily 02:15 IST, `.github/workflows/forgie-crons.yml` (`45 20 * * *` UTC).
- Dry run: `POST /api/cron/rag-retention?dryRun=1` returns per-company counts without deleting.
- Runs once per active company; a missing table is reported as skipped, not an error.
- Check: the job's JSON result is in the Actions log and as `[cron/rag-retention]` in Render logs.

## 3. Erasure on request

Who: an admin runs the dry run; only a SUPER ADMIN runs the real erasure.

1. Record the request (date received, requester, identity check done, user id)
   in the DPDP request register (owner keeps it; not in git).
2. Find the user id: Knowledge admin > Privacy, or People.
3. Dry run: Knowledge admin > Privacy > enter the user id > "Count". Or
   `POST /api/admin/privacy/erase {"userId": "...", "dryRun": true}`.
   Copy the counts into the register.
4. Erase: a SUPER ADMIN types the user id again and presses "Erase".
   API: `{"userId": "...", "dryRun": false, "confirm": "<same id>"}`.
   Removed in one transaction: the person's `RagQueryLog` rows, their
   `RagFeedback` and any feedback on their questions, their assistant
   conversations and every message in them.
5. Verify: run the dry run again; every count must be 0. Copy the
   `[dpdp-erasure]` log line (who, whom, counts, time) into the register.
6. Backups: erased rows remain in Supabase backups until those expire
   (point-in-time window of the plan). Do not restore a backup over live
   data without re-running step 4 for every erasure since that backup.
7. Not erased (state this in the reply to the requester): confirmed-action
   audit rows, usage counters, admin edit history (legitimate purposes:
   accountability, security), and anything held by providers under their own
   terms (`provider-data-terms.md`).
8. Account deletion (all other data: tasks, messages, profile) is a separate
   process; erasure here does not deactivate the account.

## 4. Tests

- `tests/unit/retention.test.ts`: cutoff, dry run changes nothing, real run
  deletes only past-cutoff rows, erasure removes one person and only them,
  missing tables tolerated.
- Quarterly: run the dry run for a test user on production and check counts
  against a direct SQL count (owner).

## 5. Open items (owner)

- Confirm the 365-day period and the legal grounds for the kept items.
- Confirm Render and Supabase log/backup windows and record them above.
- Decide who answers requests and the reply template.
