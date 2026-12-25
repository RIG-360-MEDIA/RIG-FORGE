# Status

**Checked: 25 December 2026.** Whoever changes what is true changes this page in the same pull request.

## What people use today

| Part | State |
|---|---|
| App (projects, tasks, tickets, chat, payments, proposals) | live on Render |
| Forgie, answers from the bylaws | live, **old library**: 380 papers, 93,455 pieces, Qdrant on t3 |
| Forgie, answers from office files | live, old index on t3 |
| Bylaws tab and Files search | live, old library and old index |
| Language models | outside services first, a small own model as reserve |
| WhatsApp bridge, media worker, scheduled jobs | live |

## Being built: the new library

It replaces the old one everywhere. It is **not** used by the live app: the switch `FORGE_DOOR` is off.

| Step | State | Done when |
|---|---|---|
| Collect the papers | done, new ones are still found | the watcher runs by itself |
| Read all papers with one reader version | running; 1,300 of 2,967 papers on version 5 at noon | no paper on an older version |
| Read tables from the picture with two readers | running; 121 of 141 hand-checked tables right (old way: 50) | all pages with a table read, checked against the hand-checked ones |
| Tie each change to the rule it changes | written, load follows the reading | every rule in force says which paper changed it |
| Exam with hidden questions | 139 of 200 right, 18 dangerous | 95 of 100 right, none dangerous |
| Judge and a week of trial | waits | the judge says PASS and the trial has no open fault |
| Switch chat, Bylaws tab and Files search | waits for the owner's yes | the old search is off |

## Waiting for the owner

| What | Why |
|---|---|
| Change the passwords of all staff who had an account before July 2026 | old scripts in this public repository held logins; the files are gone, the history is not |
| Render: build the branch `live` instead of `main` | then only green versions reach people |
| Who gets the alarms, and by which way | alarms are written down now, but reach nobody |
| Own model for office text | outside service `openai` still reads office text for answers; `OFFICE_TEXT_PROVIDERS=local` ends that, with weaker answers until the big own model runs |

## Known dates

- **14 January 2027:** OpenAI switches off gpt-4.1 and gpt-4.1-mini, which the live app uses first. Another model has to be set before (`OPENAI_MODEL`).

## Known faults

- Tables: some rows get lost, tables cut at a page end, numbers split in two. Found on the hand-checked tables.
- The old library mixes old and new rules; it is not mended any more, it is replaced.
- The login of a person stays good for up to seven days after the role is changed, on pages that only read.
