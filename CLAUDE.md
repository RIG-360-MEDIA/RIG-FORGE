# RIG Forge: guide for every Claude session

Read this, then [docs/STATUS.md](docs/STATUS.md). They are the only places that say what is true now.
If a note, an old plan or your memory disagrees with them, they win. If the code disagrees with them, the
code wins, and you mend the page in the same pull request.

## Where things stand

| Question | The one place |
|---|---|
| What is live, what is being built, what waits for the owner? | [docs/STATUS.md](docs/STATUS.md) |
| Which parts are there and how do they connect? | [docs/SYSTEM.md](docs/SYSTEM.md) |
| What did the owner decide? | [docs/DECISIONS.md](docs/DECISIONS.md) |
| How do I release, go back, restore, answer an alarm? | [docs/runbooks/README.md](docs/runbooks/README.md) |
| Which jobs run on which machine? | [infra/jobs.yaml](infra/jobs.yaml) |
| Which settings change how the app behaves? | [config/flags.json](config/flags.json) |
| How does a feature work? | [docs/features/](docs/features/) |
| What was planned or written earlier? | [docs/archive/](docs/archive/): history, never a source |

Machine addresses, folders and access are private and stand in `rig-engineering/products/forge/`.
This repository is public.

## Rules that are never bent

1. Nobody pushes to `main` or `live`. Work goes branch, pull request, green checks, `main`. `live` is moved by the workflow Release.
2. No client name, office file, staff login, key or machine address goes into this repository, a pull request or a test.
3. Text of office files goes only to the services in `OFFICE_TEXT_PROVIDERS`.
4. Never write to the live database from a session. New tables come as SQL in `prisma/manual/`, and the owner says yes first.
5. Every table belongs to a company. Read and write through `prisma` in `lib/db.ts`; it adds the company.
6. The assistant proposes, a person confirms. No tool writes by itself.
7. Never delete data, a database or a backup without the owner's yes to that very thing.
8. Never lower a finish line or skip a test to get to green.
9. No AGPL or GPL code in this repository.

## How to work here

- One task, one branch, one working copy, one pull request. Fewer than five pull requests are open at any time: finish or close one before you open the next.
- Commit and push at the end of each piece of work. Nothing stays only on one machine.
- When the work is merged, remove its branch and its working copy.
- Do not write a new plan, hand-off or status file. Change STATUS.md. A plan for one piece of work belongs in its pull request.
- Search before you build. If something does nearly the same, change that; when the new one is in use, delete the old one in the same or the next pull request.
- There is one library of bylaws at the end of the present work. Do not start another copy; test copies are named `*_try*` and are dropped when the test is done.
- Settle how a thing is read before you read everything with it. Reading and changing the reader at the same time is how a library gets mixed.

## Commands

```
pnpm install                    once
pnpm dev                        the app on your machine (needs .env, never print it)
npx tsc --noEmit -p .           types
pnpm run test:unit              unit tests
pnpm run build                  the build that goes live
pnpm run test:suite             the whole app with made-up companies (tests/suite/README.md)
cd services/forge-memory && python -m pytest -q      the new library
```

Commits: `<type>: <description>` with feat, fix, refactor, docs, test, chore, perf or ci.

## Words to the owner

He is not a programmer. Answer first, in plain words, with a small table when things are compared. Say what is
not done and not checked. Disagree openly when there is a reason, then let him decide.
