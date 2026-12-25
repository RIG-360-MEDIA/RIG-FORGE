# The new Forge system: running it for a firm

For an operator. No machine names: put your own addresses in your own notes, outside the repository.
Everything is off until `FORGE_DOOR=on`. Papers are sorted by AI and not checked by a person; say so to users.

## Parts

| Part | Runs where | Holds |
|---|---|---|
| The app (this repository) | your web host | people, projects, tasks, chats |
| The engine ("the door", `services/forge-memory`) | the firm's server | Postgres (the truth), a search copy, the answer model |

The two talk over signed requests, one key per firm. The engine has no login to the app's database.

## Set up a firm (the first or a second)

Each firm has its own database, key and search copy. Nothing of one firm is readable through another's.

1. Server: `python -m forge_memory upgrade forge_firm_<key>` (the shared library `forge_law` is made once).
2. `python -m forge_memory door-key forge_firm_<key>`. The key stays in its file; copy it to the app's settings by a safe way. Never paste it into chat or git.
3. Read the firm's files in (see `services/forge-memory/README.md`), then `python -m forge_memory.index.run forge_firm_<key> <build>`.
4. Add the firm to the file named by `FORGE_DOOR_FILE`:
   `{"law": {"database": "forge_law", "build": "<build>"}, "firms": {"<key>": {"build": "<build>", "in_house": false}}}`
5. The engine's settings: `FORGE_APP_URL` (the app, for live facts), `FORGE_STATES_FILE` (exam results by state, optional). Restart the engine.
6. The app's settings: `FORGE_DOOR=on`, `FORGE_DOOR_FIRMS={"<organisation id>": {"firm": "<key>", "key": "<the key>"}}`,
   `FORGE_DOOR_URL`, `FORGE_DOOR_LIBRARY` (the name of the library that may answer). One key or firm name must never be used twice.
7. The project list for reading the firm's files: `python -m forge_memory.door.project_list <key> --out <file>`.
8. Once a day: `POST /api/cron/forge-rules-changed` with the cron secret (`.github/workflows/forgie-crons.yml` does it).
9. After each exam: `python -m forge_memory.door.scores_file --out <FORGE_STATES_FILE> --rows <results>` (see the file's own words).

**One app instance is assumed.** The memory that refuses a copied request and counts the uses of a permission slip
lives in the app's process. With several instances behind a balancer, move it to a shared store first.

Each use of the project list (asked with the firm's key, no person) leaves one log line, with no content.

## Check it

- A question about a rule gives an answer with pages that open.
- "How many tasks are late?" gives the same count as the app's own list.
- Sign in as a client account: it gets nothing.
- Stop the engine: the chat still answers the old way.

## Switch off

Remove `FORGE_DOOR` (or set it to anything but `on`). Today's search answers again. Nothing needs to be deleted.

## Erase a person on request

1. In the app: Knowledge admin > Privacy (see `dpdp-erasure.md`): count, then erase.
2. On the server: `python -m forge_memory.door.erase_person <key> <user id>` (counts), then again with `--really`.
3. Note in your request register that backups keep a copy until they are dropped by age.
4. The app's own erase (step 1) does **not** remove these; do them by hand:
   - notices to admins that name the person ("A figure was reported as wrong") and "A rule you used has changed";
   - messages of team chats and threads, including what Forgie answered there;
   - tasks, tickets, comments, payments and project records that name the person;
   - `AssistantAuditLog` (actions the person confirmed) and admin edit histories, kept for accountability;
   - usage counters, server log lines, and backups.

## What it does not do

- A photo or plan is read for its words only; the shapes of a drawing are not understood.
- The permitted figures of an area statement are typed by the architect.
- A "checklist" holds what one answer names, not every approval there is.
- Payments, calendar and mail are answered only in a private chat, never in a team chat.
- Calendar and mail: only the newest items, with the person's Google sign-in; the lines are not kept in the chat history
  (the app's older Gmail tool keeps its own answers as before).
