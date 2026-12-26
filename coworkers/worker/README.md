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
| `COWORKERS_BROWSER_URL` | The coworkers' own browser program (see `coworkers/browser/README.md`). Without it, only the person's own Chrome can be used |
| `COWORKERS_BROWSER_LINE` | Forge's own address (`https://…`), when the browser program can only be reached from this computer. The worker then fetches the page's requests at Forge and brings the answers, so no port has to be opened. The web app gets `COWORKERS_BROWSER_URL=through-worker` |
| `COWORKERS_SEARCH_URL` | Our own SearXNG search service. Without it, web search says it is not set up |
| `COWORKERS_SEARCH_URL_2` | A second search service of the same kind. It is asked when the first does not work |
| `COWORKERS_COPIES_URL` | A service that keeps old pages, such as `https://web.archive.org`. When a page refuses us or its site is down, its last copy is read and always called a copy with its date. Not behind a sign-in, and not where the site says no. The address of the page goes to that service. Leave it empty for no copies |
| `COWORKERS_CODE_BOX` | `on`: coworkers may run small Python programs of their own in a locked box on this computer (Linux with systemd). At the start the worker tries its walls from inside; with a hole in one the tool is not there, and the log says which |
| `COWORKERS_CODE_PYTHON` | Full path of a Python folder (a venv) with more in it, such as openpyxl and matplotlib. Without it the Python of the system |
| `COWORKERS_SPEECH_URL`, `COWORKERS_SPEECH_KEY` | Our own speech program (`coworkers/speech/serve.py`), the same values the web app has. The worker writes long recordings down with it. Without it they wait |
| `COWORKERS_KEY_<NAME>` | The key of an outside model whose stored key name is `<name>` |
| `COWORKERS_BOOK_DIR` | Full path to a folder **outside the database**, for the list of what was deleted. Make it once; without it the worker does not start |
| `COWORKERS_VERSION` | Which build this is, for RIG's own view. Without it the number in `package.json` |
| `COWORKERS_FULL_MAIL` | `on`: read whole emails, write drafts, use labels. Leave it `off` until Google gave Forge the wider Gmail permission (`gmail.modify`, in place of `gmail.metadata`) and the privacy page says so |
| `APS_CLIENT_ID`, `APS_CLIENT_SECRET` | Forge's own number and secret at Autodesk (aps.autodesk.com), the same values the web app has. The address to come back to there is `https://<forge>/api/coworkers/autodesk/signed-in`. Both or none: without them Autodesk says that it is not set up |
| `DGX_BASE_URL`, `DGX_MODEL`, `DGX_API_KEY` | Our own model on the DGX. Works only on a computer where its connector window is open. The worker puts it on the list for every firm at its start |
| `DGX_HOURS` | When it is on, Indian time: `always`, or `18:07-08:55`. Left out: from 6:07 pm to 8:55 am. Jobs wait when it is off |
| `QWEN_BASE_URL`, `QWEN_MODEL` | Our own Qwen, put on the list the same way. No key. Asked one thing at a time: `QWEN_AT_ONCE` for more, when it was started with more places. `QWEN_CONTEXT`: how much it reads at once (16000), as it was started |
| `COWORKERS_AT_ONCE` | Jobs at the same time (4) |
| `COWORKERS_MODEL_PLACES` | Answers one of our own model machines gives at once (2). A model may have its own number, as the DGX has (8). Counted for each worker: with two workers it is twice as many |

Try the DGX model, with made-up questions only: `node --import tsx tests/coworkers-lab/dgx.lab.ts`. It reads the three `DGX_` lines of `.env` and nothing else of it.

Several workers may run together: a job is only ever held by one. Give the program a memory limit and no open ports.

## Its own login to the database

The worker never signs in as the owner of the database. `scripts/coworkers/worker-login.ts` makes it a login of its own, `coworkers_worker`:

- It opens the coworkers' own tables, and of Forge only the tables named in `lib/coworkers/worker-login.ts`, only for the firms given with `--firms`.
- Passwords of people cannot be read, not even by mistake. No other table of Forge opens.
- The password is made when the login is made, goes straight to the place given with `--hand-to`, and is never shown.

Run it again, without `--hand-to`, after new tables or new columns were added and after another firm starts to use coworkers: until then the worker does not see them. If the worker says "permission denied", this is why. To test everything under such a login: `COWORKERS_TEST_LOGIN=1` before the test command.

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
