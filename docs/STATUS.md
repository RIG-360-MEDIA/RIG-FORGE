# Status

**Checked: 26 December 2026.** Whoever changes what is true changes this page in the same pull request.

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
| Read all papers with one reader version | nearly done; 2,918 of 2,955 papers on version 5 | no paper on an older version |
| Read tables from the picture with two readers | reader frozen after its exam: of 100 tables it had never seen it called 59 good, none with a wrong figure; the others are marked doubtful or shown as a picture. The pages of today's rules are being read | all pages with a table read |
| Tie each change to the rule it changes | 5,429 of 6,897 change instructions tied; the rest are being asked | every one is tied, shown to be no change, or named as "main rulebook missing", with a warning to the reader |
| Nothing lost from the old library | first look: some of its 380 papers and 10 newer papers are not in the new one; for three of the ten the new library still holds only the older rule | every missing paper is in, or on a list with a reason the owner has seen |
| Exam with hidden questions | 139 of 200 right, 18 dangerous | 95 of 100 right, none dangerous |
| Judge and a week of trial | waits | the judge says PASS and the trial has no open fault |
| Switch chat, Bylaws tab and Files search | waits for the owner's yes | the old search is off |

## Waiting for the owner

| What | Why |
|---|---|
| Change the passwords of all staff who had an account before July 2026 | old scripts in this public repository held logins; the files are gone, the history is not |
| Render: build the branch `live` instead of `main` | then only green versions reach people |
| `CRON_SECRET` on the alarm machine (`~/forge-ops/monitor.env`) | without it the alarms cannot look inside the live app |
| `MEDIA_BACKUP_SECRET`, a new random value of its own, in Render and on the alarm machine | without it the chat pictures and files have no second copy |
| Which of the five waiting features he wants (pull request 109) | each adds tables to the live database |
| Space on the laptop and on drive C of t8 | both nearly full; the alarms say so every day |
| Own model for office text | outside service `openai` still reads office text for answers; `OFFICE_TEXT_PROVIDERS=local` ends that, with weaker answers until the big own model runs |

## Work in the open

Fewer than five pull requests stay open. A replaced one is closed with a word where its content went.

| Pull request | What | Waits for |
|---|---|---|
| 109 | five finished features on one branch | the owner's choice |
| 110 | the new library, connected behind the switch that is off | the exam |

Kept for later, from closed pull requests: staff pick a reason when an answer is wrong (44).

## Backups and alarms

| What | How often | Last proof |
|---|---|---|
| Live database, kept on t8 | nightly | put back every Sunday, 65 tables |
| Old library and office index, kept on t3 and t8 | nightly | monthly test on t8, first run 25 Dec 2026 |
| New library, kept on t7, sealed copy on t8 | nightly, copy weekly | monthly test on t7, first run 25 Dec 2026 |
| Chat pictures and files, sealed copy on t8 | nightly, **starts once `MEDIA_BACKUP_SECRET` is set** in Render and on t8 | none yet |

Alarms look at all machines every 15 minutes and go to Telegram: disks (with a warning days before one is full),
services, backups, restore tests.

## Known dates

- **14 January 2027:** OpenAI switches off gpt-4.1 and gpt-4.1-mini, which the live app uses first. Another model has to be set before (`OPENAI_MODEL`).

## Known faults

- Tables: some rows get lost, tables cut at a page end, numbers split in two. Found on the hand-checked tables.
- The old library mixes old and new rules; it is not mended any more, it is replaced.
- The login of a person stays good for up to seven days after the role is changed, on pages that only read.
