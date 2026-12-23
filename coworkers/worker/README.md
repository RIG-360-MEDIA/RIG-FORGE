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
| `COWORKERS_FULL_MAIL` | `on`: read whole emails, write drafts, use labels. Leave it `off` until Google gave Forge the wider Gmail permission (`gmail.modify`, in place of `gmail.metadata`) and the privacy page says so |
| `COWORKERS_AT_ONCE` | Jobs at the same time (4) |
| `COWORKERS_MODEL_PLACES` | Answers one of our own model machines gives at once (2) |

Several workers may run together: a job is only ever held by one. Give the program a memory limit and no open ports.
