# Forge decisions

Owner decisions from the RAG plan (`rag-research-final/PLAN/22-RISKS-AND-DECISIONS.md`, decisions D-1 to D-10). Each entry gives what was decided, why, what enforces it in code and how to change it. The owner's instruction of 9 Dec 2026 was to take the recommended option for D-3, D-4, D-6 and D-8 and put it live.

---

## D-3. GPU priority on TRIJYA-3 (ROBIN and Forge)

**Decided (9 Dec 2026):**
- Forge's live work (search embeddings) has a fixed 4 GB of GPU memory.
- Forge's bulk GPU work (index builds and re-embedding) runs only at night, 22:00 to 07:00 IST.
- ROBIN keeps the rest of the GPU.

**Why:** t3's GPU is shared. A bulk embed by day pushed the connector onto the CPU on 8 Dec, which slowed every live search behind it. Live search needs little memory and must stay fast. Bulk work can wait for the night, when ROBIN and staff are quiet. Parsing and OCR use the CPU, so they still run by day.

**Enforced by:**
- `scripts/nas-connector/rag_embed.py`: `NAS_RAG_EMBED_GPU_MB` (default 4096) caps the embedder's memory arena.
- `services/ingest/forge_ingest/store.py`:
  - `bulk_gpu_allowed` makes bulk embedding wait for the night window (setting `FORGE_INGEST_GPU_NIGHT_ONLY`, default on).
  - At night it still pauses while the GPU is over `FORGE_INGEST_GPU_BUSY_PCT` (60%).
- `scripts/ops/gpu-monitor.sh` records VRAM use every minute (`~/forge-ops/gpu.jsonl`).

**Tested by:** `services/ingest/tests/test_store_ocr_privacy.py` (`test_d3_*`).

**To change:** for a one-off day run the owner allows, start ingest with `FORGE_INGEST_GPU_NIGHT_ONLY=0`. To change the hours, edit `is_night`.

**Note:** this applies from the next deploy of the ingest code to t3 (`~/forge-ingest/current`). A build that is already running keeps its old code.

---

## D-4. Which AI providers may see which data

**Decided (9 Dec 2026):**

| Data | Providers allowed |
|---|---|
| Public bylaw and code text (the bylaws library) | Any paid provider, cloud included |
| The firm's office files (NAS documents, file contents read by the assistant) | The firm's own models only: `local` (t3) and `brain` (t7). A cloud provider only if a client allows that named provider in writing. |

**Why:**
- Office files hold client drawings, fees, agreements and personal papers. Masking ID numbers (A1, A2) does not make the rest safe to send outside.
- Provider terms are still "owner to confirm" (runbook `docs/runbooks/provider-data-terms.md`).
- Bylaw text is public, so the only cost of sending it is money.

**Enforced by:** the provider order and data-class routing in `lib/llm/` (gap A2). This lands in the PR after the `brain` provider change (branch `feat/brain-27b`) merges, because both touch `lib/llm/provider.ts`. Until then the masking from A1/A2 is the only control. Status: `security-access-status.md` in the streams' notes folder.

**To change:** `OFFICE_FILE_PROVIDERS` (comma-separated provider names a client has allowed) once the code lands.

---

## D-6. States the rules database covers first

**Decided (9 Dec 2026):** Uttarakhand (MDDA and the state bye-laws) first, then Uttar Pradesh. Other states follow when an active Trijya project needs them.

**Why:**
- Most of Trijya's projects and client questions are in Dehradun, Mussoorie, Haridwar and Rishikesh, then western UP.
- Rules need an architect to approve each row (gold set and rules review, D-5), and that time is the bottleneck. Two states done well beat 36 done thinly.

**Enforced by:** `lib/rules/scope.ts` (`rulesFirstStates`, default `Uttarakhand,Uttar Pradesh`).
- The rules review queue (`lib/rules/admin-store.ts` `documentsWithRules`) lists these states' documents first.
- The rules-db stream builds rules for these states first.

**Tested by:** `tests/unit/rules-scope.test.ts`.

**To change:** setting `RULES_FIRST_STATES`, for example `Uttarakhand,Uttar Pradesh,Delhi`.

---

## D-8. How staff map to NAS permissions

**Options:**
- (a) Mirror the NAS's own per-user ACLs.
- (b) Admin-defined folder policies in Forge.

**Decided (9 Dec 2026):** (b), admin folder policies, with defaults seeded and live.

**Why:** a read-only listing of all seven NAS shares (two folder levels, 9 Dec) found no per-person structure that ACLs could carry:
- The NAS is reached with one shared service account (the connector logs in as one user over SMB).
- Staff have no NAS accounts that map to Forge users.
- Per-person data lives in ordinary folders (`WD /Users/<name>`), not behind per-user shares.

Mirroring ACLs would therefore copy "everyone can read everything". The plan's fallback (R-13) is admin policies, using the same filtering code.

**Enforced by:**
- `lib/nas/folder-policy.ts` (pure rules) and `lib/nas/folder-access.ts` (loading, caching, fail-closed).
- Every NAS route, the assistant's NAS tools and the NAS answer path check or filter by these (`tests/unit/folder-access-guards.test.ts`).

**Defaults:** `lib/nas/default-folder-policies.ts`, seeded into production on 9 Dec 2026 (48 policies) by `scripts/ops/seed-folder-policies.ts`.
- **Personal folders** (`WD /Users/<name>`): only that person and admins. Folders with no Forge account behind them are admins only.
- **Admins only:**
  - accounts, tax and offers;
  - ID scans and registry deeds (`Seagate Scan`, `Seagate 1scan`, `WD Scans`);
  - other businesses' and associations' papers (Himalayan Flyers, DBAA, HASA, Skymax);
  - raw drive backups;
  - resumes, hiring and resignation papers;
  - signature scans and licence keys.
- **Identity and financial papers anywhere on the NAS,** by file or folder name (Aadhaar, PAN, passport, ITR, Form 16, salary slips, bank statements; `lib/privacy/sensitive.ts`): admins, plus the owner of the personal folder they sit in.
- **Everything else** (projects, standards, bye-laws, libraries) stays open to the whole firm, as before.

**Verified live (9 Dec 2026):** the production code was run against the production database and NAS as an employee and as an admin.
- The employee's listing of `WD /Users` shows only his own folder; restricted folders are refused.
- Searches drop results from restricted folders. The admin sees everything.

**To change:** an admin edits policies in Forge (Knowledge > Folder access); every change is logged in `NasFolderPolicyHistory`. A new person's folder needs a policy when it is created. Rollback of the seed: `scripts/ops/seed-folder-policies.ts --rollback --apply` (removes seeded rows no admin has edited).

**Revisit when:** the firm moves to per-person NAS accounts. Then option (a) (an ACL crawl feeding `aclPrincipals`, plan S3.4) can replace or sit under these policies.
