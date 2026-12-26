// What stays with a person: their kept sign-ins, their live view and their ready steps. With the real database, gate,
// browser program and Chromium.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { after, afterEach, before, test } from 'node:test'

import { startBrowserProgram } from '../../../coworkers/browser/server'
import { Recipes } from '../../../lib/coworkers/browser-recipes'
import { SIGN_IN_DAYS, SiteSignIns } from '../../../lib/coworkers/browser-signins'
import { BrowserView } from '../../../lib/coworkers/browser-view'
import { OUTSIDE, startKit, until, type Kit } from '../../coworkers-lab/browser-kit'
import { PASSWORD, startPortal, type Portal } from '../../coworkers-lab/browser-portal'
import { closeAll, FORM, signInsFor, whyOf, worker as newWorker } from './browser-world'
import { freshDatabase, setup, skip, type TestDb } from './harness'

let t: TestDb
let kit: Kit
let portal: Portal
before(async () => {
  if (skip) return
  t = await freshDatabase()
  portal = await startPortal(OUTSIDE)
  kit = await startKit((h) => (h === 'tender.localhost' ? [OUTSIDE] : null))
}, { timeout: 120_000 })
after(async () => { if (skip) return; await kit.close(); portal.close(); await t.close() })
afterEach(closeAll)

const at = (path: string): string => `http://tender.localhost:${portal.port}${path}`
const worker = (o: Parameters<typeof newWorker>[3] = {}) => newWorker(t, kit, portal, o)
const firm = (): string => `firm-${randomUUID().slice(0, 8)}`
const signIn = { site: 'tender.localhost', cookies: [{ name: 'sid', value: 'very-secret-cookie' }] }

test('a kept sign-in is locked, belongs to one person of one firm, and does not open when it is moved', { skip }, async () => {
  const s = signInsFor(t)
  const [orgId, other] = [firm(), firm()]
  const asha = { orgId, userId: 'asha' }, ravi = { orgId, userId: 'ravi' }, far = { orgId: other, userId: 'asha' }
  assert.equal(await s.keep(asha, 'tender.localhost', signIn), 'kept')
  const [row] = await t.q<{ locked: string }>(`SELECT "locked" FROM "CoworkerSiteSignIn" WHERE "organizationId" = $1`, orgId)
  assert.doesNotMatch(row!.locked, /very-secret|sid/)
  assert.deepEqual([await s.forBrowser(ravi, 'tender.localhost'), await s.forBrowser(far, 'tender.localhost'), await s.forBrowser(asha, 'other.localhost'), await s.forBrowser(asha, 'eviltender.localhost')], [[], [], [], []])
  assert.equal((await s.list(asha))[0]!.lastUsed, null, 'nobody else even touches it')
  assert.deepEqual(await s.forBrowser(asha, 'tender.localhost'), [signIn])
  assert.deepEqual([(await s.list(ravi)).length, (await s.list(far)).length], [0, 0])
  // The very same locked words in a colleague's row, another firm's row, or under another site stay shut.
  const copy = (org: string, user: string, site: string) => t.q(`INSERT INTO "CoworkerSiteSignIn" ("id","organizationId","userId","site","locked","createdAt","expiresAt") VALUES ($1,$2,$3,$4,$5,now(),now() + interval '1 day')`, randomUUID(), org, user, site, row!.locked)
  await copy(orgId, 'ravi', 'tender.localhost'); await copy(other, 'asha', 'tender.localhost'); await copy(orgId, 'asha', 'second.localhost')
  assert.deepEqual([await s.forBrowser(ravi, 'tender.localhost'), await s.forBrowser(far, 'tender.localhost'), await s.forBrowser(asha, 'second.localhost')], [[], [], []])
  assert.deepEqual(await signInsFor(t, 'another-made-up-secret-for-tests').forBrowser(asha, 'tender.localhost'), [], 'another installation cannot open it')
})

test('a kept sign-in has an end date, can be removed, goes when the person leaves, and is never kept without a key', { skip }, async () => {
  const start = Date.now()
  let now = start
  const s = signInsFor(t, undefined, () => new Date(now))
  const orgId = firm()
  const w = { orgId, userId: 'asha' }
  await s.keep(w, 'tender.localhost', signIn)
  await s.keep(w, 'tender.localhost', { ...signIn, again: true })
  const [listed, ...rest] = await s.list(w)
  assert.deepEqual([rest.length, listed!.site, listed!.lastUsed, Date.parse(listed!.until) - Date.parse(listed!.since)], [0, 'tender.localhost', null, SIGN_IN_DAYS * 86_400_000])
  assert.deepEqual(Object.keys(listed!).sort(), ['lastUsed', 'since', 'site', 'until'], 'the list holds nothing secret')
  await s.forBrowser(w, 'tender.localhost')
  assert.ok((await s.list(w))[0]!.lastUsed)
  now = start + SIGN_IN_DAYS * 86_400_000 + 1
  assert.deepEqual([await s.forBrowser(w, 'tender.localhost'), await s.list(w)], [[], []])
  await s.tidy()
  assert.equal((await t.q(`SELECT 1 FROM "CoworkerSiteSignIn" WHERE "organizationId" = $1`, orgId)).length, 0)
  now = start
  await s.keep(w, 'tender.localhost', signIn)
  assert.deepEqual([await s.remove({ orgId, userId: 'ravi' }, 'tender.localhost'), await s.remove(w, 'tender.localhost'), await s.remove(w, 'tender.localhost')], [false, true, false])
  await s.keep(w, 'tender.localhost', signIn); await s.keep({ orgId, userId: 'ravi' }, 'tender.localhost', signIn)
  await s.tidy(async (_q, org, user) => !(org === orgId && user === 'asha'))
  assert.deepEqual([(await s.list(w)).length, (await s.list({ orgId, userId: 'ravi' })).length], [0, 1])
  assert.deepEqual([await new SiteSignIns({ db: t.db, secret: '' }).keep(w, 'x.localhost', signIn), await s.keep(w, 'x.localhost', { big: 'x'.repeat(3_000_000) })], ['no-key', 'too-big'])
  await Promise.all(Array.from({ length: 56 }, (_, i) => s.keep(w, `site-${i}.localhost`, signIn)))
  assert.equal((await s.list(w)).length, 50)
})

test('the person signs in with a code, says carry on, and keeps it: the job goes on, the next job has it, a colleague never', { skip, timeout: 240_000 }, async () => {
  const s = await setup(t)
  const w = await worker({ s })
  const who = { orgId: w.job.orgId, userId: w.job.userId }
  const v = new BrowserView({ db: t.db, door: kit.web, signIns: signInsFor(t) })
  await w.open('/apply')
  assert.match(w.now().text, /Password/)
  // Nobody else may look, not even with the job's number.
  for (const other of [{ ...who, userId: 'someone-else' }, { orgId: 'another-firm', userId: who.userId }]) {
    assert.equal(await v.begin(other, w.job.jobId, 'drive'), null)
    assert.equal(await v.state(other, w.job.jobId), null)
  }
  const { line } = (await v.begin(who, w.job.jobId, 'drive'))!
  assert.equal(await v.look({ ...who, userId: 'someone-else' }, w.job.jobId, line), null)
  assert.equal(await v.hands({ orgId: 'another-firm', userId: who.userId }, w.job.jobId, { line, do: 'take' }), null)
  await v.hands(who, w.job.jobId, { line, do: 'take' })
  assert.ok(await until(async () => (await v.look(who, w.job.jobId, line))!.hands === 'person', 40_000))
  assert.match(whyOf(await w.ask('look', { page: w.now().page })), /person-is-using-it/)
  const window = (await kit.program.browsers.find(w.job))!.ctx.pages().filter((p) => p.url().startsWith('http')).at(-1)!
  const press = async (selector: string): Promise<void> => {
    const b = (await window.locator(selector).first().boundingBox())!
    const [x, y] = [Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)]
    await v.hands(who, w.job.jobId, { line, do: 'input', events: [{ kind: 'mouse', type: 'down', x, y, button: 'left', clicks: 1 }, { kind: 'mouse', type: 'up', x, y, button: 'left', clicks: 1 }] })
  }
  const write = (text: string) => v.hands(who, w.job.jobId, { line, do: 'input', events: [{ kind: 'text', text }] })
  await press('input[name=user]'); await write('Asha Rao'); await press('input[name=password]'); await write(PASSWORD); await press('main button')
  assert.ok(await until(async () => (await v.state(who, w.job.jobId))!.address === at('/otp')))
  await press('input[name=otp]'); await write(portal.codes()); await press('main button')
  assert.ok(await until(async () => (await v.state(who, w.job.jobId))!.address === at('/')))
  const kept = await v.hands(who, w.job.jobId, { line, do: 'give', keepSignIn: true })
  assert.deepEqual(kept, { ok: true, site: 'tender.localhost', signIn: 'kept' }, 'the page hears that it was kept, never what')
  assert.match((await w.good('look', { page: w.now().page })).text, /Welcome, Asha Rao/)
  // Nothing the coworker, the page or the record holds has the password, the code or the cookie.
  const [locked] = await signInsFor(t).forBrowser(who, 'tender.localhost') as Array<{ cookies: Array<{ value: string }> }>
  const everything = JSON.stringify([await t.q(`SELECT * FROM "CoworkerAction" WHERE "organizationId" = $1`, who.orgId), await s.records(who.orgId)], (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v))
  for (const secret of [PASSWORD, locked!.cookies[0]!.value]) assert.equal(everything.includes(secret), false)
  assert.deepEqual((await s.records(who.orgId)).map((r) => (r as unknown as { event: string }).event).filter((e) => /^browser-|^sign-in/.test(e)), ['browser-taken', 'browser-given-back', 'sign-in-kept'])

  // The browser ends. This person's next job is signed in; a colleague's and the same person's in another firm are not.
  await kit.door.json(w.job, 'end', {})
  assert.match((await (await worker({ s, over: who })).open('/apply')).text, /Bid, step 1/)
  assert.match((await (await worker({ s, over: { orgId: who.orgId, userId: 'a-colleague' } })).open('/apply')).text, /Password/)
  assert.match((await (await worker({ s, over: { orgId: firm(), userId: who.userId } })).open('/apply')).text, /Password/)
  // Removed: the browser is shut too, so nothing of it stays.
  assert.deepEqual(await v.removeSignIn(who, 'tender.localhost'), { site: 'tender.localhost', browserClosed: true })
  assert.equal(await v.removeSignIn(who, 'tender.localhost'), null)
  assert.match((await (await worker({ s, over: who })).open('/apply')).text, /Password/)
  // Also when this installation has no browser any more, a kept sign-in can be removed.
  const without = new BrowserView({ db: t.db, door: null, signIns: signInsFor(t) })
  await signInsFor(t).keep(who, 'tender.localhost', signIn)
  assert.deepEqual(await without.removeSignIn(who, 'tender.localhost'), { site: 'tender.localhost', browserClosed: true })
  await assert.rejects(without.begin(who, w.job.jobId, 'watch'), /no-own-browser/)
})

test('"please take over": the coworker waits, the person says done without giving the mouse back, and the page is the coworker’s again', { skip, timeout: 120_000 }, async () => {
  const w = await worker()
  const who = { orgId: w.job.orgId, userId: w.job.userId }
  const v = new BrowserView({ db: t.db, door: kit.web, signIns: signInsFor(t) })
  await w.open('/tenders')
  const { line } = (await v.begin(who, w.job.jobId, 'drive'))!
  await v.hands(who, w.job.jobId, { line, do: 'take' })
  assert.ok(await until(async () => (await v.look(who, w.job.jobId, line))!.hands === 'person', 40_000))
  assert.equal((await w.ask('look', { page: w.now().page })).status, 'failed')
  await w.help()
  assert.equal((await w.good('look', { page: w.now().page })).sameAs, 't1c0')
  // The same "done" opens the door once. When the person takes over again it stays theirs.
  await v.hands(who, w.job.jobId, { line, do: 'take' })
  assert.ok(await until(async () => (await v.look(who, w.job.jobId, line))!.hands === 'person', 40_000))
  assert.match(whyOf(await w.ask('look', { page: w.now().page })), /person-is-using-it/)
})

test('the browser program goes away and comes back: the page is told so, nothing is sent, the question can still be answered', { skip, timeout: 180_000 }, async () => {
  const names = (h: string): string[] | null => (h === 'tender.localhost' ? [OUTSIDE] : null)
  const own = await startKit(names)
  const port = own.program.port
  const w = await newWorker(t, own, portal, { over: { orgId: firm(), userId: 'asha' } })
  const who = { orgId: w.job.orgId, userId: w.job.userId }
  const v = new BrowserView({ db: t.db, door: own.web, signIns: signInsFor(t) })
  let back: Awaited<ReturnType<typeof startBrowserProgram>> | null = null
  try {
    portal.setPage('/away', FORM); portal.changes.length = 0
    await w.open('/away'); await w.type({ Firm: 'Rao & Sons' })
    const asked = await w.send('Hand in')
    const { line } = (await v.begin(who, w.job.jobId, 'drive'))!
    await signInsFor(t).keep(who, 'tender.localhost', signIn)
    await own.program.stop()
    const asks: Array<() => Promise<unknown>> = [
      () => v.state(who, w.job.jobId), () => v.begin(who, w.job.jobId, 'watch'), () => v.look(who, w.job.jobId, line),
      () => v.hands(who, w.job.jobId, { line, do: 'take' }), () => v.hands(who, w.job.jobId, { line, do: 'give' }),
    ]
    for (const ask of asks) await assert.rejects(ask(), /own-browser-away/)
    assert.equal((await w.s.records(who.orgId)).some((r) => /^browser-/.test((r as unknown as { event: string }).event)), false, 'nobody is written down as having taken over')
    assert.deepEqual(await v.removeSignIn(who, 'tender.localhost'), { site: 'tender.localhost', browserClosed: false })
    // The person says yes just then: it was not sent, and that is what is told; never "not sure".
    const late = await w.yes(asked)
    assert.ok(['failed', 'refused'].includes(late.status), JSON.stringify(late))
    const step = await w.ask('open', { address: at('/away') })
    assert.deepEqual([step.status, whyOf(step)], ['failed', 'own-browser-away'])
    await w.help()
    // Back again, at the same place. The page and what was typed are gone, and it says so.
    back = await startBrowserProgram({ ...own.settings, port }, { resolve: async (h) => names(h) ?? [], allowAddress: (ip) => ip === OUTSIDE })
    assert.deepEqual(await v.state(who, w.job.jobId), { open: false })
    await assert.rejects(v.look(who, w.job.jobId, line), /line-ended/)
    assert.match(whyOf(await w.ask('look', { page: w.now().page })), /no-page-open|page-was-closed/)
    assert.doesNotMatch((await w.open('/away')).text, /Rao & Sons/)
    assert.equal(portal.changes.length, 0)
  } finally { await back?.stop(); await own.program.stop().catch(() => {}); rmSync(own.folder, { recursive: true, force: true, maxRetries: 5 }) }
})

test('ready steps: suggested from what was done, asleep until the person keeps them, then run with other words', { skip, timeout: 240_000 }, async () => {
  const s = await setup(t)
  const w = await worker({ s })
  const who = { orgId: w.job.orgId, userId: w.job.userId }
  const recipes = new Recipes({ db: t.db })
  await w.open('/tenders')
  await w.press('Bus stop 1')
  await w.good('back', { page: w.now().page })
  await w.good('search', { page: w.now().page, values: { 'Search words': 'road' }, n: w.n('Search'), name: 'Search' })
  await w.press('Road repair 2')
  // The clock of the server was put right in between: the order of the turns counts.
  await t.q(`UPDATE "CoworkerAction" SET "createdAt" = "createdAt" + interval '1 hour' WHERE "jobId" = $1 AND "action" = 'back'`, w.job.jobId)
  const made = await w.good('save', { name: 'Find a tender', changing: { Tender: 'Road repair 2' } }, 'recipe') as unknown as { steps: string[]; needs: string[] }
  assert.deepEqual(made.steps, [`Open ${at('/tenders')}`, 'Search with: Search words', 'Press "{{Tender}}"'], 'the way back and what was typed are not in it')
  assert.deepEqual(made.needs, ['Search words', 'Tender'])
  const [listed] = await recipes.list(who)
  assert.deepEqual([listed!.kept, listed!.name, listed!.site], [false, 'Find a tender', `tender.localhost:${portal.port}`])
  assert.doesNotMatch(JSON.stringify(await t.q(`SELECT "steps","inputs" FROM "CoworkerRecipe" WHERE "organizationId" = $1`, who.orgId)), /"road"/)

  const next = await worker({ s, over: who })
  const values = { 'Search words': 'bridge', Tender: 'Bridge survey 3' }
  assert.equal((await next.open('/')).readySteps, undefined)
  assert.match(whyOf(await next.ask('run', { recipe: listed!.id, values }, undefined, 'recipe')), /no-such-recipe/, 'nothing runs before the person kept it')
  assert.deepEqual([await recipes.decide({ ...who, userId: 'a-colleague' }, listed!.id, true), await recipes.decide({ orgId: firm(), userId: who.userId }, listed!.id, true), await recipes.decide(who, listed!.id, true)], [false, false, true])
  assert.deepEqual((await next.open('/')).readySteps, [{ recipe: listed!.id, name: 'Find a tender', needs: ['Search words', 'Tender'] }])
  assert.match(whyOf(await next.ask('run', { recipe: listed!.id, values: { Tender: 'x' } }, undefined, 'recipe')), /missing-values: Search words/)
  const secret = await next.ask('run', { recipe: listed!.id, values: { ...values, Password: 'x' } }, undefined, 'recipe')
  assert.match(JSON.stringify(secret), /N02|only the person|password/i, 'a password is refused here too')
  assert.notEqual(secret.status, 'done')
  const ran = await next.good('run', { recipe: listed!.id, values }, 'recipe')
  assert.deepEqual([ran.steps, /Tender T-122/.test(ran.text), ran.notes[0]], [{ done: 3, of: 3 }, true, 'All 3 ready steps are done.'])
  assert.ok((await recipes.list(who))[0]!.lastRun)
  const mate = await worker({ s, over: { orgId: who.orgId, userId: 'a-colleague' } })
  assert.equal((await mate.open('/')).readySteps, undefined)
  assert.match(whyOf(await mate.ask('run', { recipe: listed!.id, values }, undefined, 'recipe')), /no-such-recipe/)
  await assert.rejects(t.q(`UPDATE "CoworkerRecipe" SET "steps" = '[]'::jsonb WHERE "id" = $1`, listed!.id), /recipe cannot be changed/)
  assert.equal(await recipes.decide(who, listed!.id, false), true)
  assert.match(whyOf(await next.ask('run', { recipe: listed!.id, values }, undefined, 'recipe')), /no-such-recipe/)
})

test('ready steps stop where the page has changed, and never let anything out', { skip, timeout: 240_000 }, async () => {
  const s = await setup(t)
  const w = await worker({ s })
  const who = { orgId: w.job.orgId, userId: w.job.userId }
  const recipes = new Recipes({ db: t.db })
  const start = (button: string): void => portal.setPage('/start', `<p>Welcome to the notices.</p>${button}`)
  start('<button onclick="location.href=\'/list\'">Notices</button>')
  portal.setPage('/list', '<h1>Notices</h1><p>One notice about the canal.</p><a href="/tender/T-100">Newest</a>')
  await w.open('/start'); await w.press('Notices'); await w.press('Newest')
  await w.good('save', { name: 'Newest notice' }, 'recipe')
  const id = (await recipes.list(who))[0]!.id
  await recipes.decide(who, id, true)
  // Each run is a job of its own, and its browser ends with it, as the worker does it (browser-ends.ts).
  const run = async () => {
    const one = await worker({ s, over: who })
    const r = await one.good('run', { recipe: id }, 'recipe')
    await kit.door.json(one.job, 'end', { what: 'family' })
    return r
  }
  assert.deepEqual((await run()).steps, { done: 3, of: 3 })
  portal.changes.length = 0
  start('<button onclick="location.href=\'/list\'">All notices</button>')
  const gone = await run()
  assert.deepEqual([gone.steps, gone.notes[0], /All notices/.test(gone.text)], [{ done: 1, of: 3 }, 'The ready steps stopped after 1 of 3: "Notices" is not there. Go on from this page yourself.', true])
  start('<button>Notices</button><button>Notices</button>')
  assert.match((await run()).notes[0]!, /"Notices" is there more than once/)
  // The same words now lead to something that changes the site.
  start('<form method=post action="/save?via=recipe"><button>Notices</button></form>')
  assert.match((await run()).notes[0]!, /stopped after 1 of 3: this would change something on the site/)
  start('<button onclick="location.href=\'/other/place\'">Notices</button>')
  portal.setPage('/other/place', '<a href="/tender/T-100">Newest</a>')
  assert.match((await run()).notes[0]!, /stopped after 2 of 3: this is another page/)
  assert.equal(portal.changes.length, 0, 'the site was told nothing')
  assert.ok((await recipes.list(who))[0]!.lastStopped)
})
