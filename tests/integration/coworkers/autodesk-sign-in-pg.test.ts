// A person's own sign-in at Autodesk: begun, fetched, kept locked, renewed by one at a time, and ended at once.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { AutodeskKeys } from '../../../lib/coworkers/autodesk-keys'
import { autodeskApp, AutodeskSignIns } from '../../../lib/coworkers/autodesk-sign-in'
import { NotDoneError } from '../../../lib/coworkers/tools'
import { API, APP, asha, autodeskWorld, boss, FORGE, must, ravi, zoya, type AutodeskWorld } from './autodesk-world'
import { answer } from './connect-world'
import { skip } from './harness'

let w: AutodeskWorld
before(async () => { if (!skip) w = await autodeskWorld() })
after(async () => { if (!skip) await w.close() })
beforeEach(async () => { if (!skip) await w.clean() })

const HOUR = 60 * 60_000
const row = async (who = asha) => (await w.q<Record<string, unknown>>(`SELECT * FROM "CoworkerAutodeskSignIn" WHERE "organizationId" = $1 AND "userId" = $2 ORDER BY "no" DESC LIMIT 1`, who.orgId, who.userId))[0]
const no = async (p: Promise<unknown>, why: string): Promise<void> => { await assert.rejects(p, (e: unknown) => e instanceof NotDoneError && e.message === why, why) }
const begin = async (who = asha, comments = false): Promise<string> => { must(await w.page.turn(who.orgId === 'firm-a' ? boss : zoya, true)); return (must(await w.page.begin(who, { comments }, FORGE)) as { address: string }).address }

test('off until an admin turns it on, and plainly "not set up" without a number of Forge at Autodesk', { skip }, async () => {
  assert.deepEqual(await w.page.begin(asha, { comments: false }, FORGE), { ok: false, why: 'autodesk-off' })
  await no(w.held.keyFor(asha), 'autodesk-off')
  assert.deepEqual(await w.page.turn(asha, true), { ok: false, why: 'not-allowed' })
  const bare = new AutodeskSignIns({ db: w.db, clientId: null, now: w.now })
  assert.deepEqual(await bare.turn(boss, true), { ok: false, why: 'autodesk-not-set-up' })
  assert.deepEqual([(await bare.look(boss)).setUp, (await bare.look(boss)).on], [false, false])
  must(await w.page.turn(boss, true))
  assert.deepEqual(await bare.begin(asha, { comments: false }, FORGE), { ok: false, why: 'autodesk-not-set-up' })
  await no(new AutodeskKeys({ db: w.db, fetcher: w.out.fetch, app: null }).keyFor(asha), 'autodesk-not-set-up')
  await no(w.held.keyFor(asha), 'autodesk-not-connected')
  assert.equal((await w.page.look(zoya)).on, false, 'another firm has its own switch')
  assert.equal(w.out.seen.length, 0)
})

test('the number and the secret come together or not at all', () => {
  assert.deepEqual(autodeskApp({ APS_CLIENT_ID: 'a', APS_CLIENT_SECRET: 'b' }), { clientId: 'a', clientSecret: 'b' })
  for (const env of [{}, { APS_CLIENT_ID: 'a' }, { APS_CLIENT_SECRET: 'b' }, { APS_CLIENT_ID: 'a:b', APS_CLIENT_SECRET: 'c' }, { APS_CLIENT_ID: 'a', APS_CLIENT_SECRET: 'b c' }]) assert.equal(autodeskApp(env), null, JSON.stringify(env))
})

test('the whole way, with the smallest rights and a code challenge', { skip }, async () => {
  const address = await begin()
  const p = new URL(address).searchParams
  assert.deepEqual([p.get('scope'), p.get('response_type'), p.get('code_challenge_method'), p.get('redirect_uri')], ['openid email data:read', 'code', 'S256', `${FORGE}/api/coworkers/autodesk/signed-in`])
  assert.ok((p.get('state') ?? '').length >= 40 && (p.get('code_challenge') ?? '').length === 43)
  assert.equal((await w.page.look(asha)).state, 'none')
  must(await w.page.cameBack(asha, w.far.approve(address, 'asha')))
  assert.equal((await w.page.look(asha)).state, 'finishing')
  await w.run()
  const v = await w.page.look(asha)
  assert.deepEqual([v.state, v.comments], ['signed-in', false])
  assert.deepEqual(w.far.asked.map((a) => a.grant_type), ['authorization_code'])
  assert.equal((await w.held.keyFor(asha)).comments, false)
  assert.equal(new URL(await begin(ravi, true)).searchParams.get('scope'), 'openid email data:read data:write')
})

test('keys and codes lie locked, and stand in no record, view or address', { skip }, async () => {
  const address = await begin()
  const back = w.far.approve(address, 'asha')
  must(await w.page.cameBack(asha, back))
  const text = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (typeof x === 'bigint' ? String(x) : x))
  const waiting = text(await row())
  assert.ok(!waiting.includes(back.code) && !waiting.includes(back.state))
  await w.run()
  const [key, g] = [...w.far.grants][0]!
  const [all, record] = [text(await row()), text(await w.q(`SELECT "summary","event" FROM "CoworkerRecord"`))]
  for (const secret of [key, g.refresh, APP.clientSecret, back.code]) for (const place of [all, record, JSON.stringify(await w.page.look(asha)), address]) assert.ok(!place.includes(secret))
  assert.match(String((await row())!.access), /^v1:/)
  assert.deepEqual([(await row())!.code, (await row())!.verifier, (await row())!.stateHash], [null, null, null])
  assert.ok(w.out.seen.every((s) => s.host === API))
})

test('nobody else gets the sign-in: not a colleague, not the admin, not another firm, not with the row moved over', { skip }, async () => {
  await w.connect(asha)
  must(await w.page.turn(zoya, true))
  for (const who of [ravi, boss, zoya]) { await no(w.held.keyFor(who), 'autodesk-not-connected'); assert.equal((await w.page.look(who)).state, 'none') }
  await w.q(`UPDATE "CoworkerAutodeskSignIn" SET "userId" = 'ravi'`)
  await no(w.held.keyFor(ravi), 'autodesk-connect-again')
  await w.q(`UPDATE "CoworkerAutodeskSignIn" SET "userId" = 'zoya', "organizationId" = 'firm-b'`)
  await no(w.held.keyFor(zoya), 'autodesk-connect-again')
})

test('an answer counts once, only for the person who began, and only in time', { skip }, async () => {
  const back = w.far.approve(await begin(), 'asha')
  for (const who of [ravi, zoya]) assert.deepEqual(await w.page.cameBack(who, back), { ok: false, why: 'autodesk-wrong-answer' })
  assert.deepEqual(await w.page.cameBack(asha, { ...back, state: 'made-up' }), { ok: false, why: 'autodesk-wrong-answer' })
  must(await w.page.cameBack(asha, back))
  assert.deepEqual(await w.page.cameBack(asha, back), { ok: false, why: 'autodesk-wrong-answer' })
  const late = w.far.approve(await begin(ravi), 'ravi')
  w.clock.ms += 16 * 60_000
  assert.deepEqual(await w.page.cameBack(ravi, late), { ok: false, why: 'autodesk-too-late' })
  assert.equal((await w.page.look(ravi)).state, 'failed')
})

test('Autodesk says no, its words come without hidden letters, and nothing stays behind', { skip }, async () => {
  const { state } = w.far.approve(await begin(), 'asha')
  assert.deepEqual(await w.page.cameBack(asha, { state, code: null, error: 'access_denied', description: 'The user\u202e said no' }), { ok: false, why: 'autodesk-refused' })
  const v = await w.page.look(asha)
  assert.equal(v.said?.startsWith('access_denied: The user') && !v.said.includes('\u202e'), true)
  assert.equal(await w.run(), 0)
})

test('a code that does not fit its challenge gives no key', { skip }, async () => {
  const back = w.far.approve(await begin(), 'asha')
  w.far.codes.get(back.code)!.challenge = 'another'
  must(await w.page.cameBack(asha, back))
  await w.run()
  assert.equal((await w.page.look(asha)).state, 'failed')
  assert.equal(w.far.grants.size, 0)
})

test('two workers that need a new key at once renew it once, and both get it', { skip }, async () => {
  await w.connect(asha)
  const first = await w.held.keyFor(asha)
  w.clock.ms += HOUR
  const other = new AutodeskKeys({ db: w.db, fetcher: w.out.fetch, app: APP, now: w.now, pauseMs: 10 })
  const got = await Promise.all([w.held.keyFor(asha), other.keyFor(asha), w.held.keyFor(asha), other.keyFor(asha)])
  assert.equal(new Set(got.map((g) => g.key)).size, 1)
  assert.notEqual(got[0]!.key, first.key)
  assert.equal(w.far.asked.filter((a) => a.grant_type === 'refresh_token').length, 1)
  // A key that was turned away by both is also renewed once only.
  const again = await Promise.all([w.held.keyFor(asha, got[0]), other.keyFor(asha, got[1])])
  assert.equal(new Set(again.map((g) => g.key)).size, 1)
  assert.equal(w.far.asked.filter((a) => a.grant_type === 'refresh_token').length, 2)
  // And the new renewal key was kept: the old one would be refused now.
  w.clock.ms += HOUR
  assert.notEqual((await w.held.keyFor(asha)).key, again[0]!.key)
})

test('a renewal key that was used before ends the sign-in, and says to connect again', { skip }, async () => {
  await w.connect(asha)
  w.far.usedRefresh.add([...w.far.grants.values()][0]!.refresh)
  w.clock.ms += HOUR
  await no(w.held.keyFor(asha), 'autodesk-connect-again')
  assert.deepEqual([(await row())!.status, (await row())!.access, (await row())!.refresh], ['over', null, null])
  await no(w.held.keyFor(asha), 'autodesk-connect-again')
  assert.match((await w.page.look(asha)).words, /connect again/)
})

test('when Autodesk is away, or Forge itself is refused, nobody is signed out', { skip }, async () => {
  await w.connect(asha)
  w.clock.ms += HOUR
  for (const [reply, why] of [[() => answer(503, 'no'), 'autodesk-not-answering'], [() => { throw new Error('line lost') }, 'autodesk-not-answering'], [() => answer(429, {}, { 'retry-after': '9' }), 'autodesk-not-answering'], [() => answer(401, { error: 'invalid_client' }), 'autodesk-app-refused']] as const) {
    w.far.trouble = [{ at: /token/, reply, times: 1 }]
    await no(w.held.keyFor(asha), why)
    assert.equal((await row())!.status, 'in')
  }
  assert.ok((await w.held.keyFor(asha)).key)
})

test('signing out ends it at once, also in the middle of a renewal, and Autodesk hears it', { skip }, async () => {
  await w.connect(asha)
  const [key, g] = [...w.far.grants][0]!
  must(await w.page.signOut(asha))
  await no(w.held.keyFor(asha), 'autodesk-not-connected')
  assert.equal((await w.page.look(asha)).state, 'none')
  await w.run()
  assert.deepEqual(w.far.revoked, [g.refresh, key])
  assert.equal(await row(), undefined, 'the keys are gone, not only marked')
  assert.deepEqual(await w.page.signOut(asha), { ok: false, why: 'not-found' })

  await w.connect(asha)
  w.clock.ms += HOUR
  const token = w.far.reply
  w.out.hosts.set(API, async (s) => { const r = await token(s); if (s.path.endsWith('/token')) must(await w.page.signOut(asha)); return r })
  await no(w.held.keyFor(asha), 'autodesk-not-connected')
  assert.ok([...w.far.grants.values()].at(-1)!.dead, 'the new pair is given back too')
})

test('signing out while the first key is on its way keeps nothing', { skip }, async () => {
  must(await w.page.cameBack(asha, w.far.approve(await begin(), 'asha')))
  w.out.hosts.set(API, async (s) => { const r = await w.far.reply(s); if (s.path.endsWith('/token')) must(await w.page.signOut(asha)); return r })
  await w.run()
  assert.equal((await w.page.look(asha)).state, 'none')
  assert.ok([...w.far.grants.values()].every((g) => g.dead))
})

test('when Autodesk cannot be told, the keys are thrown away all the same after a few tries', { skip }, async () => {
  await w.connect(asha)
  must(await w.page.signOut(asha))
  w.far.trouble = [{ at: /revoke/, reply: () => answer(500, ''), times: 99 }]
  for (let i = 0; i < 6; i++) { await w.run(); w.clock.ms += 61_000 }
  assert.equal(await row(), undefined)
})

test('the switch of the firm ends every sign-in of that firm, and only of that firm', { skip }, async () => {
  await w.connect(asha); await w.connect(ravi); await w.connect(zoya)
  must(await w.page.turn(boss, false))
  await no(w.held.keyFor(asha), 'autodesk-off')
  await w.run()
  assert.deepEqual((await w.q<{ userId: string }>(`SELECT "userId" FROM "CoworkerAutodeskSignIn"`)).map((r) => r.userId), ['zoya'])
  assert.ok((await w.held.keyFor(zoya)).key)
  assert.deepEqual((await w.q<{ event: string }>(`SELECT "event" FROM "CoworkerRecord" WHERE "organizationId" = 'firm-a' ORDER BY "seq" DESC LIMIT 1`)).map((r) => r.event), ['autodesk-off'])
})

test('connecting again keeps the old sign-in until the new one is good', { skip }, async () => {
  await w.connect(asha)
  const old = await w.held.keyFor(asha)
  const address = await begin(asha, true)
  assert.equal((await w.held.keyFor(asha)).key, old.key)
  must(await w.page.cameBack(asha, w.far.approve(address, 'asha')))
  await w.run()
  const now = await w.held.keyFor(asha)
  assert.deepEqual([now.comments, now.key === old.key, w.far.revoked.includes(old.key)], [true, false, true])
})

test('a sign-in nobody used for 15 days shows as ended, and one nobody came back from is tidied away', { skip }, async () => {
  await w.connect(asha)
  await begin(ravi)
  w.clock.ms += 15 * 24 * HOUR + HOUR
  assert.equal((await w.page.look(asha)).state, 'failed')
  await w.held.clean()
  assert.equal(await row(ravi), undefined)
  assert.equal((await row(asha))!.status, 'in')
})
