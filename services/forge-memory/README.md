# forge-memory

The new memory of Forge: Postgres holds the truth, Qdrant holds a copy for searching that can always be made again.
One database per firm (`forge_firm_<key>`), and one shared library of official rules (`forge_law`) that never holds anything of a firm.

| Folder | What it does |
|---|---|
| `migrations/core` (every database), `migrations/law` (the library only), `migrations/firm` (a firm's database only) | the tables and the only functions a login may use; numbered, never edited once applied |
| `forge_memory/read` | papers to pages, tables and pieces, each with its page; numbers from scans need two readers that agree |
| `forge_memory/read/sorter.py` | what a paper is: rule, change, draft; two readings that must agree, or "not sure" |
| `forge_memory/index` | keeps the search copy in step, compares it, and refuses to empty itself |
| `forge_memory/search` | place, day and standing first, then two searches whose results are added together; `office.py` does the same over a firm's own files and projects |
| `forge_memory/answer` | our own model writes, code checks: every figure must stand in the quoted words of a real page |
| `forge_memory/figures` | ready figures (gaps, floor area ratio, height, cover, parking): a program walks the checked tables, a model only names rows and columns; what is in doubt goes on a list for a person and keeps the figures beside it from being told |
| `forge_memory/door` | the one way in for the app: signed requests, one key per firm, answers, page pictures, marks |
| `forge_memory/exam` | one way of marking for every system |

## Commands

```
python -m forge_memory upgrade <database>        make or upgrade a database, then load its keys
python -m forge_memory keys <database>           load the keys after the server was started again (--all --wait 120: every database, at each start)
python -m forge_memory door-key <database>       make the key the app signs its requests with
python -m forge_memory.index.run <database> <build>      make or continue a search copy, then compare it
python -m forge_memory.nightly                   backup, check, compare; writes nightly.json
python -m forge_memory restore <copy> <folder> <port>    bring a backup back beside the running server
python -m forge_memory.exam.run <database> <build> <exam.jsonl> --name <try>
python -m forge_memory.figures.run <database> [--place <state>] [--dry-run]       read the ready figures; goes on where it stopped
python -m forge_memory.figures.draw <database> --out <folder> [--place <state>]   100 of them by lot, with their pages, for a person who does not see ours (--score <folder>)
```

## Settings (environment)

`FORGE_PG_HOST`, `FORGE_PG_PORT`, `FORGE_PG_ADMIN`, `FORGE_PG_ADMIN_FILE`, `FORGE_SECRETS_DIR`, `FORGE_PG_BIN`, `FORGE_BACKUP_DIR`,
`FORGE_QDRANT_URL`, `FORGE_QDRANT_KEY_FILE`, `FORGE_WORK_DIR`, `FORGE_MODEL_URL`, `FORGE_MODEL_NAME`, `FORGE_EMBED_DEVICE` (default: the processor).
Reading: `FORGE_PAPERS_DIR`, `FORGE_PAPERS_MORE` (a second place, separated as in `PATH`), `FORGE_TESSERACT`, `FORGE_FONT`.
The model: `FORGE_MODEL_WAIT` (seconds for one answer), `FORGE_MODEL_PATIENCE` (how long a job waits for a model that is away),
`FORGE_MODEL_KEY` and `FORGE_MODEL_SERVED` (key and model name, when the server at `FORGE_MODEL_URL` wants them).
Ready figures: `FORGE_READY_FIGURES=1` lets an answer look at them first. It is off by default.
The door: `FORGE_DOOR_FILE` (which search copy belongs to which firm), `FORGE_DOOR_DESKS`, `FORGE_ORIGINALS` (folders a page may be shown from),
`FORGE_SEARCH_MODEL`, `FORGE_PASS_MINUTES` (longer when the model is slow).
Passwords and keys are read from files, never from the settings themselves.

## Rules that must stay true

- A login can only do what its group may do; no program can sign a paper as a person.
- A pass (who is asking, for how long) is made by the app and checked by the database. It works in one database only.
- The search copy holds no words of a file. Rights are checked again in Postgres when a passage is opened.
- One question searches the official papers and the office's files together; every part of an answer says which of them it comes from.
- A later paper that changes a rule is always named. If its place in the rule could not be found, the answer says so and gives its page (`unplaced_changes`, law 0036).
- A ready figure is never told while the same paper, a paper of the same law or a paper of the asked place holds something doubtful, waiting or unread that may be the rule for the same case.
- Draft, replaced and "not sure" papers are never given as today's rule.

Tests: `pytest` in this folder; they need a test server (see `tests/conftest.py`) and are skipped where one is missing.
