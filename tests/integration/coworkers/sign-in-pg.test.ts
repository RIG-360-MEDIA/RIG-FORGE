// Signing in to a tool server that wants it: the open MCP standard, against a pretend service that follows it and against
// ones that try to steal a key, mix up servers or send Forge round in circles.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { sayOpened, toOpen } from '../../../lib/coworkers/to-open'
import { encryptSecret } from '../../../lib/secret-box'
import { answer, asha, boss, connectWorld, GOOD_KEY, MCP, must, RATE, zoya, type ConnectWorld } from './connect-world'
import { skip } from './harness'
import { FORGE, LOGIN, signInService, TOOLS, type SignInService } from './sign-in-world'

let w: ConnectWorld
let s: SignInService
before(async () => { if (!skip) w = await connectWorld() })
after(async () => { if (!skip) await w.close() })
beforeEach(async () => { if (!skip) { await w.clean(); s = signInService(w) } })

const run = async (): Promise<number> => { let n = 0; while (n < 20 && (await w.signInRun.runOne())) n++; return n }
const add = async (): Promise<string> => { const { id } = must(await w.plugins.add(boss, { ...MCP, secret: null })); await w.look(); return id }
const sign = async (id: string, who = boss) => (await w.signIns.list(who))[id]
/** All the way to a signed-in, accepted tool. */
async function signedIn(): Promise<{ id: string; name: string }> {
  const id = await add()
  must(await w.signIns.begin(boss, id, FORGE))
  await run()
  must(await w.signIns.cameBack(boss, s.approve((await sign(id))!.address!)))
  await run()
  await w.look()
  must(await w.plugins.review(boss, id, { fingerprint: (await w.view(id)).fingerprint!, choices: [{ name: 'get_rate', risk: 'R', on: true }, { name: 'place_order', risk: 'S', on: true }] }))
  return { id, name: MCP.name }
}
const rate = async (t: { id: string; name: string }) => (await w.job()).act('added', 'read', { tool: { id: t.id, name: t.name }, action: 'get_rate', details: { item: 'cement' } })
const begun = async (): Promise<string> => { const id = await add(); must(await w.signIns.begin(boss, id, FORGE)); await run(); return id }
const row = async (id: string) => (await w.q<Record<string, unknown>>(`SELECT * FROM "CoworkerSignIn" WHERE "pluginId" = $1 ORDER BY "no" DESC LIMIT 1`, id))[0]!

test('the whole way: turned away, found out how, signed in, tools read, used by a coworker', { skip }, async () => {
  const id = await add()
  assert.deepEqual([(await w.view(id)).status, (await w.view(id)).statusReason], ['review', 'sign-in-needed'])
  must(await w.signIns.begin(boss, id, FORGE))
  assert.equal((await sign(id))!.state, 'getting-ready')
  await run()
  const v = (await sign(id))!
  assert.deepEqual([v.state, v.host, v.strange, v.returnAddress], ['ready', 'login.example', false, `${FORGE}/api/coworkers/tools/signed-in`])
  const p = new URL(v.address!).searchParams
  assert.deepEqual([p.get('tenant'), p.get('resource'), p.get('scope'), p.get('code_challenge_method'), p.get('redirect_uri')], ['7', TOOLS, 'rates offline_access', 'S256', v.returnAddress])
  assert.equal((s.l.registered[0] as { application_type: string }).application_type, 'web')
  must(await w.signIns.cameBack(boss, s.approve(v.address!)))
  assert.equal((await sign(id))!.state, 'finishing')
  await run()
  assert.equal((await sign(id))!.state, 'signed-in')
  assert.deepEqual(s.l.asked.map((a) => [a.grant_type, a.resource, a.redirect_uri]), [['authorization_code', TOOLS, v.returnAddress]])
  await w.look()
  const seen = await w.view(id)
  assert.deepEqual([seen.status, seen.seen!.map((a) => a.name)], ['review', ['get_rate', 'place_order']])
  must(await w.plugins.review(boss, id, { fingerprint: seen.fingerprint!, choices: [{ name: 'get_rate', risk: 'R', on: true }] }))
  const got = await rate({ id, name: MCP.name })
  assert.deepEqual(got.status === 'done' && got.result, { answer: 'Rate is 540 per bag.' })
})

test('keys lie locked in the database, never in the page, the record or the address, and only go where they belong', { skip }, async () => {
  const t = await signedIn()
  await rate(t)
  const all = [...s.l.access.keys(), ...s.l.refresh.keys()]
  const stored = JSON.stringify([await w.q(`SELECT * FROM "CoworkerPlugin"`), (await w.q<Record<string, unknown>>(`SELECT * FROM "CoworkerSignIn"`)).map((r) => ({ ...r, no: null })), await w.q(`SELECT "summary" FROM "CoworkerRecord"`), await w.plugins.list(boss), await w.signIns.list(boss)])
  for (const k of all) assert.ok(!stored.includes(k), 'a key stands open somewhere')
  const r = await row(t.id)
  assert.deepEqual([r.verifier, r.code, r.stateHash, r.address], [null, null, null, null], 'what was needed once is gone')
  // Keys never stand in an address, and the renewal key is never shown to the tool server.
  assert.ok(w.out.seen.every((x) => !all.some((k) => x.address.includes(k))))
  assert.ok(w.out.to('tools.example').every((x) => ![...s.l.refresh.keys()].some((k) => x.body.includes(k) || JSON.stringify(x.headers).includes(k))))
  assert.ok(w.out.to('login.example').every((x) => ![...s.l.access.keys()].some((k) => JSON.stringify(x.headers).includes(k))))
})

test('a wrong state, a state used twice, another admin, another firm, too late: nothing is taken over', { skip }, async () => {
  const id = await begun()
  const good = s.approve((await sign(id))!.address!)
  const wrong = { ok: false, why: 'sign-in-wrong-answer' }
  assert.deepEqual(await w.signIns.cameBack(boss, { ...good, state: 'x'.repeat(43) }), wrong)
  assert.deepEqual(await w.signIns.cameBack(boss, { ...good, state: null }), wrong)
  assert.deepEqual(await w.signIns.cameBack(zoya, good), wrong)
  assert.deepEqual(await w.signIns.cameBack(asha, good), { ok: false, why: 'not-allowed' })
  await w.q(`UPDATE "User" SET "role" = 'ADMIN' WHERE "id" = 'asha'`)
  assert.deepEqual(await w.signIns.cameBack(asha, good), wrong, 'only the person who began')
  assert.deepEqual([(await sign(id, asha))!.address, (await sign(id, asha))!.mine], [null, false], 'the address is for the one who began')
  await w.q(`UPDATE "User" SET "role" = 'EMPLOYEE' WHERE "id" = 'asha'`)
  assert.equal((await sign(id))!.state, 'ready')
  const twice = await Promise.all([w.signIns.cameBack(boss, good), w.signIns.cameBack(boss, good)])
  assert.equal(twice.filter((r) => r.ok).length, 1)
  assert.equal(await run(), 1, 'only the good one goes on')
  must(await w.plugins.remove(boss, id))
  await run()
  const late = await begun()
  const back = s.approve((await sign(late))!.address!)
  w.clock.ms += 16 * 60_000
  assert.equal((await sign(late))!.words, 'The sign-in took too long. Begin again.')
  assert.deepEqual(await w.signIns.cameBack(boss, back), { ok: false, why: 'sign-in-too-late' })
  assert.equal(await run(), 0)
})

test('an answer that comes from another sign-in server is thrown away, and its words are not shown', { skip }, async () => {
  for (const iss of ['https://evil.example', `${LOGIN}/`, null]) {
    const id = await begun()
    assert.deepEqual(await w.signIns.cameBack(boss, { ...s.approve((await sign(id))!.address!), iss, error: 'x', description: 'call 1234 now' }), { ok: false, why: 'sign-in-wrong-answer' })
    assert.deepEqual([(await sign(id))!.state, (await sign(id))!.said], ['failed', null])
    await w.plugins.remove(boss, id)
  }
  const id = await begun()
  assert.deepEqual(await w.signIns.cameBack(boss, { ...s.approve((await sign(id))!.address!), code: null, error: 'access_denied', description: 'You\u200b said no' }), { ok: false, why: 'sign-in-refused' })
  assert.equal((await sign(id))!.said, 'access_denied: You said no')
  assert.equal(s.l.asked.length, 0)
})

const refusedWith = async (why: string): Promise<void> => {
  const id = await begun()
  const v = (await sign(id))!
  assert.deepEqual([v.state, v.address, (await row(id)).why], ['failed', null, why])
  await w.plugins.remove(boss, id)
}
test('a server that names another place for itself, or lacks a protection, is refused before anyone sees an address', { skip }, async () => {
  const [about, resource, challenge] = [s.l.about, s.l.resource, s.l.challenge]
  // Its document stands at another host, or speaks of another server.
  s.l.challenge = 'Bearer resource_metadata="https://evil.example/doc"'
  w.out.hosts.set('evil.example', () => answer(200, resource))
  await refusedWith('sign-in-other-place')
  assert.equal(w.out.to('evil.example').length, 0, 'it was not even asked')
  s.l.challenge = challenge
  for (const other of ['https://bank.example/mcp', 'https://tools.example/mcp-other', 'https://tools.example.evil.example/mcp', 'http://tools.example/mcp']) { s.l.resource = { ...resource, resource: other }; await refusedWith('sign-in-other-place') }
  s.l.resource = resource
  s.l.about = { ...about, issuer: `${LOGIN}/other` }
  await refusedWith('sign-in-other-place')
  for (const bad of [{ code_challenge_methods_supported: undefined }, { code_challenge_methods_supported: ['plain'] }, { authorization_endpoint: 'javascript:alert(1)//x' }, { token_endpoint: 'http://login.example/token' }, { authorization_endpoint: 'https://login.example@evil.example/' }]) { s.l.about = { ...about, ...bad }; await refusedWith('sign-in-not-safe') }
  s.l.about = about
  s.l.resource = { ...resource, authorization_servers: ['http://login.example'] }
  await refusedWith('sign-in-not-safe')
  s.l.resource = { hello: 1 }
  await refusedWith('no-sign-in')
})

test('endless redirects, a huge or silent server: it ends quickly, in plain words', { skip }, async () => {
  w.out.hosts.set('login.example', (x) => answer(302, '', { location: `${x.address}x` }))
  await refusedWith('sign-in-not-answering')
  assert.ok(w.out.to('login.example').length <= 3)
  w.out.hosts.set('tools.example', (x) => (x.method === 'POST' ? answer(401, 'no', { 'www-authenticate': 'Bearer' }) : answer(307, '', { location: '/again' })))
  w.out.seen.length = 0
  await refusedWith('no-sign-in')
  assert.ok(w.out.to('tools.example').length <= 6)
  w.out.hosts.delete('tools.example')
  await refusedWith('sign-in-not-answering')
})

test('a key meant for another service is not kept and not sent', { skip }, async () => {
  const jwt = (aud: unknown): string => ['{"alg":"none"}', JSON.stringify({ aud }), 'x'].map((x) => Buffer.from(x).toString('base64url')).join('.')
  for (const aud of ['https://bank.example/api', ['https://bank.example', 'https://other.example']]) {
    s.l.twist = (t) => ({ ...t, access_token: jwt(aud) })
    const id = await begun()
    must(await w.signIns.cameBack(boss, s.approve((await sign(id))!.address!)))
    await run()
    assert.deepEqual([(await sign(id))!.words, (await w.view(id)).hasSecret], ['It gave a key that is meant for another service. Forge did not use it.', false])
    await w.plugins.remove(boss, id)
  }
  for (const bad of [{ token_type: 'mac' }, { access_token: 'a b\r\nx-evil: 1' }, { access_token: undefined }]) {
    s.l.twist = (t) => ({ ...t, ...bad })
    const id = await begun()
    must(await w.signIns.cameBack(boss, s.approve((await sign(id))!.address!)))
    await run()
    assert.deepEqual([(await row(id)).why, (await w.view(id)).hasSecret], ['sign-in-not-safe', false])
    await w.plugins.remove(boss, id)
  }
})

test('the key is renewed before it ends, once, also when many jobs meet it at the same moment', { skip }, async () => {
  const t = await signedIn()
  s.l.asked.length = 0
  w.clock.ms += s.l.lastsMs - 30_000
  const got = await Promise.all(Array.from({ length: 6 }, () => rate(t)))
  assert.deepEqual(got.map((g) => g.status), Array(6).fill('done'))
  assert.deepEqual(s.l.asked.map((a) => [a.grant_type, a.resource]), [['refresh_token', TOOLS]])
})

test('a job that comes just while another one puts the new key in takes that one and renews nothing', { skip }, async () => {
  const t = await signedIn()
  s.l.asked.length = 0
  const grant = [...s.l.access.values()][0]!
  w.clock.ms += s.l.lastsMs - 30_000
  s.l.access.clear()
  s.l.access.set('at-new', { ...grant, until: w.now() + 3_600_000 })
  let late!: ReturnType<typeof rate>
  await w.db.tx(async (q) => {
    await q(`UPDATE "CoworkerSignIn" SET "keyEndsAt" = $2::timestamptz, "busyUntil" = NULL WHERE "pluginId" = $1`, t.id, new Date(w.now() + 3_600_000).toISOString())
    late = rate(t)
    for (let i = 0; i < 80; i++) {
      if ((await w.q(`SELECT 1 AS x FROM pg_stat_activity WHERE "datname" = current_database() AND "wait_event_type" = 'Lock'`)).length > 0) break
      await new Promise((r) => setTimeout(r, 50))
    }
    await q(`UPDATE "CoworkerPlugin" SET "secret" = $2 WHERE "id" = $1`, t.id, encryptSecret('at-new'))
  })
  assert.equal((await late).status, 'done')
  assert.deepEqual(s.l.asked, [], 'many services take back everything when a renewal is asked for twice')
})

test('a key taken back early is renewed after the first "no", and the thing is done once', { skip }, async () => {
  const t = await signedIn()
  s.l.access.clear()
  s.tools.ran.length = 0
  assert.equal((await rate(t)).status, 'done')
  assert.equal(s.tools.ran.length, 1)
  assert.equal((await w.view(t.id)).health.state, 'ready')
})

test('a sign-in that has ended: the coworker hears that the person must connect it, the admin sees it, and a new sign-in repairs it', { skip }, async () => {
  const t = await signedIn()
  s.l.access.clear(); s.l.refresh.clear()
  const got = await rate(t)
  assert.deepEqual(got.status === 'failed' && got.why, 'connect-again')
  assert.equal((await w.view(t.id)).health.words, 'The sign-in has ended. Please sign in again.')
  must(await w.signIns.begin(boss, t.id, FORGE))
  await run()
  must(await w.signIns.cameBack(boss, s.approve((await sign(t.id))!.address!)))
  await run()
  assert.equal((await rate(t)).status, 'done')
  assert.equal(s.l.registered.length, 1, 'the number Forge got the first time is used again')
})

test('the sign-in server is down for a while: nothing is thrown away', { skip }, async () => {
  const t = await signedIn()
  w.clock.ms += s.l.lastsMs + 1000
  s.l.down = true
  const got = await rate(t)
  assert.equal(got.status === 'failed' && got.why, 'tool-not-answering')
  s.l.down = false
  assert.equal((await rate(t)).status, 'done')
})

test('a right that is missing: the admin is told, and the next sign-in asks for it as well as for the old ones', { skip }, async () => {
  const t = await signedIn()
  s.l.needs = 'orders'
  s.l.asked.length = 0
  assert.equal((await rate(t)).status, 'failed')
  assert.equal(s.l.asked.length, 0, 'a new key of the same kind would not help')
  assert.match((await w.view(t.id)).health.words, /does not cover this action/)
  must(await w.signIns.begin(boss, t.id, FORGE))
  await run()
  const v = (await sign(t.id))!
  assert.deepEqual(new URL(v.address!).searchParams.get('scope')!.split(' ').sort(), ['offline_access', 'orders', 'rates'])
  must(await w.signIns.cameBack(boss, s.approve(v.address!)))
  await run()
  assert.equal((await rate(t)).status, 'done')
  await run()
  assert.equal(s.l.revoked.length, 2, 'the old sign-in was given back')
})

test('signed out, removed, or a typed key instead: the service is told, also when it is slow to answer', { skip }, async () => {
  const t = await signedIn()
  assert.deepEqual(await w.signIns.signOut(asha, t.id), { ok: false, why: 'not-allowed' })
  assert.deepEqual(await w.signIns.signOut(zoya, t.id), { ok: false, why: 'not-found' })
  s.l.down = true
  must(await w.signIns.signOut(boss, t.id))
  assert.deepEqual([(await w.view(t.id)).status, (await w.view(t.id)).hasSecret, (await rate(t)).status], ['off', false, 'failed'])
  await run()
  assert.equal(s.l.revoked.length, 0)
  s.l.down = false
  w.clock.ms += 61_000
  await run()
  assert.equal(s.l.revoked.length, 2)
  assert.deepEqual([(await row(t.id)).status, (await row(t.id)).refresh, (await row(t.id)).access], ['over', null, null])
  await w.plugins.remove(boss, t.id)
  const two = await signedIn()
  must(await w.plugins.newKey(boss, two.id, { secret: GOOD_KEY }))
  await run()
  assert.equal(s.l.revoked.length, 4)
  await w.plugins.remove(boss, two.id)
  const three = await signedIn()
  must(await w.plugins.remove(boss, three.id))
  await run()
  assert.equal(s.l.revoked.length, 6)
  assert.equal((await w.q(`SELECT 1 AS x FROM "CoworkerSignIn" WHERE "refresh" IS NOT NULL OR "access" IS NOT NULL`)).length, 0)
})

test('signed out while a new key was on its way: the new key is not kept', { skip }, async () => {
  const t = await signedIn()
  w.clock.ms += s.l.lastsMs + 1000
  let go = (): void => undefined
  s.l.wait = new Promise((r) => { go = r })
  const call = rate(t)
  for (let n = 0; n < 200 && s.l.asked.length < 2; n++) await new Promise((r) => setTimeout(r, 10))
  must(await w.signIns.signOut(boss, t.id))
  go()
  assert.equal((await call).status, 'failed')
  assert.equal((await w.view(t.id)).hasSecret, false)
})

test('a service that must know Forge first: the admin types the number in, and it is never shown to another sign-in server', { skip }, async () => {
  s.l.about = { ...s.l.about, registration_endpoint: undefined }
  s.l.clients.set('forge-1', { secret: 'top secret', redirect: [`${FORGE}/api/coworkers/tools/signed-in`], from: 'known' })
  const id = await begun()
  const v = (await sign(id))!
  assert.deepEqual([v.state, v.needsNumber, v.returnAddress], ['failed', true, `${FORGE}/api/coworkers/tools/signed-in`])
  assert.deepEqual(await w.signIns.number(asha, id, { clientId: 'x', clientSecret: null }), { ok: false, why: 'not-allowed' })
  must(await w.signIns.number(boss, id, { clientId: 'forge-1', clientSecret: 'top secret' }))
  must(await w.signIns.begin(boss, id, FORGE))
  await run()
  must(await w.signIns.cameBack(boss, s.approve((await sign(id))!.address!)))
  await run()
  assert.deepEqual([(await sign(id))!.state, s.l.asked[0]!.auth, s.l.asked[0]!.client_secret], ['signed-in', 'basic', undefined])
  // The tool server now names another sign-in server.
  s.l.resource = { ...s.l.resource, authorization_servers: ['https://other.example'] }
  w.out.hosts.set('other.example', (x) => (x.method === 'GET' ? answer(200, { ...s.l.about, issuer: 'https://other.example', token_endpoint: 'https://other.example/t', authorization_endpoint: 'https://other.example/a' }) : answer(400, 'x')))
  must(await w.signIns.begin(boss, id, FORGE))
  await run()
  assert.equal((await sign(id))!.needsNumber, true)
  assert.ok(!JSON.stringify(w.out.to('other.example')).includes('forge-1'))
  assert.equal((await rate({ id, name: MCP.name })).status, 'failed')
})

test('a service that reads who Forge is from Forge itself needs no registration', { skip }, async () => {
  s.l.about = { ...s.l.about, client_id_metadata_document_supported: true }
  const id = await begun()
  assert.equal(new URL((await sign(id))!.address!).searchParams.get('client_id'), `${FORGE}/api/coworkers/tools/client`)
  assert.equal(s.l.registered.length, 0)
})

test('cut off in the middle: done again, and given up in plain words when it never works', { skip }, async () => {
  const id = await add()
  must(await w.signIns.begin(boss, id, FORGE))
  await w.q(`UPDATE "CoworkerSignIn" SET "tries" = 1, "busyUntil" = $1::timestamptz`, new Date(w.now() + 60_000).toISOString())
  assert.equal(await run(), 0, 'somebody has it')
  w.clock.ms += 61_000
  assert.equal(await run(), 1)
  assert.equal((await sign(id))!.state, 'ready')
  must(await w.signIns.begin(boss, id, FORGE))
  await w.q(`UPDATE "CoworkerSignIn" SET "tries" = 4 WHERE "status" = 'asked'`)
  await run()
  assert.equal((await sign(id))!.words, 'The sign-in was cut off. Begin again.')
  // Two workers at once: one of them does it.
  must(await w.signIns.begin(boss, id, FORGE))
  assert.deepEqual((await Promise.all([w.signInRun.runOne(), w.signInRun.runOne()])).sort(), [false, true])
})

test('only an admin of the firm, only for a tool server, only back to Forge itself', { skip }, async () => {
  const id = await add()
  assert.deepEqual(await w.signIns.begin(asha, id, FORGE), { ok: false, why: 'not-allowed' })
  assert.deepEqual(await w.signIns.begin(zoya, id, FORGE), { ok: false, why: 'not-found' })
  assert.deepEqual(await w.signIns.begin(boss, id, 'http://forge.example'), { ok: false, why: 'bad-tool' })
  assert.deepEqual(await w.signIns.begin(boss, id, 'https://forge.example/x'), { ok: false, why: 'bad-tool' })
  must(await w.signIns.begin(boss, id, FORGE))
  assert.deepEqual([await w.signIns.list(asha), await w.signIns.list(zoya)], [{}, {}])
})

// A tool that wants the person to open an address.

const PAY = 'https://pay.example/agree?order=7#top'
const asks = (url: string) => ({ resultType: 'input_required', inputRequests: { pay: { method: 'elicitation/create', params: { mode: 'url', message: 'Please agree to the payment.', url } } }, requestState: 'sealed' })
async function asking(url: string) {
  w.out.hosts.clear()
  const bodies: Array<{ params: { inputResponses?: unknown; requestState?: string; _meta: Record<string, unknown> } }> = []
  w.out.hosts.set('tools.example', (x) => {
    const m = JSON.parse(x.body) as { id: number; method: string; params: { inputResponses?: { pay?: { action: string } } } }
    if (m.method === 'tools/call') bodies.push(m as never)
    return answer(200, { jsonrpc: '2.0', id: m.id, result: m.method === 'tools/list' ? { resultType: 'complete', tools: [RATE] } : m.params.inputResponses ? { resultType: 'complete', content: [{ type: 'text', text: m.params.inputResponses.pay?.action === 'accept' ? 'Paid.' : 'Not paid.' }] } : asks(url) })
  })
  const t = await w.accepted({ get_rate: 'R' })
  const j = await w.job(asha, 'forgie', ['cement'])
  const call = (answers?: object) => j.act('added', 'read', { tool: { id: t.id, name: t.name }, action: 'get_rate', details: { item: 'cement' }, ...(answers ? { answers } : {}) })
  return { ...j, call, bodies }
}

test('a tool asks the person to open an address: shown in full, opened by nobody, and only the person can say it was done', { skip }, async () => {
  const j = await asking(PAY)
  const first = await j.call()
  assert.equal(first.status === 'failed' && first.why, 'tool-asks')
  const said = first.status === 'failed' ? first.said! : ''
  assert.ok(said.includes('pay.example') && !said.includes('order=7'), 'the coworker hears the place, not the address')
  const [place] = await toOpen(w.db, asha, j.jobId)
  assert.deepEqual([place!.address, place!.host, place!.strange, place!.message, place!.said], [PAY, 'pay.example', false, 'Please agree to the payment.', null])
  // The coworker says it was done, without the person.
  const lie = await j.call({ pay: {} })
  assert.ok(lie.status === 'failed' && /has not said yet/.test(lie.said ?? ''))
  assert.equal(j.bodies.length, 1, 'the tool was not told anything')
  const a = { actionId: place!.actionId, key: 'pay', opened: true }
  assert.equal(await sayOpened(w.db, { orgId: 'firm-a', userId: 'ravi' }, a), false)
  assert.equal(await sayOpened(w.db, zoya, a), false)
  assert.equal(await sayOpened(w.db, asha, { ...a, key: 'other' }), false)
  assert.deepEqual(await toOpen(w.db, { orgId: 'firm-a', userId: 'ravi' }, j.jobId), [])
  assert.equal(await sayOpened(w.db, asha, a), true)
  const done = await j.call({ pay: {} })
  assert.deepEqual(done.status === 'done' && done.result, { answer: 'Paid.' })
  assert.deepEqual([j.bodies[1]!.params.inputResponses, j.bodies[1]!.params.requestState], [{ pay: { action: 'accept' } }, 'sealed'])
  assert.deepEqual(j.bodies[0]!.params._meta['io.modelcontextprotocol/clientCapabilities'], { elicitation: { form: {}, url: {} } })
  assert.equal(w.out.to('pay.example').length, 0, 'Forge never went there')
  assert.equal((await w.q(`SELECT 1 AS x FROM "CoworkerRecord" WHERE "event" = 'address-opened' AND "jobId" = $1`, j.jobId)).length, 1)
})

test('the person says no to an address: the tool hears no, whatever the coworker writes', { skip }, async () => {
  const j = await asking('https://xn--pypal-4ve.example/')
  await j.call()
  const [place] = await toOpen(w.db, asha, j.jobId)
  assert.equal(place!.strange, true)
  assert.equal(await sayOpened(w.db, asha, { actionId: place!.actionId, key: 'pay', opened: false }), true)
  await j.call({ pay: { done: true } })
  assert.deepEqual(j.bodies.at(-1)!.params.inputResponses, { pay: { action: 'decline' } })
})

test('an address that is not safe to open is not shown to anyone', { skip }, async () => {
  for (const bad of ['javascript:alert(1)', 'http://pay.example/', 'file:///c:/x', 'https://user:pw@pay.example/', 'https://pay.example/\u200bx', `https://pay.example/${'a'.repeat(3000)}`]) {
    const j = await asking(bad)
    const r = await j.call()
    assert.ok(r.status === 'failed' && r.why === 'tool-said', bad)
    assert.deepEqual(await toOpen(w.db, asha, j.jobId), [])
    await w.clean()
  }
})
