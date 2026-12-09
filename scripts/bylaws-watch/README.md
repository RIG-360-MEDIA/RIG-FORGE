# Bylaws source watcher

The watcher keeps the bylaws library current. Governments issue new bye-laws, G.O.s and amendments often. Until now, the library changed only when someone put a PDF on the NAS. Now a daily job checks the official sources itself, and a person still approves every change.

```
 t3 daily 07:00 IST           Forge (Render)                         admin                 t3 every 2 h        t8 hourly
 ───────────────────          ──────────────────────────             ──────────            ────────────        ─────────
 check sources.json  ──POST──▶ /api/cron/bylaws-watch                 Registry review       promote             monitor
  robots, delay, caps           records each source check            screen: proposed ──▶   approved file ──▶   overdue state,
  new / changed PDF             queues each file as a "proposed"     row with source,      quarantine →        broken source,
  → quarantine (never NAS)      RagDocument (server "watch"):        link and first        NAS (connector      watcher not
  → forge_ingest extract        state, date, type, and the           lines. Accept →       /upload) → normal   running →
    (OCR, Kruti) first pages    amends / supersedes link with        older version         indexing; row       Telegram
                                the words that suggested it          superseded/amended    re-keyed to NAS
```

## Steps and where each lives

| Step | Code |
|---|---|
| 1. Source watcher: robots, rate limits, a baseline then a diff, quarantine | `watcher.py check`, `sources.json` |
| 2. Auto-proposal: state, date, type, amends / supersedes | `services/ingest/forge_ingest/extract.py` (text), `lib/registry/watch.ts` (proposal), `lib/registry/watch-store.ts` `queueItems` |
| 3. Review queue: the existing registry review screen; on accept the older version changes | `components/knowledge/RegistryEditor.tsx` (WatchPanel), `lib/registry/admin-store.ts` → `applyApprovedWatchLink`; then `watcher.py promote` and `scripts/registry-sync-payload.ts` |
| 4. Freshness: the answer line, the monitor | `lib/registry/freshness.ts`, `app/api/nas/bylaws/answer/route.ts`, `watcher.py monitor` (t8), table `BylawsSourceCheck` |
| 5. Gold items for each approved new version | `lib/registry/watch-gold.ts`, `scripts/registry-watch-gold.ts` |

## Design decisions and their evidence

- **robots.txt is obeyed for every URL.** This follows RFC 9309, the Robots Exclusion Protocol. If robots.txt answers with a 4xx status, it counts as unavailable, and every path may be fetched (§2.3.1.3). If it cannot be reached at all (a 5xx status or a network error), every path counts as disallowed (§2.3.1.4). DDA and delhi.gov.in answer 403, so they may be polled.
- **Polite fetching.** The watcher sends one request per host at a time, at least 5 s apart (10 s for the slow UP gazette). It sends an identifying User-Agent, and it caps sizes and timeouts. This is standard crawler politeness, the same idea as Scrapy's `DOWNLOAD_DELAY` and per-domain concurrency of 1, or Heritrix's politeness delay. The watcher never uses HEAD, because tcpharyana answers HEAD with 401.
- **The first check is a baseline.** It records every link and queues nothing. Later checks queue only links they have not seen before. Website change detectors such as urlwatch and changedetection.io work the same way: the first fetch is the reference. A document published before the baseline is queued by hand with `watcher.py queue --source ID --url URL`.
- **Changed files at the same URL.** Each run re-checks the 15 known files per source that were checked longest ago. It uses a conditional GET (`If-None-Match` / `If-Modified-Since`, RFC 9110 §13.1). A 304 reply costs nothing. A 200 reply is hashed with sha256 and compared with the stored hash.
- **Quarantine, and a person approves every change.** A new file is never put on the NAS or into search until a person accepts it. This is registry invariant I-5 (a proposal is never used for answers until approved). The older version changes only inside the same accept transaction.
- **Page text is data.** Only the `<a href>` targets and the words of each link (or of its table row, when the link says only "View") are read. They are matched against fixed patterns and quoted as evidence, never followed as instructions. Links are followed only to the source's own hosts. Private and loopback addresses are refused, as the OWASP SSRF Prevention Cheat Sheet advises. RSS is parsed with the standard library's expat, which resists entity-expansion attacks since expat 2.4.1 (Python `xml` docs, "XML vulnerabilities").
- **Link proposal.** The rules run in this order, and every link carries the words that suggested it:
  1. **A cited notification or G.O. number** on the title page is matched with an approved row's own number. "In supersession of" or "अधिक्रमण" next to it means supersedes; "amend" or "संशोधन" means amends. When both words appear, the one nearer the number wins.
  2. **The instrument it names as amended.** For example, "मध्यप्रदेश भूमि विकास नियम, 2012 में संशोधन" or "Amendment to the … Bye-laws, 2011" is matched on the same state, the same year, and all name words. A small fixed list maps Hindi instrument words to their English forms in registry titles (भूमि→bhumi, नियम→rules, उपविधि→bylaws …). Registry copies of one instrument (same notification number) count once; different instruments mean ambiguous, so no link.
  3. **The registry's own family rules** (`lib/registry/families.ts`): same state, authority and name, later date. A compiled edition ("with amendments upto 13.08.2026") counts as an edition, not an amendment. When the source names its authority differently from the registry, the registry's name is used only if it is the only authority in that state with a document of that name and kind.
  4. **Nothing to choose.** When there are two candidates and nothing to choose between them, no link is proposed and a person picks.
- **TLS on government servers.** Certificate checks stay on; the watcher never switches them off.
  - **Missing intermediate:** for a server that does not send its intermediate certificate, the watcher fetches it from the URL in the server's own certificate (AIA "CA Issuers", RFC 5280 §4.2.2.1), as browsers do. It follows up to three levels, because some chains go through a cross-signed root (Let's Encrypt YR1 → ISRG Root YR → ISRG Root X1). It never keeps a self-signed certificate, since anything in the verify store is trusted. Learned intermediates are cached in `~/forge-watch/ca-learned.pem` and logged, and some intermediates are also pinned in `ca-extra.pem`. An extra intermediate can only complete a chain to a root the system already trusts, because partial-chain trust is switched off explicitly (Python 3.13 turns it on by default). No root is ever added: UPAVP needs one, so it stays off.
  - **No secure renegotiation:** a server without RFC 5746 secure renegotiation gets `tls_legacy` for that one source.
- **Search forms (`kind: "form"`).** Some lists only appear after a form POST, such as the MP gazette's AJAX list. The watcher then GETs the page (for session cookies and any hidden fields to copy) and POSTs fixed fields. `{year}` is filled from the IST date, and in January last year is posted too. robots.txt applies to both URLs. **A form behind a CAPTCHA is never automated.** As of 9 Dec that rules out the Haryana e-gazette search and the Maharashtra GR search.
- **Documents from before the baseline.** `run.sh backlog --since YYYY-MM-DD` lists baseline links whose words or URL carry a date on or after that day. It only lists, unless you add `--queue N`. On 9 Dec, 12 documents were queued by hand: the HBC compiled edition, 4 MP gazette rule amendments, 6 Haryana (3 HBC amendments, the HBC clarification, 2 Controlled Areas law amendments) and 1 UP (LDA). Two UHUDA G.O.s were refused, because the NIC CDN's robots.txt answers 504 (see robots.txt above).
- **An off-box monitor (dead man's switch).** Alerts come from t8, not from the box that does the work. If t3 dies, the watcher stops reporting, and every state's check goes overdue. This is the same reasoning as Healthchecks.io or Prometheus `absent()` alerts. The thresholds are my own inference, not a cited standard: a daily job plus 12 h of slack gives "overdue" after 36 h, and a source counts as broken after 2 failed checks in a row, or when its links drop to 0 after links were seen before.

## Operations

- **Deploy:** run `scripts/bylaws-watch/deploy.sh [ref]` from the repo root. It updates t3 and t8, runs the tests on each box before switching, and adds the cron lines once. Set `ONLY=t3` or `ONLY=t8` to deploy one box.
- **t3 state:** everything is in `~/forge-watch/`.
  - `watch.db`: links seen, source health, the outbox, the alert state.
  - `quarantine/<sha[:2]>/<sha>.pdf`: downloaded files.
  - `status.json`: shipped to t8 after each check.
  - `watch.env`: settings, no secrets.
  - `app.env`: `APP_URL` and `CRON_SECRET`, mode 600.
- **Forge down:** check reports and files wait in the outbox and are sent on the next run.
- **Manual commands:**
  - `run.sh check --source ID [--dry]`
  - `run.sh queue --source ID --url URL`
  - `run.sh promote --dry`
  - `run.sh monitor --dry` (on t8: `--test-alert`)
- **After approvals:** run `npx tsx scripts/registry-sync-payload.ts` (`--owner-approved-live` for the live collection) once the promoted files are indexed. Then run `npx tsx scripts/registry-watch-gold.ts --env .env --out <testset>/accepted/watch-versions.jsonl`.
- **Adding a source:** add it to `sources.json` with its `verified` notes. Fetch the URL first and check its robots.txt. Run `run.sh check --source ID --dry` on t3 before enabling it.
