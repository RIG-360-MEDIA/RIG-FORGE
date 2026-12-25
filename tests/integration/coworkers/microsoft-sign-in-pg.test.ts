// One person signs in to Microsoft inside their firm: the real tables, a pretend Microsoft. What is judged is what stands
// in the database, what Microsoft was asked, and who gets a key.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { MicrosoftKeys } from '../../../lib/coworkers/microsoft-keys'
import type { MicrosoftPart } from '../../../lib/coworkers/microsoft-parts'
import { endMicrosoft, MicrosoftSignIns } from '../../../lib/coworkers/microsoft-signin'
import { Leavers } from '../../../lib/coworkers/person-leaves'
import { adminWorld, asha, boss, must, omar, ravi, zoya, type AdminWorld } from './admin-world'
import { skip } from './harness'
import { CLIENT, FORGE, GRAPH, LOCK, PretendMicrosoft } from './microsoft-world'

let w: AdminWorld
let ms: PretendMicrosoft
let page: MicrosoftSignIns
let keys: MicrosoftKeys
type Who = { orgId: string; userId: string }
const MAIL = 'asha@studio.example'
const keysFor = (o: Partial<ConstructorParameters<typeof MicrosoftKeys>[0]> = {}): MicrosoftKeys => new MicrosoftKeys({ db: w.db, fetcher: ms.fetcher, ...CLIENT, lockSecret: LOCK, now: w.now, pauseMs: 5, ...o })

before(async () => { if (!skip) w = await adminWorld() })
after(async () => { if (!skip) await w.close() })
beforeEach(async () => {
  if (skip) return
  await w.q(`DELETE FROM "CoworkerMicrosoft"`)
  await w.q(`DELETE FROM "CoworkerMicrosoftFirm"`)
  w.clock.ms = Date.parse('2026-12-23T04:00:00Z')
  ms = new PretendMicrosoft(w.now)
  page = new MicrosoftSignIns({ db: w.db, clientId: CLIENT.clientId, hasSecret: true, lockSecret: LOCK, now: w.now })
  keys = keysFor()
  must(await page.setFirm(boss, true))
})

const address = async (who: Who, parts: MicrosoftPart[]): Promise<string> => { const r = must(await page.begin(who, parts, FORGE)); assert.ok(r.address); return r.address }
async function signIn(who: Who = asha, parts: MicrosoftPart[] = ['files'], account = MAIL): Promise<void> {
  must(await page.cameBack(who, ms.approve(await address(who, parts), account)))
  assert.equal(await keys.runOne(), true)
}
const row = async (who: Who = asha): Promise<Record<string, unknown>> => (await w.q<Record<string, unknown>>(`SELECT * FROM "CoworkerMicrosoft" WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId))[0]!
const refused = (p: Promise<unknown>, why: string): Promise<void> => assert.rejects(p, (e: Error) => { assert.deepEqual([e.name, e.message], ['NotDoneError', why]); return true })

test('off until an admin turns it on, and plainly not set up without the number of Forge', { skip }, async () => {
  must(await page.setFirm(boss, false))
  assert.deepEqual(await page.begin(asha, ['files'], FORGE), { ok: false, why: 'microsoft-off' })
  assert.deepEqual(await page.setFirm(asha, true), { ok: false, why: 'not-allowed' })
  assert.deepEqual([(await page.view(asha)).on, (await page.view(asha)).people, (await page.view(boss)).people], [false, null, 0])
  for (const cfg of [{ clientId: '', hasSecret: true, lockSecret: LOCK }, { clientId: 'x', hasSecret: false, lockSecret: LOCK }, { clientId: 'x', hasSecret: true, lockSecret: '' }]) {
    const p = new MicrosoftSignIns({ db: w.db, ...cfg, now: w.now })
    assert.equal((await p.view(asha)).setUp, false)
    assert.deepEqual([await p.begin(asha, ['files'], FORGE), await p.setFirm(boss, true)], [{ ok: false, why: 'microsoft-not-set-up' }, { ok: false, why: 'microsoft-not-set-up' }])
  }
  await refused(keysFor({ clientSecret: '' }).key(asha, 'files'), 'microsoft-not-set-up')
  assert.equal(await keysFor({ clientId: '' }).runOne(), false)
  // Another firm has its own switch.
  must(await page.setFirm(boss, true))
  assert.deepEqual(await page.begin(omar, ['files'], FORGE), { ok: false, why: 'microsoft-off' })
})

test('the address goes to Microsoft alone, and asks only for the parts that were turned on', { skip }, async () => {
  const u = new URL(await address(asha, ['files']))
  assert.equal(`${u.origin}${u.pathname}`, 'https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize')
  const p = u.searchParams
  assert.deepEqual([p.get('redirect_uri'), p.get('response_type'), p.get('code_challenge_method'), p.get('scope')], [`${FORGE}/api/coworkers/microsoft/signed-in`, 'code', 'S256', 'offline_access User.Read Files.ReadWrite.All Sites.Read.All'])
  assert.ok(!/Mail|Calendar/.test(p.get('scope')!))
  assert.equal(p.get('prompt'), 'select_account', 'the person chooses the account')
  assert.match(new URL(await address(asha, ['mail'])).searchParams.get('scope')!, /^offline_access User\.Read Mail\.ReadWrite Mail\.Send MailboxSettings\.Read$/)
  assert.match(new URL(await address(asha, ['calendar'])).searchParams.get('scope')!, /^offline_access User\.Read Calendars\.ReadWrite MailboxSettings\.Read$/)
  assert.deepEqual(await page.begin(asha, [], FORGE), { ok: false, why: 'microsoft-no-part' })
  for (const bad of ['http://forge.example', 'https://forge.example/x', 'nonsense']) assert.deepEqual(await page.begin(asha, ['files'], bad), { ok: false, why: 'bad-tool' })
  // The half that proves it is the same browser never stands in the address or in plain words in the table.
  assert.ok(!JSON.stringify(await row()).includes(p.get('state')!))
})

test('signed in: the page shows the account and the parts, and no key stands anywhere in plain words', { skip }, async () => {
  await signIn(asha, ['files', 'mail'])
  const v = await page.view(asha)
  assert.deepEqual([v.state, v.account, v.parts, v.granted, v.why], ['in', MAIL, ['files', 'mail'], ['files', 'mail'], null])
  const k = await keys.key(asha, 'mail')
  assert.equal(ms.access.get(k.token)?.account, MAIL)
  const all = JSON.stringify([await row(), v, await w.q(`SELECT * FROM "CoworkerRecord"`)], (_k, x: unknown) => (typeof x === 'bigint' ? String(x) : x))
  for (const secret of [...ms.access.keys(), ...ms.refresh.keys(), CLIENT.clientSecret, ms.tokenCalls[0]!.code!, ms.tokenCalls[0]!.code_verifier!]) assert.ok(!all.includes(secret))
  assert.ok(!JSON.stringify(await w.q(`SELECT "summary" FROM "CoworkerRecord"`)).includes(MAIL), 'the record does not name the account')
  assert.deepEqual([(await row()).ask, (await row()).askVerifier, (await row()).askCode], [null, null, null])
  await refused(keys.key(asha, 'calendar'), 'microsoft-part-not-connected: calendar')
})

test('the answer counts once, only for the one who began, and not for long', { skip }, async () => {
  const back = ms.approve(await address(asha, ['files']), MAIL)
  await page.begin(ravi, ['files'], FORGE)
  must(await page.setFirm(zoya, true))
  await page.begin(zoya, ['files'], FORGE)
  const wrong = { ok: false, why: 'sign-in-wrong-answer' }
  for (const other of [ravi, zoya, omar]) assert.deepEqual(await page.cameBack(other, back), wrong)
  assert.deepEqual(await page.cameBack(asha, { ...back, state: 'another' }), wrong)
  assert.deepEqual(await page.cameBack(asha, { ...back, state: null }), wrong)
  assert.equal((await Promise.all([page.cameBack(asha, back), page.cameBack(asha, back)])).filter((r) => r.ok).length, 1)
  assert.equal((await page.view(asha)).state, 'finishing')
  const late = ms.approve(await address(asha, ['files']), MAIL)
  w.clock.ms += 16 * 60_000
  assert.deepEqual(await page.cameBack(asha, late), { ok: false, why: 'sign-in-too-late' })
  assert.equal(await keys.runOne(), false)
  const said = ms.approve(await address(asha, ['files']), MAIL)
  assert.deepEqual(await page.cameBack(asha, { state: said.state, code: null, error: 'access_denied' }), { ok: false, why: 'sign-in-refused' })
  assert.equal((await page.view(asha)).why, 'sign-in-refused')
})

test('begun again, turned off or signed out while the key is being fetched: that key is not kept', { skip }, async () => {
  const changes: Array<() => Promise<unknown>> = [() => page.begin(asha, ['mail'], FORGE), () => page.setFirm(boss, false), () => page.signOut(asha)]
  for (const change of changes) {
    must(await page.setFirm(boss, true))
    must(await page.cameBack(asha, ms.approve(await address(asha, ['files']), MAIL)))
    let go = (): void => {}
    ms.wait = new Promise((r) => { go = r })
    const run = keys.runOne()
    while (ms.to('/token').length === 0) await new Promise((r) => setTimeout(r, 5))
    must(await change() as { ok: boolean })
    go()
    await run
    ms.wait = null
    ms.seen.length = 0
    assert.deepEqual([(await row()).refresh, (await row()).access], [null, null])
  }
})

test('another firm or another person never gets the sign-in, even when its row is copied to them', { skip }, async () => {
  must(await page.setFirm(zoya, true))
  await signIn(asha, ['files'])
  for (const other of [ravi, omar, { orgId: 'firm-b', userId: 'asha' }]) await refused(keys.key(other, 'files'), 'microsoft-not-connected')
  assert.deepEqual((await keys.use(ravi)).parts, [])
  const r = await row()
  for (const other of [ravi, omar]) {
    await w.q(`INSERT INTO "CoworkerMicrosoft" ("organizationId","userId","parts","granted","refresh","access","accessEndsAt","since","createdAt","changedAt") VALUES ($1,$2,'{files}','{files}',$3,$4,$5::timestamptz,now(),now(),now())`, other.orgId, other.userId, r.refresh, r.access, new Date(w.now() + 3_600_000).toISOString())
    await refused(keys.key(other, 'files'), 'microsoft-connect-again')
  }
  assert.equal(ms.tokenCalls.length, 1, 'a key that does not open is not sent anywhere')
  // Another secret of the installation opens nothing either.
  await refused(keysFor({ lockSecret: ['some', 'other', 'lock', '9876543210'].join('-') }).key(asha, 'files'), 'microsoft-connect-again')
})

test('a key that ends is renewed once, even when two workers want it at the same moment', { skip }, async () => {
  await signIn()
  const first = await keys.key(asha, 'files')
  assert.equal((await keys.key(asha, 'files')).token, first.token, 'good for an hour, so nothing is asked')
  assert.equal(ms.tokenCalls.length, 1)
  w.clock.ms += ms.lastsMs - 60_000
  let go = (): void => {}
  ms.wait = new Promise((r) => { go = r })
  const both = Promise.all([keys, keysFor(), keysFor()].map((k) => k.key(asha, 'files')))
  await new Promise((r) => setTimeout(r, 60))
  go()
  const got = new Set((await both).map((k) => k.token))
  assert.deepEqual([got.size, got.has(first.token), ms.tokenCalls.length], [1, false, 2])
  assert.equal(ms.tokenCalls[1]!.grant_type, 'refresh_token')
  // The renewal key that came with it is the one used next.
  w.clock.ms += ms.lastsMs
  await keys.key(asha, 'files')
  assert.notEqual(ms.tokenCalls[2]!.refresh_token, ms.tokenCalls[1]!.refresh_token)
})

test('Microsoft took the sign-in back: only the person can help. Microsoft is away: nothing is lost', { skip }, async () => {
  await signIn()
  w.clock.ms += ms.lastsMs
  ms.hit('/token', { status: 503 })
  await refused(keys.key(asha, 'files'), 'microsoft-not-answering')
  ms.hit('/token', 'away')
  await refused(keys.key(asha, 'files'), 'microsoft-not-answering')
  ms.hit('/token', { status: 400, body: { error: 'temporarily_unavailable' } })
  await refused(keys.key(asha, 'files'), 'microsoft-not-answering')
  // Forge's own secret ran out at Microsoft: nobody has to sign in again for that.
  ms.secret = 'a new one'
  await refused(keys.key(asha, 'files'), 'microsoft-app-refused')
  ms.secret = CLIENT.clientSecret
  assert.ok((await keys.key(asha, 'files')).token)
  ms.refresh.clear()
  w.clock.ms += ms.lastsMs
  await refused(keys.key(asha, 'files'), 'microsoft-connect-again')
  assert.deepEqual([(await page.view(asha)).state, (await row()).refresh], ['again', null])
  // What was turned on stays turned on, so that a coworker asks for a new sign-in and does not go to the other account.
  assert.deepEqual((await keys.use(asha)).parts, ['files'])
  await refused(keys.key(asha, 'files'), 'microsoft-connect-again')
  await signIn()
  assert.equal((await page.view(asha)).state, 'in')
})

test('signing out ends it at once, also in the middle of a renewal', { skip }, async () => {
  await signIn()
  must(await page.signOut(asha))
  await refused(keys.key(asha, 'files'), 'microsoft-not-connected')
  assert.deepEqual([(await row()).refresh, (await row()).access, (await row()).account], [null, null, null])
  await signIn()
  w.clock.ms += ms.lastsMs
  let go = (): void => {}
  ms.wait = new Promise((r) => { go = r })
  const calls = ms.tokenCalls.length
  const asked = refused(keys.key(asha, 'files'), 'microsoft-not-connected')
  while (ms.to('/token').length <= calls) await new Promise((r) => setTimeout(r, 5))
  must(await page.signOut(asha))
  go()
  await asked
  assert.equal((await row()).refresh, null, 'the new key does not bring it back')
})

test('turning it off for the firm signs everybody out, and only that firm', { skip }, async () => {
  must(await page.setFirm(zoya, true))
  await signIn(asha)
  await signIn(ravi, ['mail'], 'ravi@studio.example')
  await signIn(omar, ['files'], 'omar@build.example')
  assert.equal((await page.view(boss)).people, 2)
  must(await page.setFirm(boss, false))
  for (const p of [asha, ravi]) { await refused(keys.key(p, 'files'), 'microsoft-off'); assert.equal((await row(p)).refresh, null) }
  assert.ok((await keys.key(omar, 'files')).token)
  assert.deepEqual([(await keys.use(asha)).parts, (await keys.use(asha)).account], [['files'], null], 'what they chose stays, so nothing goes through Google unasked')
  must(await page.setFirm(boss, true))
  await refused(keys.key(asha, 'files'), 'microsoft-connect-again')
  assert.deepEqual([(await page.view(asha)).state, (await page.view(asha)).why], ['again', 'microsoft-connect-again'])
  must(await page.signOut(asha))
  assert.deepEqual([(await page.view(asha)).state, (await keys.use(asha)).parts], ['none', []])
})

test('fewer parts need no new sign-in; more than Microsoft agreed to do', { skip }, async () => {
  await signIn(asha, ['files', 'mail'])
  const was = (await keys.use(asha)).since!
  w.clock.ms += 1000
  must(await page.choose(asha, ['files']))
  await refused(keys.key(asha, 'mail'), 'microsoft-part-not-connected: mail')
  assert.deepEqual((await keys.use(asha)).parts, ['files'])
  assert.ok((await keys.use(asha)).since! > was, 'an older yes no longer counts')
  must(await page.choose(asha, ['mail']))
  assert.deepEqual(await page.choose(asha, ['calendar']), { ok: false, why: 'microsoft-no-part' })
  assert.deepEqual(await page.choose(asha, []), { ok: false, why: 'microsoft-no-part' })
  assert.deepEqual(await page.choose(ravi, ['files']), { ok: false, why: 'not-found' })
})

test('Microsoft gives less than was asked for: only whole parts count, and the person reads it', { skip }, async () => {
  ms.withheld = ['Mail.Send']
  await signIn(asha, ['files', 'mail'])
  const v = await page.view(asha)
  assert.deepEqual([v.parts, v.why], [['files'], 'microsoft-not-all-rights'])
  must(await page.signOut(asha))
  await signIn(asha, ['mail'])
  assert.deepEqual([(await page.view(asha)).state, (await page.view(asha)).why], ['none', 'microsoft-no-rights'])
})

test('a new sign-in that fails leaves the old one as it was', { skip }, async () => {
  await signIn(asha, ['files'])
  const back = ms.approve(await address(asha, ['files', 'mail']), MAIL)
  assert.ok((await keys.key(asha, 'files')).token)
  must(await page.cameBack(asha, back))
  ms.hit('/token', { status: 400, body: { error: 'invalid_grant' } })
  await keys.runOne()
  assert.ok((await keys.key(asha, 'files')).token)
  assert.deepEqual([(await page.view(asha)).state, (await page.view(asha)).why, (await page.view(asha)).parts], ['in', 'sign-in-refused', ['files']])
})

test('a broken line while the key is fetched is tried again, and then given up', { skip }, async () => {
  must(await page.cameBack(asha, ms.approve(await address(asha, ['files']), MAIL)))
  ms.hit('/token', 'away')
  assert.equal(await keys.runOne(), true)
  assert.equal(await keys.runOne(), false, 'not at once again')
  w.clock.ms += 6000
  await keys.runOne()
  assert.equal((await page.view(asha)).state, 'in')
  must(await page.cameBack(asha, ms.approve(await address(asha, ['files']), MAIL)))
  ms.hit('/token', 'away', undefined, 10)
  for (let i = 0; i < 6; i++) { await keys.runOne(); w.clock.ms += 61_000 }
  assert.equal((await page.view(asha)).why, 'sign-in-broken-off')
})

test('an odd answer with the keys is not taken', { skip }, async () => {
  for (const twist of [{ token_type: 'mac' }, { access_token: 'a b\r\nx-evil: 1' }, { access_token: undefined }]) {
    must(await page.cameBack(asha, ms.approve(await address(asha, ['files']), MAIL)))
    ms.hit('/token', { status: 200, body: { token_type: 'Bearer', expires_in: 3600, access_token: 'x', refresh_token: 'y', scope: `${GRAPH}/Files.ReadWrite.All ${GRAPH}/Sites.Read.All`, ...twist } })
    await keys.runOne()
    assert.equal((await row()).refresh, null)
  }
})

test('someone leaves: the admin reads it before, and the sign-in ends in the same moment', { skip }, async () => {
  await signIn(ravi, ['mail'], 'ravi@studio.example')
  const leavers = new Leavers({ db: w.db, now: w.now })
  const plan = must(await leavers.plan(boss, 'ravi'))
  assert.equal(plan.plan.microsoft, true)
  must(await leavers.leave(boss, 'ravi', { seen: plan.seen, senior: 'boss' }))
  await refused(keys.key(ravi, 'mail'), 'microsoft-not-connected')
  await signIn(asha)
  assert.equal(await keys.tidy(async (_q, _org, id) => id !== 'asha'), 1, 'and whoever simply stopped working here')
  await refused(keys.key(asha, 'files'), 'microsoft-not-connected')
})

test('a sign-in the worker is writing at this moment does not survive signing out, the firm switch or leaving', { skip }, async () => {
  const ends: Array<[string, () => Promise<unknown>]> = [
    ['signing out', () => page.signOut(asha)], ['the switch of the firm', () => page.setFirm(boss, false)], ['a person who leaves', () => w.db.tx((q) => endMicrosoft(q, asha.orgId, asha.userId, new Date(w.now())))],
  ]
  for (const [name, end] of ends) {
    must(await page.setFirm(boss, true))
    must(await page.cameBack(asha, ms.approve(await address(asha, ['files']), MAIL)))
    let [written, go] = [(): void => {}, (): void => {}]
    const [isWritten, mayGo] = [new Promise<void>((r) => { written = r }), new Promise<void>((r) => { go = r })]
    const worker = w.db.tx(async (q) => {
      await q(`UPDATE "CoworkerMicrosoft" SET "ask" = NULL, "refresh" = 'v1:new', "access" = 'v1:new', "parts" = '{files}', "granted" = '{files}' WHERE "organizationId" = $1 AND "userId" = $2`, asha.orgId, asha.userId)
      written()
      await mayGo
    })
    await isWritten
    const ending = end()
    await new Promise((r) => setTimeout(r, 200))
    go()
    await Promise.all([worker, ending])
    const r = await row()
    assert.deepEqual([r.refresh, r.access, r.parts], [null, null, name === 'the switch of the firm' ? ['files'] : []], name)
  }
})

test('an address that hides something is not shown as the account; opening the sign-in page alone changes nothing', { skip }, async () => {
  await address(asha, ['files'])
  assert.equal((await keys.use(asha)).since?.getTime(), 0, 'what waits for a yes still counts')
  await signIn(asha, ['files'], 'boss\u202e@studio.example')
  assert.deepEqual([(await page.view(asha)).state, (await page.view(asha)).account], ['in', null])
  await signIn(asha, ['files'], `${'x'.repeat(300)}@studio.example`)
  assert.equal((await page.view(asha)).account, null)
  // An admin over there can write any address into "mail". The name they sign in with is the account.
  ms.mailField = 'boss@bank.example'
  await signIn(asha)
  assert.equal((await page.view(asha)).account, MAIL)
})
