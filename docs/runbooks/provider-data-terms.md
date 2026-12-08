# Provider data terms: what leaves Forge, to whom (gap A14, decision D-4)

What each outside service receives from Forge, by data class, and what must be
checked in its terms. Every "Terms" cell is **OWNER TO CONFIRM**: nothing below
about a provider's retention, training use or region has been verified against
a signed agreement or the current published terms. Review quarterly and when a
provider, tier or key changes.

## Data classes

| Class | Examples | Rule |
|---|---|---|
| C0 Public | bylaws, national codes, gazettes | may go to any approved provider |
| C1 Internal | project names, office file passages, task text | approved providers on paid / no-training tiers only |
| C2 Personal | names, phone numbers, emails, chat text written by staff | as C1, plus DPDP purpose limits; minimise |
| C3 Sensitive / ID | Aadhaar, PAN, passport, bank, salary | never sent: excluded from the index (gap A1), masked in questions and tool output (gap A2) |

## Who receives what

| Provider | Used for | Receives | Classes | Code | Terms (OWNER TO CONFIRM) |
|---|---|---|---|---|---|
| OpenAI | answers, assistant chat | system prompt, the question, recent chat turns, retrieved passages (bylaws and office files), tool results | C0, C1, C2 | `lib/llm/provider.ts` (`OPENAI_API_KEYS`) | API data retention period; no training on API data; zero-retention eligibility; region |
| Groq | assistant fallback | as OpenAI | C0, C1, C2 | `GROQ_API_KEYS` | free vs paid tier retention; training use |
| Google Gemini | assistant fallback | as OpenAI | C0, C1, C2 | `GEMINI_API_KEYS` | free tier may use prompts to improve products: confirm a paid tier before C1/C2 |
| Cerebras | assistant fallback | as OpenAI | C0, C1, C2 | `CEREBRAS_API_KEYS` | retention; training use |
| Local model (t3, vLLM/Ollama via Cloudflare Tunnel) | chat when first in order; document answers only if `RAG_ANSWER_LOCAL_FIRST=true` | as OpenAI | all except C3 | `LOCAL_LLM_BASE_URL` | own hardware; Cloudflare sees TLS-terminated traffic (see Cloudflare row) |
| Hugging Face Inference | embeddings when the connector is unavailable | the question text; on indexing, passage text | C0, C1 | `lib/rag/embeddings.ts` (`HF_API_KEY`) | inference API logging and retention |
| Trijya connector (t3) | embeddings, NAS file access, page lookup | questions, file paths, file bytes | C0 to C2 | `TRIJYA_NAS_BASE_URL` | own hardware |
| Qdrant (t3, self-hosted) | passage index | passage text and vectors | C0, C1 | `lib/rag/qdrant.ts` | own hardware; backups `C:\forge-backups\qdrant` |
| Supabase (Postgres) | all app data incl. `RagQueryLog`, `RagFeedback`, chats | everything stored by Forge | C0 to C2 | `DATABASE_URL` | region (handoff notes say Tokyo: confirm), backup window, DPA signed? |
| Cloudflare (Tunnel, Access, R2, Workers) | tunnel to t3, chat media storage | traffic to t3 (TLS terminates at Cloudflare), chat attachments | C0 to C2 | `CF_ACCESS_*`, `R2_*` | DPA; log retention; R2 region |
| Render | app hosting | all requests and logs | C0 to C2 | `render.yaml` | log retention window; region |
| Google Workspace APIs (per user) | Gmail, Calendar, Drive tools when the user connects them | message drafts, events, file names the user asks for | C2 | `lib/assistant/tools/gmail.ts` etc. | the user's own Google account terms |
| WhatsApp bridge | admin-only messaging tools | messages the admin confirms | C2 | `whatsapp-bridge/` | Meta terms for the number used |
| GitHub (Actions) | cron triggers, CI | no user data (CRON_SECRET only) | none | `.github/workflows` | n/a |

## Controls in code

- ID documents never indexed, never read by the assistant (A1, A2).
- Document answers exclude the local model unless `RAG_ANSWER_LOCAL_FIRST=true` (`answerProviders`).
- Circuit breakers (F14) skip a failing provider; when all are down the answer is
  the retrieved passages only, so no text goes to any provider.
- Tool output is wrapped as untrusted data and summarised before storage (A3, A8).
- Folder access policies (A4) keep restricted folders out of answers for people
  who may not open them, so their passages are not sent on those people's behalf.

## Owner checklist (quarterly)

1. For each provider row: current tier, retention, training opt-out, region, DPA. Record date and link.
2. Remove keys of any provider whose terms are not confirmed for C1/C2, or put it
   last in `ASSISTANT_PROVIDER_ORDER` and keep it for C0 only (needs code: D-4).
3. Confirm Supabase and Render regions and backup/log windows; update `dpdp-erasure.md`.
4. Record the review in the DPDP register.
