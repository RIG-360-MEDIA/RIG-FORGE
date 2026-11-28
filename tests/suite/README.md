# RIG Forge test suite

Automated API and browser tests for the whole app, organised by area. They run
against a local server that uses a **sandbox database schema** (`dev_perm` by
default), never production data.

```
tests/suite/
  api/                    API tests (no browser)
    auth.spec.ts            login, logout, expiry, tampered tokens, throttling, first-login password change, forgot password
    access-matrix.spec.ts   EVERY route in app/api (found from the file system): no session -> 401,
                            client -> 403 outside the portal, employee -> 403 on admin routes, no 5xx on GET
    tenancy.spec.ts         Trijya vs RIG 360: lists, lookups by id, writes, chat, issues, proposals; rows stamped per company
    people-admin.spec.ts    creating users, custom roles and privilege rules, password resets, onboarding, admin notifications, profile
    projects-tasks.spec.ts  projects, members, leads, tasks, bulk, categories, templates, Excel import, Updates threads
    tickets-logs-reports.spec.ts  tickets lifecycle and races, daily log, weekly note, reports, dashboards, Report-an-Issue
    chat.spec.ts            DMs, groups, messages, edit/delete, reactions, stars, polls, blocking, invites, media keys
    payments.spec.ts        per sq ft and fixed fees, GST, TDS, area revision, duplicates, reversal, races, DB guards
    proposals.spec.ts       drafting with AI fallback, firm name, numbering per financial year, PDF, status flow, accept
    workspace.spec.ts       Files (NAS) gates and path rule, Bylaws search, Google without an account, GitHub, assistant, cron, webhook
    hardening.spec.ts       broken bodies on EVERY write route, bad query values, injection stored as text, error envelope
  ui/                     browser tests (Playwright)
    login.spec.ts           real login page, wrong password, forced password change
    pages.spec.ts           every dashboard page for an admin and an employee; client portal; HTML shown as text
    mobile.spec.ts          phone width (Pixel 7): no sideways scroll on any page or project/workspace tab
  support/                fixtures, HTTP client, DB access, route discovery, browser helpers
  scripts/
    sandbox-server.mjs      starts the app on the sandbox schema with outside writes switched off
    summary.mjs             pass/fail table per area from the last run
```

## What the suite needs

- `pnpm install` done (Playwright and its Chromium come with it; or use Edge with `FORGE_BROWSER_CHANNEL=msedge`).
- The app env file (the one with `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET`). Its database must have a sandbox
  schema with the current Prisma schema applied (manual SQL in `prisma/manual/*.sql`, applied with `public.` removed).

## Run it

1. Start the server on the sandbox (production build; the first start builds into `.next-suite`, about 3 minutes):

   ```
   node tests/suite/scripts/sandbox-server.mjs --env <path to the app .env> --no-ai --port 3010
   ```

   Options: `--schema <name>` (default `dev_perm`; `public` is refused), `--mode dev` (`next dev`, faster to start but
   see "Tenancy" below), `--rebuild` after code changes, `--live-nas` to keep the NAS/Qdrant keys for the read-only
   Files and Bylaws checks, `--env-keys <file>=KEY1,KEY2` to copy chosen keys from another env file.

2. Run the tests (another terminal):

   ```
   FORGE_ENV_FILE=<path to the app .env> pnpm test:suite
   pnpm test:suite:summary
   ```

   One area: `pnpm test:suite -- tests/suite/api/payments.spec.ts`. Only the API: `pnpm test:suite:api`.
   Browser only: `pnpm test:suite:ui`. HTML report: `tests/suite/.results/report/index.html`.

Settings (environment variables):

| Variable | Default | Meaning |
|---|---|---|
| `FORGE_BASE_URL` | `http://localhost:3010` | Server under test. Must be localhost; anything else is refused. |
| `FORGE_ENV_FILE` | none | App env file; its database URL seeds fixtures (schema forced to the sandbox). |
| `FORGE_TEST_SCHEMA` | `dev_perm` | Sandbox schema. `public` is refused. |
| `FORGE_SERVER_MODE` | `start` | Set `dev` when the server runs `next dev`; tenancy tests are then skipped. |
| `FORGE_LIVE_NAS` | unset | `1` when the server was started with `--live-nas`. |
| `FORGE_WORKERS` | `2` | Parallel test files. Keep it at 2-3: the pooled DB connection limit is small. |
| `FORGE_BROWSER_CHANNEL` | Playwright Chromium | e.g. `msedge`. |

## Fixtures

`support/global-setup.ts` seeds, in the sandbox only, two companies, `rig360` and `trijya`, each with the same cast:
`super`, `admin`, `lead` (leads the fixture project), `emp` (member), `outsider` (no projects), `client` (external
custom role, member of the fixture project), `inactive`, `newbie` (must change password), `pending` (onboarding),
`locked` (used by the login throttle test) and `spare`. Emails are `<who>@<company>.suite.test`; the password is the
test-only value in `support/fixtures.ts`. Each company gets a fixture project (lead + emp + client), a private project
(admin only), a task and a ticket. Re-running resets the users and reuses the projects. Everything the tests create is
named `ZT ...` so it can be found and removed from the sandbox later.

## What the sandbox server switches off

`sandbox-server.mjs` removes, whatever the env file says: R2 uploads (screenshots, chat media), phone pushes, the
WhatsApp bridge, GitHub, and the office GPU (`LOCAL_LLM_*`). The cron and WhatsApp secrets are replaced by random
values nobody knows, so no test can start a cron job. Issue emails go nowhere (no Google account is connected in the
sandbox). With `--no-ai` the AI provider keys are removed too, so proposals use the standard-text fallback. NAS and
Qdrant keys are removed unless `--live-nas` is given, and even then the suite only reads (no upload, no reindex).

## Tenancy: what local runs can and cannot prove

Under `next dev` the per-request company context does not reach the route handlers, so every request runs as rig360
and tenancy checks would pass while proving nothing. They are skipped in that mode. A production build (`next start`,
the default here) scopes correctly, so the tenancy spec runs against two real companies in the sandbox.

What still needs production to confirm: the real Trijya and RIG 360 data (counts per company, old rows stamped with
the wrong company before the fixes of August and October 2026), the custom domains that pick a company's branding
before login, Render's environment (secrets, DB pool size), real Google, Gmail and WhatsApp flows, and the office NAS.
Check those read-only, with the QA logins, never by running this suite against production.
