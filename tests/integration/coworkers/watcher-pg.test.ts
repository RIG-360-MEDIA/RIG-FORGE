// "Tell me when this page changes" (T05), against a small website on this computer. One message for a real change, none for
// a clock or an advert, and never "nothing new" when the page could not be read.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import type { CoworkerDb } from '../../../lib/coworkers/db'
import type { Eyes } from '../../../lib/coworkers/look-at'
import { pageOpener } from '../../../lib/coworkers/open-page'
import { pageRefusal } from '../../../lib/coworkers/refusals'
import { Schedules } from '../../../lib/coworkers/schedules'
import { ComeBack, SiteManners } from '../../../lib/coworkers/site-manners'
import { watchTools } from '../../../lib/coworkers/tools-watch'
import type { ToolContext, ToolOutcome } from '../../../lib/coworkers/tools'
import { Watcher, type WatcherConfig } from '../../../lib/coworkers/watcher'
import { Watches } from '../../../lib/coworkers/watches'
import { freshDatabase, skip, type TestDb } from './harness'
import { html, openSite, type Site } from './site'

let t: TestDb
let site: Site
let now = 0
let waits: number[] = []
let faults: string[] = []
const clock = () => now
const P = (orgId: string, userId: string) => ({ orgId, userId })
const [asha, ravi, zoya] = [P('firm-a', 'asha'), P('firm-a', 'ravi'), P('firm-b', 'zoya')]
const [MINUTE, HOUR, DAY] = [60_000, 3_600_000, 86_400_000]
const NINE = Date.parse('2026-12-21T03:30:00Z') // Monday, 9:00 in India
const daily = { every: 'day', time: '10:00' } as const

before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  site = await openSite()
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org] of [['asha', 'firm-a'], ['ravi', 'firm-a'], ['zoya', 'firm-b']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x','EMPLOYEE',false,now())`, id, org, `${id}@example.com`)
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','Qwen','q','http://x',true,60000,4000,0,0,'{chat,tools}',true)`)
})
after(async () => { if (!skip) { await site.close(); await t.close() } })
beforeEach(async () => {
  if (skip) return
  now = NINE
  waits = []
  faults = []
  site.pages.clear()
  site.hits.length = 0
  for (const table of ['Notification', 'CoworkerSchedule', 'CoworkerSite', 'CoworkerSwitch']) await t.q(`DELETE FROM "${table}"`)
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'done'`)
})

/** Waiting costs no time here: the clock is moved on instead. */
const manners = (more: Partial<ConstructorParameters<typeof SiteManners>[0]> = {}) => new SiteManners({ db: t.db, fetcher: site.fetcher, now: clock, wait: async (ms) => { waits.push(ms); now += ms }, ...more })
const eyes = (more: Partial<Eyes> = {}): Omit<Eyes, 'now'> => ({ manners: manners(), opener: pageOpener({ fetcher: site.fetcher, calm: true, usable: (a) => pageRefusal(a, ['forge.example']) === null }), ...more })
const watcher = (more: Partial<WatcherConfig> = {}) => new Watcher({ db: t.db, eyes: eyes(), now: clock, onError: (part, e) => faults.push(`${part}: ${String(e)}`), ...more })
const schedules = () => new Schedules({ db: t.db, now: clock })
const tools = (e = eyes()) => watchTools({ watches: new Watches({ db: t.db, now: clock }), schedules: schedules(), eyes: e, db: t.db, forgeHosts: ['forge.example'], now: clock })[0]!.actions
let jobs = 0
async function jobOf(who: typeof asha, goal = 'watch it'): Promise<string> {
  const id = `job-${++jobs}`
  await t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","modelId","createdAt","updatedAt","deadlineAt","label","maxSteps") VALUES ($1,$2,$3,'w03',$4,'done','qwen',$5::timestamptz,$5::timestamptz,$5::timestamptz + interval '7 days',0,200)`, id, who.orgId, who.userId, goal, new Date(now).toISOString())
  return id
}
const ctx = (who: typeof asha, jobId: string): ToolContext => ({ ...who, jobId, projectId: null, coworkerId: 'w03', actionId: `a-${jobs}`, idempotencyKey: 'x', signal: AbortSignal.timeout(60_000) }) as unknown as ToolContext
type Run = (a: unknown, c: ToolContext) => Promise<ToolOutcome>
async function act(who: typeof asha, action: string, args: object, e?: Omit<Eyes, 'now'>): Promise<ToolOutcome['result'] & { id: string }> {
  const def = tools(e)[action] as unknown as { args: { parse: (v: unknown) => unknown }; run: Run }
  const c = ctx(who, await jobOf(who))
  return (await def.run(def.args.parse(args), c)).result as { id: string }
}
const watchPage = (who = asha, more: object = {}, path = '/list') => act(who, 'page', { address: site.at(path), every: daily, ...more })
const row = async (id: string) => (await t.q<{ status: string; statusReason: string | null; nextAt: Date | null; faults: number; brokenSince: Date | null; lastFault: string | null; state: unknown }>(`SELECT * FROM "CoworkerSchedule" WHERE "id" = $1`, id))[0]!
const bells = (who = asha) => t.q<{ title: string; body: string; linkTo: string }>(`SELECT "title","body","linkTo" FROM "Notification" WHERE "organizationId" = $1 AND "userId" = $2 ORDER BY "createdAt","linkTo"`, who.orgId, who.userId)
const news = (id: string) => t.q<{ line: string; body: { added: string[]; gone: string[] }; jobId: string | null; held: string | null }>(`SELECT * FROM "CoworkerNews" WHERE "scheduleId" = $1 ORDER BY "at"`, id)
/** Everything that falls due until this moment, with a sweep every half minute as in the real program (told apart by due times). */
async function until(end: number, w = watcher()): Promise<number> {
  let looks = 0
  for (;;) {
    const [next] = await t.q<{ at: Date | null }>(`SELECT min("nextAt") AS at FROM "CoworkerSchedule" WHERE "status" = 'on'`)
    if (!next?.at || next.at.getTime() > end) break
    now = Math.max(now, next.at.getTime())
    looks += await w.lookDue()
  }
  now = Math.max(now, end)
  return looks
}

let visitors = 45_000
const TENDERS = ['Tender 14: school hall, last date 15.01.2027', 'Tender 15: road repair, last date 20.01.2027', 'Tender 11: water tank, last date 05.01.2027']
const page = (rows: readonly string[], more = '') => (_req: unknown, res: import('node:http').ServerResponse) => {
  visitors += 7
  const t0 = new Date(now)
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html('Open tenders', `<h1>Open tenders</h1><p>Welcome to the tender page of the town office. All open works stand below.</p><table>${rows.map((r, i) => `<tr><td>${r}</td><td><a href="/files/${i}.pdf?PHPSESSID=${visitors}">Notice</a></td></tr>`).join('')}</table>
    <p>You are visitor number ${visitors}</p><p>Last updated: ${t0.toISOString()}</p><p>${t0.toDateString()} 10:${String(visitors % 60).padStart(2, '0')}:11</p><div class="ad-slot">Buy tea at shop ${visitors}</div><p>Today's lucky colour: ${['red', 'blue', 'green'][visitors % 3]} ${visitors}</p>${more}`))
}
const down = { status: 503, body: 'Service unavailable' }

test('a tender page over ten days: exactly two messages, no model call, one notice about the days it could not look', { skip }, async () => {
  site.pages.set('/list', page(TENDERS))
  const w = await watchPage()
  const calls = await t.q(`SELECT 1 AS x FROM "CoworkerModelCall"`)
  const days: Array<() => void> = [
    () => {}, () => {}, () => site.pages.set('/list', down), () => {}, () => site.pages.set('/list', page(TENDERS)),
    () => site.pages.set('/list', page([...TENDERS, 'Tender 16: park wall, last date 25.01.2027'])), () => {},
    () => site.pages.set('/list', page([TENDERS[0]!.replace('15.01.2027', '22.01.2027'), ...TENDERS.slice(1), 'Tender 16: park wall, last date 25.01.2027'])), () => {}, () => {},
  ]
  const told: string[][] = []
  for (const [i, change] of days.entries()) { change(); await until(NINE + i * DAY + 23 * HOUR); told.push((await bells()).map((b) => b.title)); await t.q(`UPDATE "Notification" SET "read" = true`) }
  const found = await news(w.id)
  assert.deepEqual(found.map((n) => n.line), ['New: "Tender 16: park wall, last date 25.01.2027 | Notice".', 'It said "Tender 14: school hall, last date 15.01.2027 | Notice". Now it says "Tender 14: school hall, last date 22.01.2027 | Notice".'])
  const all = await bells()
  assert.equal(all.filter((b) => b.linkTo.includes('news=1')).length, 2, 'two messages')
  const about = all.filter((b) => b.title.includes('could not look'))
  assert.equal(about.length, 1, 'the days it could not look: said once')
  assert.match(about[0]!.body, /could not look since Wednesday, 23 December 2026: the site has a fault\. So it does not know/)
  assert.deepEqual(told.map((x) => x.length > 0 ? 1 : 0).map((_, i) => told[i]!.length - (told[i - 1]?.length ?? 0)), [0, 0, 1, 0, 1, 1, 0, 1, 0, 0], 'down: told on the first of the two days; on the fifth day that it works again')
  assert.ok(!all.some((b) => /nothing new/i.test(b.body)))
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerModelCall"`)).length, calls.length, 'no model was asked')
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "scheduleId" = $1`, w.id)).length, 0)
  assert.deepEqual(faults, [])
})

test('good manners: robots.txt is asked once a day, visits stay apart, and a page that is closed to programs is not watched', { skip }, async () => {
  site.pages.set('/robots.txt', { type: 'text/plain', body: 'User-agent: *\nDisallow: /private\nCrawl-delay: 20' })
  site.pages.set('/list', page(TENDERS))
  site.pages.set('/private/list', page(TENDERS))
  await assert.rejects(watchPage(asha, {}, '/private/list'), /site-does-not-allow-it/)
  assert.ok(!site.hits.some((h) => h.includes('/private')), 'it did not even look')
  const one = await watchPage()
  await watchPage(ravi)
  assert.deepEqual(waits, [20_000], 'the second visit waits as long as the site asks')
  site.hits.length = 0
  await until(NINE + 2 * HOUR)
  assert.equal(site.hits.filter((h) => h.includes('robots')).length, 0, 'kept for a day')
  await until(NINE + DAY + 2 * HOUR)
  assert.equal(site.hits.filter((h) => h.includes('robots')).length, 1)
  // The site changes its mind: the watch stops at once and says so.
  site.pages.set('/robots.txt', { type: 'text/plain', body: 'User-agent: *\nDisallow: /' })
  site.hits.length = 0
  await until(NINE + 2 * DAY + 2 * HOUR)
  assert.deepEqual([(await row(one.id)).status, (await row(one.id)).statusReason], ['paused', 'site-does-not-allow-it'])
  assert.ok(!site.hits.some((h) => h.includes('/list')))
  assert.match((await bells())[0]!.body, /stopped looking at the page "Open tenders": the site does not allow programs to read this page/)
})

test('a site in trouble with its rules: not now, and never taken for a yes', { skip }, async () => {
  site.pages.set('/robots.txt', { status: 500 })
  site.pages.set('/list', page(TENDERS))
  await assert.rejects(watchPage(), /page-not-reached/)
  assert.ok(!site.hits.some((h) => h.endsWith('/list')))
})

test('many watches of one site: one after the other, those far back in the line come again later, all of them get their look', { skip }, async () => {
  for (let i = 0; i < 12; i++) site.pages.set(`/p${i}`, page(TENDERS))
  for (let i = 0; i < 12; i++) await watchPage(i % 2 ? ravi : asha, {}, `/p${i}`)
  waits = []
  site.hits.length = 0
  await until(NINE + 3 * HOUR)
  assert.ok(site.hits.length <= 24, 'at most two visits for one look')
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerSchedule" WHERE "lastAt" > $1::timestamptz`, new Date(NINE + HOUR).toISOString())).length, 12)
  assert.ok(waits.every((ms) => ms <= 60_000), 'nobody holds a look open for long')
})

test('the line at one site: ten seconds apart, and who would wait more than a minute is told when to come back', { skip }, async () => {
  const at = NINE
  const m = manners({ now: () => at, wait: async (ms) => { waits.push(ms) } })
  const got = await Promise.allSettled(Array.from({ length: 9 }, (_, i) => m.comeIn(site.at(`/${i}`), AbortSignal.timeout(5000))))
  assert.deepEqual(waits.sort((a, b) => a - b), [10_000, 20_000, 30_000, 40_000, 50_000, 60_000])
  const back = got.flatMap((g) => (g.status === 'rejected' ? [g.reason as { at: Date }] : []))
  assert.deepEqual(back.map((b) => b.at.getTime() - at), [70_000, 70_000])
  assert.equal(site.hits.filter((h) => h.includes('robots')).length, 1, 'nine at once ask for the rules once')
  await m.comeIn(site.at('/x', 'other.example'), AbortSignal.timeout(5000))
  assert.equal(waits.length, 6, 'another site has its own line')
})

test('a crash between the look and the note: the look is made again and the change is told once', { skip }, async () => {
  site.pages.set('/list', page(TENDERS))
  const w = await watchPage()
  site.pages.set('/list', page([...TENDERS, 'Tender 16: park wall']))
  now = NINE + 2 * HOUR
  let n = 0
  // The store step is cut off half way: after the new state and the note were written, before the end.
  const cut: CoworkerDb = { tx: (fn) => t.db.tx(async (q) => { const r = await fn(q); const [note] = await q(`SELECT 1 AS x FROM "Notification" WHERE "linkTo" LIKE $1`, `%${w.id}%`); if (note && ++n === 1) throw new Error('the power went off'); return r }) }
  await watcher({ db: cut }).lookDue()
  assert.equal(n, 1)
  assert.deepEqual([(await bells()).length, (await news(w.id)).length], [0, 0])
  assert.equal(await watcher().lookDue(), 0, 'its ten minutes are not over')
  now += 11 * MINUTE
  await watcher().lookDue()
  await until(NINE + DAY + 2 * HOUR)
  assert.deepEqual([(await bells()).length, (await news(w.id)).length], [1, 1])
})

test('many workers at once: each watch is looked at once, and told once', { skip }, async () => {
  for (const p of ['/a', '/b', '/c']) site.pages.set(p, page(TENDERS))
  const ids = [await watchPage(asha, {}, '/a'), await watchPage(asha, {}, '/b'), await watchPage(zoya, {}, '/c')]
  for (const p of ['/a', '/b', '/c']) site.pages.set(p, page([...TENDERS, 'Tender 16: park wall']))
  now = NINE + 2 * HOUR
  const at = now
  const fixed = eyes({ manners: { comeIn: async () => {}, allowed: async () => true } })
  const looks = await Promise.all(Array.from({ length: 8 }, () => watcher({ eyes: fixed, now: () => at }).lookDue()))
  assert.equal(looks.reduce((a, b) => a + b), 3)
  for (const w of ids) assert.equal((await news(w.id)).length, 1)
  assert.deepEqual([(await bells(asha)).length, (await bells(zoya)).length, (await bells(ravi)).length], [2, 1, 0], 'and only to its own person')
})

test('paused or removed while a look is going on: nothing is told and nothing comes back', { skip }, async () => {
  site.pages.set('/list', page(TENDERS))
  const [a, b] = [await watchPage(asha), await watchPage(ravi)]
  site.pages.set('/list', page([...TENDERS, 'Tender 16: park wall']))
  now = NINE + 2 * HOUR
  const late = eyes({ manners: { comeIn: async () => { await schedules().turn(asha, a.id, false); await schedules().remove(ravi, b.id) }, allowed: async () => true } })
  await watcher({ eyes: late }).lookDue()
  assert.deepEqual([(await bells(asha)).length, (await bells(ravi)).length, (await row(a.id)).status], [0, 0, 'paused'])
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerSchedule" WHERE "id" = $1`, b.id)).length, 0)
  // Turned on again, it still knows what the page looked like: the change is told now.
  assert.equal(await schedules().turn(asha, a.id, true), true)
  await until(now + DAY)
  assert.equal((await news(a.id)).length, 1)
})

test('a page that leads to an inside address, a payment page or Forge itself is never watched, also not later', { skip }, async () => {
  site.pages.set('/in', { to: site.at('/secret', 'inside.example') })
  site.pages.set('/pay', { to: 'http://forge.example/dashboard' })
  await assert.rejects(watchPage(asha, {}, '/in'), /inside-address/)
  await assert.rejects(watchPage(asha, {}, '/pay'), /not-allowed|no-such-site|not-reached/)
  await assert.rejects(act(asha, 'page', { address: site.at('/x', 'inside.example'), every: daily }), /inside-address/)
  // Led on to another site: that one is asked for its rules as well.
  site.pages.set('/moved', { to: site.at('/there', 'other.example') })
  site.pages.set('other.example/there', page(TENDERS))
  assert.ok((await watchPage(asha, {}, '/moved')).id)
  site.pages.set('strict.example/robots.txt', { type: 'text/plain', body: 'User-agent: *\nDisallow: /' })
  site.pages.set('strict.example/there', page(TENDERS))
  site.pages.set('/strict', { to: site.at('/there', 'strict.example') })
  await assert.rejects(watchPage(asha, {}, '/strict'), /site-does-not-allow-it/)
  site.pages.set('/list', page(TENDERS))
  const w = await watchPage()
  site.pages.set('/list', { to: site.at('/secret', 'inside.example') })
  await until(NINE + 2 * HOUR)
  assert.deepEqual([(await row(w.id)).status, (await row(w.id)).statusReason], ['paused', 'inside-address'])
})

test('a page that asks to sign in, is over, or half loaded is trouble and never news; a page that stays different is said so once', { skip }, async () => {
  site.pages.set('/list', page(Array.from({ length: 30 }, (_, i) => `Tender ${i}: work number ${i} in ward ${i}`)))
  const w = await watchPage()
  for (const [i, body] of ['Your session has expired. Please login again.', 'Please verify you are human to continue.', 'Please sign in to continue. Password'].entries()) { site.pages.set('/list', html('Portal', body)); now = NINE + (i + 1) * DAY; await watcher().lookDue() }
  assert.equal((await news(w.id)).length, 0)
  assert.match((await bells())[0]!.body, /the site asks to sign in/)
  await t.q(`DELETE FROM "Notification"`)
  await t.q(`UPDATE "CoworkerSchedule" SET "faults" = 0, "brokenSince" = NULL, "nextAt" = $1::timestamptz`, new Date(now).toISOString())
  site.pages.set('/list', html('New site', '<p>Welcome to our new website.</p><p>Office hours are from ten to five.</p>'))
  for (let i = 0; i < 3; i++) { now += DAY; await watcher().lookDue() }
  assert.equal((await news(w.id)).length, 0)
  assert.equal((await bells()).length, 1)
  assert.match((await bells())[0]!.title, /looks quite different now/)
  site.pages.set('/list', html('New site', '<p>Welcome to our new website.</p><p>Office hours are from ten to five.</p><p>Tender 99: a bridge</p>'))
  now += DAY
  await watcher().lookDue()
  assert.equal((await news(w.id)).length, 1, 'from then on the new page is watched')
})

test('words the person cares about; Hindi; a huge page and one that is no page', { skip }, async () => {
  site.pages.set('/list', page(TENDERS))
  const w = await watchPage(asha, { words: ['निविदा', 'corrigendum'] })
  site.pages.set('/list', page([...TENDERS, 'New bus stop at the lake']))
  await until(NINE + 2 * HOUR)
  assert.equal((await news(w.id)).length, 0)
  site.pages.set('/list', page([...TENDERS, 'New bus stop at the lake', 'निविदा 16: पार्क की दीवार, अंतिम तिथि 25.01.2027']))
  await until(NINE + DAY + 2 * HOUR)
  assert.match((await news(w.id))[0]!.line, /निविदा 16: पार्क की दीवार/)
  site.pages.set('/big', { body: Buffer.alloc(6 * 1024 * 1024, 'a ') })
  site.pages.set('/zip', { type: 'application/zip', body: 'PK' })
  site.pages.set('/empty', html('x', '<p>  </p>'))
  await assert.rejects(watchPage(asha, {}, '/big'), /page-too-large/)
  await assert.rejects(watchPage(asha, {}, '/zip'), /not-a-text-page/)
  await assert.rejects(watchPage(asha, {}, '/empty'), /page-says-blank/)
  // A page that needs a real browser would never change in our eyes: it is said at once, not after months of "nothing new".
  site.pages.set('/later', html('x', '<p>Loading...</p>'))
  await assert.rejects(watchPage(asha, {}, '/later'), /page-says-blank/)
  site.pages.set('/counts', html('Office', '<p>Visitors: 12345678901</p><p>Visitors today: 2345678</p>'))
  await assert.rejects(watchPage(asha, {}, '/counts'), /page-is-empty/)
  await assert.rejects(watchPage(asha, {}, '/none'), /page-not-there/)
})

test('limits: twenty for a person, three hundred for a firm, the same page once; another person and firm have their own', { skip }, async () => {
  site.pages.set('/list', page(TENDERS))
  const quick = eyes({ manners: { comeIn: async () => {}, allowed: async () => true } })
  const make = (who: typeof asha, i: number) => { site.pages.set(`/n${i}`, page(TENDERS)); return act(who, 'page', { address: site.at(`/n${i}`), every: daily }, quick) }
  const got = await Promise.allSettled(Array.from({ length: 24 }, (_, i) => make(asha, i)))
  assert.equal(got.filter((g) => g.status === 'fulfilled').length, 20)
  assert.ok(got.filter((g) => g.status === 'rejected').every((g) => /too-many-watches/.test(String((g as PromiseRejectedResult).reason))))
  await make(ravi, 1)
  await assert.rejects(make(ravi, 1), /already-watched/)
  await t.q(`INSERT INTO "CoworkerSchedule" ("id","organizationId","userId","kind","coworkerId","modelId","goal","rule","status","createdAt","watch") SELECT 'x' || i, 'firm-a', 'u' || i, 'page', 'w03', 'qwen', 'x', '{}'::jsonb, 'paused', now(), '{}'::jsonb FROM generate_series(1, 279) i`)
  await assert.rejects(make(ravi, 2), /too-many-watches/)
  await make(zoya, 3)
  // Watches do not use up the places for repeating jobs.
  assert.ok((await schedules().create(asha, { kind: 'job', goal: 'report', coworkerId: 'w01', modelId: 'qwen', projectId: null, rule: daily, needsComputer: false })).ok)
})

test('a broken row, a person who left and a switch that is off stop only themselves', { skip }, async () => {
  for (const p of ['/a', '/b', '/c', '/d']) site.pages.set(p, page(TENDERS))
  const [broken, left, off, good] = [await watchPage(asha, {}, '/a'), await watchPage(ravi, {}, '/b'), await watchPage(zoya, {}, '/c'), await watchPage(asha, {}, '/d')]
  await t.q(`UPDATE "CoworkerSchedule" SET "watch" = '{"what":"moon"}'::jsonb WHERE "id" = $1`, broken.id)
  await t.q(`INSERT INTO "CoworkerSwitch" SELECT * FROM jsonb_populate_record(null::"CoworkerSwitch", $1::jsonb)`, JSON.stringify({ organizationId: 'firm-b', scope: 'tool', target: 'web', offBy: 'admin', offAt: new Date(now).toISOString() }))
  for (const p of ['/a', '/b', '/c', '/d']) site.pages.set(p, page([...TENDERS, 'Tender 16: park wall']))
  site.hits.length = 0
  now = NINE + 2 * HOUR
  await watcher({ stillHere: async (_q, _o, user) => user !== 'ravi' }).lookDue()
  assert.deepEqual([(await row(broken.id)).statusReason, (await row(left.id)).statusReason, (await row(off.id)).statusReason], ['could-not-be-read', 'person-left', 'switched-off'])
  assert.deepEqual([(await news(good.id)).length, site.hits.filter((h) => /\/[abc]$/.test(h)).length], [1, 0])
  assert.equal((await schedules().list(asha)).length, 2, 'the list still shows')
  await t.q(`DELETE FROM "CoworkerSwitch"`)
  now += 11 * MINUTE
  await watcher().lookDue()
  assert.equal((await news(off.id)).length, 1, 'back on: nothing was lost')
  // Closed for this person by an admin, after the watch was made: it is not looked at, and no new one can be made.
  const close = (what: string) => t.q(`INSERT INTO "CoworkerRight" ("id","organizationId","forKind","forId","what","byUserId","createdAt") VALUES ('r','firm-b','person','zoya',$1,'boss',now())`, what)
  for (const what of ['tools:web', 'tools:repeating', 'coworker:w03']) {
    await close(what)
    now += 25 * HOUR
    site.hits.length = 0
    await watcher().lookDue()
    assert.deepEqual([(await row(off.id)).statusReason, site.hits.filter((h) => h.endsWith('/c')).length], ['switched-off', 0], what)
    if (what === 'tools:web') await assert.rejects(watchPage(zoya, {}, '/d'), /closed-for-you/)
    await t.q(`DELETE FROM "CoworkerRight"`)
  }
  await close('tools:mail')
  now += 25 * HOUR
  await watcher().lookDue()
  assert.ok(site.hits.some((h) => h.endsWith('/c')), 'mail is closed, and this is a page')
  await t.q(`DELETE FROM "CoworkerRight"`)
})

test('kick: a slow site does not keep the worker waiting, one round at a time, and stop ends it', { skip }, async () => {
  site.pages.set('/list', page(TENDERS))
  const w = await watchPage()
  site.pages.set('/list', () => { /* never answers */ })
  now = NINE + 2 * HOUR
  const x = watcher()
  const at = performance.now()
  x.kick()
  x.kick()
  assert.ok(performance.now() - at < 50)
  for (let i = 0; i < 100 && !site.hits.some((h) => h.endsWith('/list')); i++) await new Promise((r) => setTimeout(r, 20))
  await new Promise((r) => setTimeout(r, 200))
  x.stop()
  await new Promise((r) => setTimeout(r, 200))
  assert.deepEqual([(await row(w.id)).faults, (await bells()).length], [0, 0], 'closing down is no fault of the site')
  site.pages.set('/list', page([...TENDERS, 'Tender 16: park wall']))
  now += 11 * MINUTE
  await watcher().lookDue()
  assert.equal((await news(w.id)).length, 1)
})

test('the list shows what is watched, since when it does not work and what was new', { skip }, async () => {
  site.pages.set('/list', page(TENDERS))
  const w = await watchPage(asha, { every: { every: 'hours', hours: 6 }, words: ['tender'] })
  site.pages.set('/list', page([...TENDERS, 'Tender 16: park wall']))
  await until(NINE + 7 * HOUR)
  site.pages.set('/list', down)
  await until(NINE + 13 * HOUR)
  const [s] = await schedules().list(asha)
  assert.deepEqual([s!.id, s!.kind, s!.when, s!.watch, s!.status, s!.reason, s!.lastFault], [w.id, 'page', 'Every 6 hours', { what: 'page', where: site.at('/list'), title: 'Open tenders', words: ['tender'], then: 'tell' }, 'on', 'could-not-look', 'page-broken'])
  assert.ok(s!.brokenSince instanceof Date)
  assert.match(s!.news[0]!.line, /Tender 16/)
  assert.deepEqual([(await schedules().list(ravi)).length, (await schedules().list(zoya)).length], [0, 0])
  assert.equal(await schedules().startDue(), 0, 'a watch is no repeating job')
})

test('when it is tried again: soon after a passing fault, at its own time after a refusal, and when the line of the site says so', { skip }, async () => {
  site.pages.set('/list', page(TENDERS))
  const w = await watchPage()
  const TEN = NINE + HOUR
  const at = async () => { const r = await row(w.id); return [r.nextAt?.getTime(), r.faults, r.statusReason] }
  now = TEN
  await watcher({ eyes: eyes({ manners: { comeIn: async () => { throw new ComeBack(new Date(TEN + 5 * MINUTE)) }, allowed: async () => true } }) }).lookDue()
  assert.deepEqual([await at(), faults], [[TEN + 5 * MINUTE, 0, null], []], 'a line is no fault')
  site.pages.set('/list', down)
  now = TEN + 5 * MINUTE
  await watcher().lookDue()
  assert.deepEqual(await at(), [now + 30 * MINUTE, 1, 'could-not-look'])
  site.pages.set('/list', page([...TENDERS, 'Tender 16: park wall']))
  now += 30 * MINUTE
  await watcher().lookDue()
  assert.deepEqual((await bells()).map((b) => /^New: /.test(b.title)), [true], 'one bad look is not worth a word')
  const [told] = await t.q<{ turn: Date }>(`SELECT "turn" FROM "CoworkerNews" WHERE "scheduleId" = $1`, w.id)
  assert.ok(told!.turn.getTime() < now, 'stored under the time it was due, so a second try is the same one')
  site.pages.set('/list', { status: 403, body: 'Forbidden' })
  now = TEN + DAY
  await watcher().lookDue()
  assert.deepEqual(await at(), [TEN + 2 * DAY, 1, 'could-not-look'])
})

test('a site that is gone for more than a month: the watch stops and says so, and a paused one is never looked at', { skip }, async () => {
  site.pages.set('/list', page(TENDERS))
  const w = await watchPage()
  site.pages.set('/list', down)
  await until(NINE + 29 * DAY)
  assert.equal((await row(w.id)).status, 'on')
  await until(NINE + 34 * DAY)
  assert.deepEqual([(await row(w.id)).status, (await bells()).map((b) => b.title).filter((x) => x === 'A watch has stopped').length], ['paused', 1])
  assert.match((await bells()).find((b) => b.title === 'A watch has stopped')!.body, /stopped looking at the page "Open tenders": the site has a fault\. It could not look since/)
  await t.q(`UPDATE "CoworkerSchedule" SET "nextAt" = $1::timestamptz`, new Date(now).toISOString())
  site.hits.length = 0
  assert.deepEqual([await watcher().lookDue(), site.hits.length], [0, 0])
})
