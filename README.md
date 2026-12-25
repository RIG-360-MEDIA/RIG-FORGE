# RIG Forge

The internal app of RIG 360 Media and Trijya Design Studio: projects, tasks, tickets, team chat, payments and
proposals, and Forgie, an assistant that answers from building bylaws and office files.

## Where to look

| Question | Page |
|---|---|
| What is live, what is being built, what waits for the owner? | [docs/STATUS.md](docs/STATUS.md) |
| Which parts are there and how do they connect? | [docs/SYSTEM.md](docs/SYSTEM.md) |
| How do I work in this code? | [CLAUDE.md](CLAUDE.md) |
| Which jobs run where? | [infra/jobs.yaml](infra/jobs.yaml) |
| Release, way back, backup, alarms | [docs/runbooks/](docs/runbooks/README.md) |

## Start it on your computer

Node.js 20 and pnpm. Use your own empty Postgres, never the live one.

```bash
pnpm install
cp .env.example .env.local     # then fill in your own values
pnpm db:push                   # makes the tables in YOUR database
SEED_ADMIN_EMAIL=you@example.com SEED_ADMIN_PASSWORD='<at least 12 characters>' pnpm tsx prisma/seed.ts
pnpm dev
```

The same practice run that GitHub does for every change: `pnpm test:sandbox-server`, then `pnpm test:suite`.

## How a change goes live

Branch, pull request, green checks and a practice run of the whole app, `main`, the same checks again, then the
branch `live`, which the web host builds. Nothing red goes live, and one button goes back:
[docs/runbooks/deploy-and-rollback.md](docs/runbooks/deploy-and-rollback.md).

## License

Internal use only. Copyright RIG 360 Media. Unauthorized access is prohibited.
