# The coworkers' own browser

A separate program with one Chromium for each job a person started, helpers included. What a site was told there is for that job alone and goes with it. Forge's worker gives it steps, the web app shows its picture and lets the person take over. It has **no database, no model and no secret key**: only the public halves of two keys, to check who is speaking.

    node --import tsx coworkers/browser/main.ts /path/to/settings.json

It uses the Chromium that comes with Playwright (`playwright install --with-deps chromium`, the full one, not only the headless shell).

## The settings file

    {
      "address": "0.0.0.0",
      "port": 7070,
      "certificate": { "cert": "/keys/browser.crt", "key": "/keys/browser.key" },
      "workerKey": "<public half of COWORKERS_COMMAND_PRIVATE_KEY>",
      "webKey": "<public half of COWORKERS_BROWSER_WEB_KEY>",
      "forgeHosts": ["forge.example"],
      "folder": "/browsers"
    }

| Setting | What it is |
|---|---|
| `address`, `port` | Where it listens. Alone on one machine with Forge: leave `127.0.0.1` |
| `certificate` | Needed when other machines connect: kept sign-ins travel over this line. `"onlyOurNetwork": true` instead, if that network holds nothing but Forge and this program |
| `workerKey` | Public half (SPKI, base64) of the worker's command key. It may give steps |
| `webKey` | Public half of the web app's own key. It may only show the picture and take over |
| `forgeHosts` | Forge's own addresses. No page can ever reach them from here |
| `folder` | An empty folder for passing profiles. **Emptied at every start** |
| `sandbox` | Chromium's own walls, on. Only `false` inside a container that has the walls below |
| `ownNetwork` | On under Linux: each Chromium stands in a network of its own, with nothing in it but the way to the filter (`own-net.py`, needs Python 3). Only `false` inside a container that has the walls below |
| `timeZone`, `language` | `Asia/Kolkata`, `en-IN` |
| `limits` | `browsers` 4 at once, `memoryMb` 1200 each, `idleMinutes` 10, `hours` 4, `connections` 150, `dataMb` 1000, `commandSeconds` 80. A page that waits for a yes, or for the person to sign in, may be quiet for 2 hours |

In Forge: the worker needs `COWORKERS_BROWSER_URL`; the web app needs `COWORKERS_BROWSER_URL` and `COWORKERS_BROWSER_WEB_KEY` (a P-256 key of its own, PKCS8, base64). With a certificate of your own, start Forge and the worker with `NODE_EXTRA_CA_CERTS`.

**On a computer that nothing on the internet can reach** no port is opened. This program listens on `127.0.0.1`, the worker beside it gets `COWORKERS_BROWSER_LINE` (Forge's address), and the web app gets `COWORKERS_BROWSER_URL=through-worker`. The worker then waits at Forge for what the page asks and carries it over. The web app's ticket is still checked here, on every request. `service/make-settings.mts` writes its settings file, and `service/coworkers-browser.service` keeps it running.

Kept sign-ins are locked in Forge's database with a key per firm, made from `FIELD_ENCRYPTION_KEY`. The worker and the web app need the same one. Without it no sign-in is ever kept; everything else works.

Playwright is a development package in this repository. The image of this program must hold it, and the Chromium it asks for.

## What it does by itself

- **Filter.** Chromium's only way out. For every connection the name is looked up afresh, each address must be public, and the connection goes to exactly that address. No office network, no own machine, no Forge, no mail ports.
- **A network of its own.** Under Linux the filter is not only what Chromium is told to use, it is all there is. A Chromium that no longer asks the filter finds no other program of this computer, no other machine and no internet.
- **Guard.** The same code as in the add-on for the person's Chrome: a request that changes something is stopped until the person said yes.
- **The end.** Every second the worker asks what is open here, and closes the page of a job that is over, the browser when all of that job is over, and everything of a person who left or is switched off.
- **Places.** One person with many jobs never takes the last place. With many people at once, raise `browsers`.
- **Clean-up.** A browser that nobody used for ten minutes is closed and its profile deleted. So is one that takes too much memory.

## In a container of its own

Give it a container with nothing else in it. Linux with 1.5 GB of memory for each browser at once, and 1 GB of `/dev/shm`.

    docker run --read-only --tmpfs /browsers:size=2g,mode=700 --tmpfs /tmp --shm-size=1g \
      --user 10001 --cap-drop ALL --security-opt no-new-privileges --security-opt seccomp=chromium.json \
      --memory 7g --cpus 4 --pids-limit 2000 --network browser-out ...

- `chromium.json` is the usual list of allowed system calls plus `clone`, `setns` and `unshare`, so that Chromium can build its own walls. Playwright publishes one. If the host cannot allow that, set `"sandbox": false` and use a stronger container (gVisor or a small virtual machine).

## Extra walls the host should give

The filter is one wall. A fault in Chromium could get round it, so the host should have a second one that knows nothing of the first:

1. **Outgoing traffic**: from this container, drop everything to `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `100.64.0.0/10`, `169.254.0.0/16`, `127.0.0.0/8`, `fc00::/7`, `fe80::/10`, and to the host itself. Allow only the name server and ports 80, 443 and 1024 and up. **The cloud's own address `169.254.169.254` must be shut.**
2. **Incoming traffic**: only the worker and the web app may reach the port.
3. No access to the container system's own socket, no shared folders, no Forge settings in its surroundings.
4. A restart when it stops, and a limit on its log.

- **Kept sign-ins.** They come in from Forge for one person's browser, and leave only when that person has just said "keep it". They are never written to disk here, except in the passing profile.
- **Pictures.** Made only while somebody looks. The last one stands in memory and goes 15 seconds after the last look.

## Tests

    tests/unit/coworkers/browser-filter.test.ts, browser-ticket.test.ts
    tests/coworkers-lab/browser-walls.lab.ts     ways to get inside the office, limits, clean-up
    tests/coworkers-lab/browser-site.lab.ts      working through a site
    tests/coworkers-lab/browser-hands.lab.ts     live picture, take over, sign-ins
    tests/coworkers-lab/browser-cookies.lab.ts   cookie boxes
    tests/coworkers-lab/browser-seeds.lab.ts     320 varied runs; COWORKERS_LAB_SEEDS and COWORKERS_LAB_FROM choose others
    tests/integration/coworkers/browser-site-pg.test.ts, browser-person-pg.test.ts   with the gate and the database

## What it cannot do

- It says honestly that it is a machine-driven browser. Some sites turn such browsers away; then the person's own Chrome is the way.
- It never solves robot checks. The person can take over.
