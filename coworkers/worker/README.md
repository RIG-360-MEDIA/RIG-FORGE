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
| `COWORKERS_SEARCH_URL_2` | A second search service of the same kind. It is asked when the first does not work |
| `COWORKERS_COPIES_URL` | A service that keeps old pages, such as `https://web.archive.org`. When a page refuses us or its site is down, its last copy is read and always called a copy with its date. Not behind a sign-in, and not where the site says no. The address of the page goes to that service. Leave it empty for no copies |
| `COWORKERS_SPEECH_URL`, `COWORKERS_SPEECH_KEY` | Our own speech program (`coworkers/speech/serve.py`), the same values the web app has. The worker writes long recordings down with it. Without it they wait |
| `COWORKERS_KEY_<NAME>` | The key of an outside model whose stored key name is `<name>` |
| `COWORKERS_FULL_MAIL` | `on`: read whole emails, write drafts, use labels. Leave it `off` until Google gave Forge the wider Gmail permission (`gmail.modify`, in place of `gmail.metadata`) and the privacy page says so |
| `DGX_BASE_URL`, `DGX_MODEL`, `DGX_API_KEY` | Our own model on the DGX. Works only on a computer where its connector window is open. It is on from about 6 pm to 9 am |
| `COWORKERS_AT_ONCE` | Jobs at the same time (4) |
| `COWORKERS_MODEL_PLACES` | Answers one of our own model machines gives at once (2). A model may have its own number, as the DGX has (8). Counted for each worker: with two workers it is twice as many |

Try the DGX model, with made-up questions only: `node --import tsx tests/coworkers-lab/dgx.lab.ts`. It reads the three `DGX_` lines of `.env` and nothing else of it.

Several workers may run together: a job is only ever held by one. Give the program a memory limit and no open ports.
