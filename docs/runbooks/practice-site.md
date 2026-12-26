# Practice site: try a branch before it is merged

A running copy of the app with made-up data, on t8. No AI, no mail, no outside service, its own
database. A red label "PRACTICE SITE - made-up data" is on every page.

## Use it

Run from any copy of the repo on the laptop:

```
bash scripts/ops/practice-site.sh deploy origin/main        # or a branch, tag or commit
bash scripts/ops/practice-site.sh status                    # what is running, and its address
bash scripts/ops/practice-site.sh stop
```

- `deploy` builds the new release beside the old one and switches only when it answers and a made-up
  user can sign in. If anything fails, the old one stays and the last lines of the log are shown.
- A commit that is not on GitHub yet is sent from the laptop (up to 5 MB).
- The address is printed at the end (`LIVE: http://...`). It opens only from a machine on the private network (Tailscale).
- Only deploy branches you trust: their code runs on t8.

## Sign in

Users (two made-up companies, the same cast in each; the list is in `tests/suite/support/fixtures.ts`):

| Who | Sign in as |
|---|---|
| Super admin | `super@rig360.suite.test` |
| Admin | `admin@rig360.suite.test` |
| Project lead | `lead@rig360.suite.test` |
| Employee | `emp@rig360.suite.test` |
| Client (outside person) | `client@rig360.suite.test` |

For the second company, swap `rig360` for the other company's short name in that file.

All of them share one password, made on t8 and kept only there. To read it, on your own screen:

```
ssh trijya-8 cat forge-practice/password
```

## Good to know

- Every deploy starts with fresh data: what you typed into the last release is gone.
- To go back, deploy the older branch or commit again.
- Features that need AI, files storage, the office drive, chat live updates or WhatsApp do not work here.
- The site is plain HTTP inside the private network. Things a browser allows only on HTTPS
  (notifications, install as an app, offline page, and some copy buttons) do not work.
- A passing practice site does not replace the pull request checks.

## What is on t8

- `~/forge-practice`: code per release (the newest 2 are kept), database, env files, password, logs (`logs/`).
- User units `forge-practice.service` (front door and database) and `forge-practice-app@<release>.service`,
  each with a memory limit and a low CPU share. A build runs under its own limit of 2 GB.
- To remove it all: `stop`, delete the two `forge-practice*` unit files in `~/.config/systemd/user`,
  run `systemctl --user daemon-reload`, then delete `~/forge-practice`.

## If a deploy fails

1. Read the lines it printed; the whole log is `~/forge-practice/logs/<release>.log`.
2. The front door and database: `ssh trijya-8 journalctl --user -u forge-practice -n 50`.
