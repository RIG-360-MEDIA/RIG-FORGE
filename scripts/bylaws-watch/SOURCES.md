# Official sources the watcher checks

Every URL below was fetched live: first from the laptop (research, 9 Dec 2026), then by the watcher on TRIJYA-3. **t3 result** is the watcher's last check before 2026-12-09: document links on the listing (before the word filters) and whether the check passed. Page text is data. To add a source, see README.md. This file is written by `sources_md.py`.

Library size by state (registry, 9 Dec): Uttarakhand 89, Uttar Pradesh 50, Haryana 23, Madhya Pradesh 13, Maharashtra 13, Gujarat 11, Andhra Pradesh 9, Punjab 8, Jharkhand 8, Rajasthan 7, Delhi 4.

## Uttarakhand

| id | kind | authority | listing URL | on | t3 result | notes |
|---|---|---|---|---|---|---|
| `uk-uhuda-documents` | html | UHUDA | https://uhuda.uk.gov.in/documents/ | yes | ok, 26 document links | Housing dept G.O.s and bye-law amendments are published here (no own Awas Vibhag site). Static WP (S3WaaS), direct PDFs, dated rows. Verified 2026-12-09. TLS handshake slow from t3 (timed out at 45 s once; robots.txt took 13 s): 90 s timeout. |
| `uk-tcp-documents` | html | TCP Uttarakhand | https://tcp.uk.gov.in/documents/ | yes | ok, 12 document links | Town & Country Planning Dept. Static WP (S3WaaS). Verified 2026-12-09. |
| `uk-mdda-bylaws` | html | MDDA | https://mddaonline.in/index.php/bye-laws/ | yes | ok, 73 document links | MDDA bye-laws page, 74 PDFs. Verified 2026-12-09. |
| `uk-hrda-home` | html | HRDA | https://onlinehrda.com/ | yes | ok, 26 document links | HRDA home with By Laws / Government Orders PDFs (/download/*.pdf). robots.txt timed out on 2026-12-09: if unreachable the check fails (RFC 9309). |

## Uttar Pradesh

| id | kind | authority | listing URL | on | t3 result | notes |
|---|---|---|---|---|---|---|
| `up-dpsup-extraordinary` | html | Govt Press UP | https://dpsup.up.gov.in/en/gazette?Gazettelistslug=en-extra-ordinary-gazette | yes | ok, 10 document links | UP extraordinary gazette, first page = latest. Slow (~30 s). Not building-specific: filtered by words. Only the first page (10 latest items) is visible without a postback: a busy day can push an item off it before the daily check. General-purpose listing: only building / planning words match (not "rules" or "notification" alone). |
| `up-lda-home` | html | LDA | https://ldalucknow.in/ | yes | ok, 32 document links | LDA Lucknow home, WP uploads. Verified 2026-12-09. |
| `up-gda-home` | html | GDA | https://gdaghaziabad.in/ | yes | ok, 13 document links | GDA Ghaziabad home, WP uploads. Verified 2026-12-09. |
| `up-invest-home` | html | Govt of UP (Invest UP) | https://invest.up.gov.in/ | yes | ok, 30 document links | New UP model building bye-laws (2025/2026) were posted here; no housing-dept site exists (housing.up.nic.in etc. do not resolve). robots disallows only /feed/, /?p=, /?s=. |
| `up-upavp-home` | html | UPAVP | https://www.upavp.in/ | no | disabled | UP Awas Vikas Parishad home news. Verified 2026-12-09. Disabled: its root (emSign Root CA - G1) is not in t3's trust store; adding a root was not done. UP has 3 other working sources. |
| `up-gnida` | html | GNIDA | https://greaternoidaauthority.in/ | no | disabled | TLS/connection failure from the laptop on 2026-12-09; enable once it answers from t3. |

## Haryana

| id | kind | authority | listing URL | on | t3 result | notes |
|---|---|---|---|---|---|---|
| `hr-tcp-home` | html | DTCP Haryana | https://tcpharyana.gov.in/ | yes | ok, 106 document links | Home lists the Haryana Building Code amendments (/Haryana Building Code/*.pdf). HEAD answers 401: GET only (the watcher never uses HEAD). |
| `hr-tcp-whatsnew` | html | DTCP Haryana | https://tcpharyana.gov.in/WhatsNews.htm | yes | ok, 129 document links | Catch-all What's New (about 1,000 PDFs, 1 MB): diffed by link set; licence/CLU notices excluded. |
| `hr-hsvp-home` | html | HSVP | https://hsvphry.org.in/ | yes | ok, 17 document links | HSVP notices/policies; timestamped file names. robots allows all but /Admin/. |

## Delhi

| id | kind | authority | listing URL | on | t3 result | notes |
|---|---|---|---|---|---|---|
| `dl-dda-gazette` | html | DDA | https://dda.gov.in/gazette-notifications | yes | ok, 21 document links | DDA gazette notifications (MPD / building regulations changes). robots.txt answers 403 = unavailable (4xx) = allowed (RFC 9309 2.3.1.3). Rows not date-sorted: the link-set diff does not care. Use dda.gov.in: the certificate does not cover www.dda.gov.in (hostname mismatch from t3); the server omits its intermediate (in ca-extra.pem). |
| `dl-gnctd-notifications` | html | GNCTD | https://delhi.gov.in/notice-board/archive-notifications | yes | ok, 62 document links | All Delhi govt notifications: filtered by words. General-purpose listing: only building / planning words match (not "rules" or "notification" alone). |
| `dl-udd-home` | html | UD Dept GNCTD | https://udd.delhi.gov.in/ | yes | ok, 3 document links | UD dept home (UBBL files). Few PDFs. |

## Madhya Pradesh

| id | kind | authority | listing URL | on | t3 result | notes |
|---|---|---|---|---|---|---|
| `mp-tcp-home` | html | T&CP MP | https://mptownplan.gov.in/Default.aspx | yes | ok, 123 document links | T&CP news block, 123 PDFs (NewsPDF/*.pdf), Hindi link words. Verified 2026-12-09. Server lacks RFC 5746 secure renegotiation (OpenSSL 3 refuses): tls_legacy; intermediate GlobalSign GCC R46 DV in ca-extra.pem. |
| `mp-uadd-home` | html | UADD MP | https://mpurban.gov.in/ | yes | ok, 40 document links | Urban Admin & Development Dept: News & Events / What's New (Bhumi Vikas Rules amendments, policies). Hrefs have spaces and &amp; (handled). |
| `mp-gazette-udh` | form | Govt Press MP (Urban Development & Housing dept) | https://govtpress.mp.gov.in/gazette | yes | ok, 14 document links | MP gazette, every category, department 35 = नगरीय विकास एवं आवास विभाग (Bhumi Vikas Rules amendments, township rules), this year (and last year in January). The page loads its list by an AJAX POST (CodeIgniter, no CAPTCHA, empty CSRF token as the page itself sends). One reply holds the whole year for one department (14 rows in 2026, no pager seen): if a year ever passes about 15 rows, check for pagination. Verified from t3 2026-12-09. |

## Maharashtra

| id | kind | authority | listing URL | on | t3 result | notes |
|---|---|---|---|---|---|---|
| `mh-ud-acts-rules` | html | UDD Maharashtra | https://urban.maharashtra.gov.in/document-category/%e0%a4%95%e0%a4%be%e0%a4%af%e0%a4%a6%e0%a5%87-%e0%a4%b5-%e0%a4%85%e0%a4%a7%e0%a4%bf%e0%a4%a8%e0%a4%bf%e0%a4%af%e0%a4%ae/ | yes | ok, 12 document links | UD Dept Acts & Rules (UDCPR). Low volume (newest seen Sep 2025). Its RSS feed answers 500. |
| `mh-gr-portal` | html | Govt of Maharashtra (GR portal) | https://gr.maharashtra.gov.in/1145/Government-Resolutions | yes | ok, 10 document links | Landing page lists the latest GRs of all departments (12 PDFs on 2026-12-09); filtered to urban-development / planning words (not "बांधकाम" alone: that is the PWD) (UD dept GRs on UDCPR appear here). The search form has a CAPTCHA and is never used. |

## Gujarat

| id | kind | authority | listing URL | on | t3 result | notes |
|---|---|---|---|---|---|---|
| `gj-udd-notifications` | html | UDD Gujarat | https://udd.gujarat.gov.in/notification_branch.php | yes | ok, 9 document links | 12 PDFs; robots allows all. |

## Rajasthan

| id | kind | authority | listing URL | on | t3 result | notes |
|---|---|---|---|---|---|---|
| `rj-udh-notifications` | html | UDH Rajasthan | https://udh.rajasthan.gov.in/content/raj/udh/udh-department/en/notification.html | yes | ok, 533 document links | 534 PDFs; robots disallows only /bin/ /system/ /libs/ /apps/. |

## Jharkhand

| id | kind | authority | listing URL | on | t3 result | notes |
|---|---|---|---|---|---|---|
| `jh-udhd-bylaws` | html | UDHD Jharkhand | https://udhd.jharkhand.gov.in/Other/byLaws.aspx | yes | ok, 7 document links | Bye-laws page (Handlers/Acts.ashx?id=*.pdf). |

## Andhra Pradesh

| id | kind | authority | listing URL | on | t3 result | notes |
|---|---|---|---|---|---|---|
| `ap-dtcp-latest` | html | DTCP AP | https://dtcp.ap.gov.in/ | yes | ok, 31 document links | Latest updates, e.g. G.O.Ms.No.273 Building Rules Amendments. |

## Punjab

| id | kind | authority | listing URL | on | t3 result | notes |
|---|---|---|---|---|---|---|
| `pb-housing-rules` | html | PHUDD Punjab | https://pbhousing.gov.in/en/information/act-rules/rules | yes | ok, 6 document links | Act & rules PDFs; robots allows all. Server lacks RFC 5746 secure renegotiation: tls_legacy; intermediate Sectigo DV R36 in ca-extra.pem. |

## National

| id | kind | authority | listing URL | on | t3 result | notes |
|---|---|---|---|---|---|---|
| `in-egazette` | html | Govt of India | https://egazette.gov.in/ | no | disabled | ASP.NET search with session and viewstate; its certificate chain is incomplete (learned by AIA). Not automated: a follow-up needs its search flow checked for a CAPTCHA first. |
| `in-bis-home` | html | BIS | https://www.bis.gov.in/ | no | disabled | NBC pages answer 403 to scripts; home robots not obtained. Follow-up. |
| `in-indiacode` | html | India Code | https://www.indiacode.nic.in/ | no | disabled | 'Site Migration' stub on 2026-12-09. |
| `in-mohua` | html | MoHUA | https://www.mohua.gov.in/ | no | disabled | JS-rendered; needs a headless browser. |

## Checked and not usable on 9 Dec 2026

- **No DNS or a timeout** (laptop): mdda.org.in, hrda.uk.gov.in, awas.uk.gov.in, shasanadesh.uk.gov.in, housing.up.nic.in, niyojan.up.gov.in, upgazette.up.gov.in, egazette.delhi.gov.in, hsvp.gov.in, urban.mp.gov.in, govtpressmp.nic.in. Karnataka, Bihar, Odisha and Assam department hosts were not verified.
- **CAPTCHA, so never automated:** egazetteharyana.gov.in search and gr.maharashtra.gov.in search (its landing page is watched instead).
- **Search works but documents open by postback, not built yet:** egazzete.mahaonline.gov.in. A 30-day search for the central division returned 101 results, but each document is another ASP.NET postback (0 PDF links); this needs a per-document postback download. egazette.gov.in shows its error page even with a session; the follow-up must work out its flow. No CAPTCHA was seen on either.
- **Other failures:** gazettes.uk.gov.in returns HTTP 500. indiacode.nic.in shows a 'Site Migration' stub. mohua.gov.in is rendered by JavaScript. bis.gov.in NBC pages answer 403. Noida and Greater Noida were empty or unreachable.
- **Broken feeds:** the Maharashtra UD RSS feed and the UHUDA category feed return HTTP 500.
- **Weak or no PDF links:** Kerala, Telangana, Himachal (tcp.hp.gov.in returns 403) and Tamil Nadu (CMDA only, mostly recruitment).

