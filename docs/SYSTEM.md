# System map

What there is and how it connects. What is in use today stands in [STATUS.md](STATUS.md). Addresses and
folders are private: `rig-engineering/products/forge/`.

```
people ── browser ──► app on Render ──► Supabase: database, chat in real time
                         │    │   └────► Cloudflare worker and R2: chat media
WhatsApp ─► bridge ──────┘    │
                              ├────────► language models (lib/llm: order, limits, what may go where)
                              │
                              ├── today ► connector on t3 ► Qdrant (bylaws, office files), office drive
                              └── new ──► door on t7 ► Postgres and Qdrant of the new library
```

## Parts

| Part | Folder | Runs on |
|---|---|---|
| App: pages and API | `app`, `components`, `lib`, `prisma` | Render |
| WhatsApp bridge | `whatsapp-bridge` | Render |
| Media worker | `worker` | Cloudflare |
| Coworkers: browser, office, speech, windows helpers | `coworkers`, `lib/coworkers` | switched off unless a company is named |
| Connector to the office drive and the old search | `scripts/nas-connector`, `services/rag-core`, `services/ingest` | t3 |
| New library: reading, database, search, answers, exam, door | `services/forge-memory` | t7 |
| Backups, alarms, restore tests | `scripts/ops` | t3, t7, t8 |

## Where data lives

| Data | The one place | Copy |
|---|---|---|
| Projects, people, chat, payments, logs | Supabase Postgres | nightly dump |
| Chat media | Cloudflare R2 | none |
| Office files | the office drive | the office's own |
| Original bylaw papers | the vault on t7 | second copy on t3 |
| New library (papers read, rules, ties, tables) | Postgres `forge_law` on t7 | nightly backup on t7, a sealed copy a week on t8 |
| New search index | Qdrant on t7 | can be built again from Postgres |
| Old bylaw library | Qdrant on t3 | snapshot, second machine |

Only Postgres holds the truth of the new library. The search index is made from it and is never mended by hand.

## What runs by itself

Every job on every machine stands in [../infra/jobs.yaml](../infra/jobs.yaml). `python scripts/ops/jobs_check.py`
compares the list with the machines. Alarms: `scripts/ops/forge_monitor.py` on t8, limits in `scripts/ops/boxes.json`.

## Two rules of the design

1. **The app knows one door.** Chat, Bylaws tab and Files search ask the door; the door knows the library.
2. **Two kinds of text, two paths.** Bylaws are public and may go to outside models. Office text may go only to the services in `OFFICE_TEXT_PROVIDERS`.

## How a change reaches people

branch ► pull request ► checks and a practice run of the whole app ► `main` ► the same checks again ► `live` ► Render ►
a look at the live app. One button goes back: [runbooks/deploy-and-rollback.md](runbooks/deploy-and-rollback.md).
