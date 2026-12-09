# Official sources the watcher checks

Every URL below was fetched live on **9 Dec 2026**: first from the laptop (research), then by the watcher on TRIJYA-3. The **t3 result** column is the watcher's own check that day: document links on the listing page and whether the check passed. Page text is data. To add a source, see README.md.

Library size by state (registry, 9 Dec): Uttarakhand 89, Uttar Pradesh 50, Haryana 23, Madhya Pradesh 13, Maharashtra 13, Gujarat 11, Andhra Pradesh 9, Punjab 8, Jharkhand 8, Rajasthan 7, Delhi 4.

## Uttarakhand

| id | authority | listing URL | on | t3 result (9 Dec) | notes |
|---|---|---|---|---|---|
| `uk-uhuda-documents` | UHUDA | https://uhuda.uk.gov.in/documents/ | yes | ok, 26 document links | Housing dept G.O.s and bye-law amendments are published here (no own Awas Vibhag site). Static WP (S3WaaS), direct PDFs, dated rows. Verified 2026-12-09. TLS handshake slow from t3 (timed out at 45 s once; robots.txt took 13 s): 90 s timeout. |
| `uk-tcp-documents` | TCP Uttarakhand | https://tcp.uk.gov.in/documents/ | yes | ok, 12 document links | Town & Country Planning Dept. Static WP (S3WaaS). Verified 2026-12-09. |
| `uk-mdda-bylaws` | MDDA | https://mddaonline.in/index.php/bye-laws/ | yes | ok, 71 document links | MDDA bye-laws page, 74 PDFs. Verified 2026-12-09. |
| `uk-hrda-home` | HRDA | https://onlinehrda.com/ | yes | ok, 9 document links | HRDA home with By Laws / Government Orders PDFs (/download/*.pdf). robots.txt timed out on 2026-12-09: if unreachable the check fails (RFC 9309). |

## Uttar Pradesh

| id | authority | listing URL | on | t3 result (9 Dec) | notes |
|---|---|---|---|---|---|
| `up-dpsup-extraordinary` | Govt Press UP | https://dpsup.up.gov.in/en/gazette?Gazettelistslug=en-extra-ordinary-gazette | yes | ok, 0 document links | UP extraordinary gazette, first page = latest. Slow (~30 s). Not building-specific: filtered by words. Only the first page (10 latest items) is visible without a postback: a busy day can push an item off it before the daily check. General-purpose listing: only building / planning words match (not "rules" or "notification" alone). |
| `up-lda-home` | LDA | https://ldalucknow.in/ | yes | ok, 3 document links | LDA Lucknow home, WP uploads. Verified 2026-12-09. |
| `up-gda-home` | GDA | https://gdaghaziabad.in/ | yes | ok, 3 document links | GDA Ghaziabad home, WP uploads. Verified 2026-12-09. |
| `up-invest-home` | Govt of UP (Invest UP) | https://invest.up.gov.in/ | yes | ok, 2 document links | New UP model building bye-laws (2025/2026) were posted here; no housing-dept site exists (housing.up.nic.in etc. do not resolve). robots disallows only /feed/, /?p=, /?s=. |
| `up-upavp-home` | UPAVP | https://www.upavp.in/ | no | disabled | UP Awas Vikas Parishad home news. Verified 2026-12-09. Disabled: its root (emSign Root CA - G1) is not in t3's trust store; adding a root was not done. UP has 3 other working sources. |
| `up-gnida` | GNIDA | https://greaternoidaauthority.in/ | no | disabled | TLS/connection failure from the laptop on 2026-12-09; enable once it answers from t3. |

## Haryana

| id | authority | listing URL | on | t3 result (9 Dec) | notes |
|---|---|---|---|---|---|
| `hr-tcp-home` | DTCP Haryana | https://tcpharyana.gov.in/ | yes | ok, 82 document links | Home lists the Haryana Building Code amendments (/Haryana Building Code/*.pdf). HEAD answers 401: GET only (the watcher never uses HEAD). |
| `hr-tcp-whatsnew` | DTCP Haryana | https://tcpharyana.gov.in/WhatsNews.htm | yes | ok, 72 document links | Catch-all What's New (about 1,000 PDFs, 1 MB): diffed by link set; licence/CLU notices excluded. |
| `hr-hsvp-home` | HSVP | https://hsvphry.org.in/ | yes | ok, 2 document links | HSVP notices/policies; timestamped file names. robots allows all but /Admin/. |

## Delhi

| id | authority | listing URL | on | t3 result (9 Dec) | notes |
|---|---|---|---|---|---|
| `dl-dda-gazette` | DDA | https://dda.gov.in/gazette-notifications | yes | ok, 21 document links | DDA gazette notifications (MPD / building regulations changes). robots.txt answers 403 = unavailable (4xx) = allowed (RFC 9309 2.3.1.3). Rows not date-sorted: the link-set diff does not care. Use dda.gov.in: the certificate does not cover www.dda.gov.in (hostname mismatch from t3); the server omits its intermediate (in ca-extra.pem). |
| `dl-gnctd-notifications` | GNCTD | https://delhi.gov.in/notice-board/archive-notifications | yes | ok, 41 document links | All Delhi govt notifications: filtered by words. General-purpose listing: only building / planning words match (not "rules" or "notification" alone). |
| `dl-udd-home` | UD Dept GNCTD | https://udd.delhi.gov.in/ | yes | ok, 2 document links | UD dept home (UBBL files). Few PDFs. |

## Madhya Pradesh

| id | authority | listing URL | on | t3 result (9 Dec) | notes |
|---|---|---|---|---|---|
| `mp-tcp-home` | T&CP MP | https://mptownplan.gov.in/Default.aspx | yes | ok, 123 document links | T&CP news block, 123 PDFs (NewsPDF/*.pdf), Hindi link words. Verified 2026-12-09. Server lacks RFC 5746 secure renegotiation (OpenSSL 3 refuses): tls_legacy; intermediate GlobalSign GCC R46 DV in ca-extra.pem. |
| `mp-uadd-home` | UADD MP | https://mpurban.gov.in/ | yes | ok, 10 document links | Urban Admin & Development Dept: News & Events / What's New (Bhumi Vikas Rules amendments, policies). Hrefs have spaces and &amp; (handled). |

## Maharashtra

| id | authority | listing URL | on | t3 result (9 Dec) | notes |
|---|---|---|---|---|---|
| `mh-ud-acts-rules` | UDD Maharashtra | https://urban.maharashtra.gov.in/document-category/%e0%a4%95%e0%a4%be%e0%a4%af%e0%a4%a6%e0%a5%87-%e0%a4%b5-%e0%a4%85%e0%a4%a7%e0%a4%bf%e0%a4%a8%e0%a4%bf%e0%a4%af%e0%a4%ae/ | yes | ok, 12 document links | UD Dept Acts & Rules (UDCPR). Low volume (newest seen Sep 2025). Its RSS feed answers 500. |

## Gujarat

| id | authority | listing URL | on | t3 result (9 Dec) | notes |
|---|---|---|---|---|---|
| `gj-udd-notifications` | UDD Gujarat | https://udd.gujarat.gov.in/notification_branch.php | yes | ok, 8 document links | 12 PDFs; robots allows all. |

## Rajasthan

| id | authority | listing URL | on | t3 result (9 Dec) | notes |
|---|---|---|---|---|---|
| `rj-udh-notifications` | UDH Rajasthan | https://udh.rajasthan.gov.in/content/raj/udh/udh-department/en/notification.html | yes | ok, 512 document links | 534 PDFs; robots disallows only /bin/ /system/ /libs/ /apps/. |

## Jharkhand

| id | authority | listing URL | on | t3 result (9 Dec) | notes |
|---|---|---|---|---|---|
| `jh-udhd-bylaws` | UDHD Jharkhand | https://udhd.jharkhand.gov.in/Other/byLaws.aspx | yes | ok, 7 document links | Bye-laws page (Handlers/Acts.ashx?id=*.pdf). |

## Andhra Pradesh

| id | authority | listing URL | on | t3 result (9 Dec) | notes |
|---|---|---|---|---|---|
| `ap-dtcp-latest` | DTCP AP | https://dtcp.ap.gov.in/ | yes | ok, 27 document links | Latest updates, e.g. G.O.Ms.No.273 Building Rules Amendments. |

## Punjab

| id | authority | listing URL | on | t3 result (9 Dec) | notes |
|---|---|---|---|---|---|
| `pb-housing-rules` | PHUDD Punjab | https://pbhousing.gov.in/en/information/act-rules/rules | yes | ok, 6 document links | Act & rules PDFs; robots allows all. Server lacks RFC 5746 secure renegotiation: tls_legacy; intermediate Sectigo DV R36 in ca-extra.pem. |

## National

| id | authority | listing URL | on | t3 result (9 Dec) | notes |
|---|---|---|---|---|---|
| `in-egazette` | Govt of India | https://egazette.gov.in/ | no | disabled | ASP.NET search with viewstate/session: needs a POST search (follow-up). |
| `in-bis-home` | BIS | https://www.bis.gov.in/ | no | disabled | NBC pages answer 403 to scripts; home robots not obtained. Follow-up. |
| `in-indiacode` | India Code | https://www.indiacode.nic.in/ | no | disabled | 'Site Migration' stub on 2026-12-09. |
| `in-mohua` | MoHUA | https://www.mohua.gov.in/ | no | disabled | JS-rendered; needs a headless browser. |

## Checked and not usable on 9 Dec 2026

- These hosts gave DNS failures or timeouts (laptop): mdda.org.in, hrda.uk.gov.in, awas.uk.gov.in, shasanadesh.uk.gov.in, housing.up.nic.in, niyojan.up.gov.in, upgazette.up.gov.in, egazette.delhi.gov.in, hsvp.gov.in, urban.mp.gov.in, govtpressmp.nic.in. Also uds.karnataka.gov.in, urban.bihar.gov.in, urbanodisha.gov.in and urban.assam.gov.in, which were not verified (cause unknown).
- These are search forms with postback only, so a plain GET cannot read them: egazette.gov.in, egazetteharyana.gov.in, govtpress.mp.gov.in, egazzete.mahaonline.gov.in and gr.maharashtra.gov.in. Watching them is a follow-up that needs a form-POST client.
- gazettes.uk.gov.in returns HTTP 500. indiacode.nic.in shows a 'Site Migration' stub. mohua.gov.in is rendered by JavaScript. bis.gov.in NBC pages answer 403. Noida and Greater Noida were empty or unreachable.
- The Maharashtra UD RSS feed is advertised but returns HTTP 500. The UHUDA category feed returns 500 'No feed available'.
- Weak or no PDF links: Kerala (lsgkerala.gov.in), Telangana (dtcp.telangana.gov.in), Himachal (tcp.hp.gov.in returns 403) and Tamil Nadu (only CMDA, mostly recruitment).
