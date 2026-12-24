# Coworkers worker

The web app only stores jobs and answers. This separate program carries them out.

    node --import tsx coworkers/worker/main.ts

| Setting | What it is |
|---|---|
| `DATABASE_URL` | Forge's database |
| `COWORKERS_ORG_IDS` | Firms that may use coworkers, with commas. Same as in the web app |
| `COWORKERS_FORGE_HOSTS` | Forge's own addresses, with commas. Coworkers are kept off them |
| `COWORKERS_TICKET_KEY` | `name:key`. A random key of 32 bytes or more, in base64. Worker only |
| `COWORKERS_TICKET_KEYS_OLD` | Older keys while you change over |
| `COWORKERS_COMMAND_PRIVATE_KEY` | Signs commands to people's computers (P-256, PKCS8, base64). **Never give it to the web app** |
| `COWORKERS_COMMAND_KEY` | Its public half, the same value the web app has. Given here it is checked |
| `COWORKERS_SEARCH_URL` | Our own SearXNG search service. Without it, web search says it is not set up |
| `COWORKERS_KEY_<NAME>` | The key of an outside model whose stored key name is `<name>` |
| `COWORKERS_BOOK_DIR` | Full path to a folder **outside the database**, for the list of what was deleted. Make it once; without it the worker does not start |
| `COWORKERS_VERSION` | Which build this is, for RIG's own view. Without it the number in `package.json` |
| `COWORKERS_AT_ONCE` | Jobs at the same time (4) |
| `COWORKERS_MODEL_PLACES` | Answers one of our own model machines gives at once (2) |

Several workers may run together: a job is only ever held by one. Give the program a memory limit and no open ports.

## When something is wrong

Every half minute the worker looks whether something is wrong and tells one person by the bell in Forge. It cannot tell anybody that it is dead itself, so the web app does that part. For the web app:

| Name | What |
|---|---|
| `COWORKERS_RIG_PEOPLE` | Who may open RIG's own view of all firms: `firm id:person id`, with commas. Their firm must stand in `COWORKERS_ORG_IDS` too. Empty: nobody |
| `CRON_SECRET` | Forge's own. Something outside calls `POST /api/cron/coworkers-watch` every few minutes with it in the header `x-cron-secret`. Without that call, a silent worker is only noticed when somebody has the Coworkers page open |

## When an older copy of the database is put back

1. Stop the worker first, then put the copy back, then start the worker again. That is all.
2. The worker notices it by itself: the book in `COWORKERS_BOOK_DIR` is further than the database. To say it yourself, start it **once** with `--after-restore`.
3. Before anything else runs, it cancels every open yes and every computer link, marks what was on its way as "not sure", stops all jobs until their person writes again, and deletes again what was deleted since the copy was made. It writes one line in each firm's record and tells the admins with the bell.

Rules for the book:

- Keep it on another disk than the database, and back it up apart from it. **Never** put an old book back together with an old database: then nobody can tell.
- It holds random names only (which talk, which note), no words of anybody.
- Keep no copy of the database for longer than 400 days. The book forgets after that, and what was deleted could come back.
- When the book is empty but the database is not new, the worker takes the careful way too: it treats it like a restore, and says that the list of deletions was missing.
- A test copy of the database needs its own, empty book. Its open yeses are then cancelled, so it cannot send anything.
