// ST1.7: the link to a person's own computer, on a real Postgres. Copied, repeated, changed and cancelled keys are
// refused; a lost connection repeats nothing.
import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign, verify, type KeyObject } from 'node:crypto'
import { after, before, test } from 'node:test'

import { CommandSender, Link, requestText, type SignedRequest } from '../../../lib/coworkers/link'
import { NotDoneError, type ToolContext } from '../../../lib/coworkers/tools'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase() })
after(async () => { if (!skip) await t.close() })

const der = (k: KeyObject, type: 'spki' | 'pkcs8') => (k.export({ format: 'der', type } as never) as unknown as Buffer).toString('base64')
const pairOf = () => generateKeyPairSync('ec', { namedCurve: 'P-256' })
const worker = pairOf()

class Pc {
  readonly key = pairOf()
  id = ''
  n = 0
  session = ''
  constructor(readonly link: Link) {}
  req(path: string, body = '', over: Partial<SignedRequest> = {}): SignedRequest {
    const r = { computerId: this.id, counter: ++this.n, path, body }
    const signature = sign('sha256', Buffer.from(requestText(r)), { key: this.key.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64')
    return { ...r, signature, ...over }
  }
  async connect(code: string): Promise<boolean> {
    const p = await this.link.pair({ code, kind: 'chrome', name: 'Office PC', publicKey: der(this.key.publicKey, 'spki') })
    if (p.ok) this.id = p.computerId
    return p.ok
  }
  async hello(): Promise<boolean> {
    const h = await this.link.hello(this.req('hello'))
    if (h) this.session = h.session
    return h !== null
  }
  next = () => this.link.next(this.req('next'), this.session)
  known = (over: Partial<SignedRequest> = {}) => this.link.known({ ...this.req('why'), ...over })
  done = (id: string, status: 'done' | 'failed' | 'unsure' = 'done', result: unknown = { ok: 1 }) => this.link.result(this.req('result'), this.session, id, { status, result })
}
function world(org = `f${randomUUID().slice(0, 8)}`) {
  const clock = { ms: Date.parse('2026-12-22T10:00:00Z') }
  const left = new Set<string>()
  const link = new Link({ db: t.db, commandKey: der(worker.publicKey, 'spki'), stillHere: async (_q, _o, u) => !left.has(u), now: () => clock.ms })
  const sender = new CommandSender({ db: t.db, privateKey: der(worker.privateKey, 'pkcs8'), now: () => clock.ms, pollMs: 10 })
  const who = { orgId: org, userId: 'asha' }
  const abort = new AbortController()
  const ctx = (userId = 'asha', orgId = org): ToolContext => ({ orgId, userId, projectId: null, coworkerId: 'w02', jobId: 'j', actionId: randomUUID(), idempotencyKey: 'x', signal: abort.signal })
  const joined = async (user = who) => { const pc = new Pc(link); assert.ok(await pc.connect((await link.beginPairing(user)).code)); assert.ok(await pc.hello()); return pc }
  return { link, sender, who, ctx, clock, left, abort, joined, org }
}
const idOf = (c: { command: { body: string } | null } | null) => (JSON.parse(c!.command!.body) as { id: string }).id
const soon = async <T>(f: () => Promise<T | null>): Promise<T> => { for (let i = 0; i < 300; i++) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 10)) } throw new Error('never came') }
const take = (pc: Pc) => soon(async () => { const n = await pc.next(); return n?.command ? n : null })
const status = async (org: string) => (await t.q<{ s: string }>(`SELECT "status" AS s FROM "CoworkerCommand" WHERE "organizationId" = $1 ORDER BY "createdAt", "id"`, org)).map((r) => r.s)

test('connecting: a code works once, for five minutes, only the newest, however it is typed', { skip }, async () => {
  const w = world()
  const { code } = await w.link.beginPairing(w.who)
  assert.match(code, /^[2-9A-Z]{5}-[2-9A-Z]{5}$/)
  assert.equal(await new Pc(w.link).connect('AAAAA-AAAAA'), false)
  assert.equal(await new Pc(w.link).connect(code.toLowerCase().replace('-', ' ')), true)
  assert.equal(await new Pc(w.link).connect(code), false, 'used')
  const old = (await w.link.beginPairing(w.who)).code
  const fresh = (await w.link.beginPairing(w.who)).code
  assert.equal(await new Pc(w.link).connect(old), false, 'replaced by a newer one')
  w.clock.ms += 5 * 60_000
  assert.equal(await new Pc(w.link).connect(fresh), false, 'too late')
  const race = (await w.link.beginPairing(w.who)).code
  const all = await Promise.all(Array.from({ length: 20 }, () => new Pc(w.link).connect(race)))
  assert.equal(all.filter(Boolean).length, 1, 'twenty at once: one gets in')
  const rows = await t.q<{ c: string }>(`SELECT "codeHash" AS c FROM "CoworkerPairing" WHERE "organizationId" = $1`, w.org)
  assert.ok(rows.every((r) => /^[0-9a-f]{64}$/.test(r.c)), 'codes are not kept')
  w.left.add('asha')
  assert.equal(await new Pc(w.link).connect((await w.link.beginPairing(w.who)).code), false, 'a leaver connects nothing')
})

test('connecting: only the right kind of key, and never the same key twice', { skip }, async () => {
  const w = world()
  const code = async () => (await w.link.beginPairing(w.who)).code
  for (const publicKey of ['', 'AAAA', der(generateKeyPairSync('ec', { namedCurve: 'P-384' }).publicKey, 'spki'), der(generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey, 'spki'), der(generateKeyPairSync('ed25519').publicKey, 'spki')]) {
    assert.deepEqual(await w.link.pair({ code: await code(), kind: 'chrome', name: 'x', publicKey }), { ok: false })
  }
  const pc = await w.joined()
  assert.deepEqual(await w.link.pair({ code: await code(), kind: 'chrome', name: 'x', publicKey: der(pc.key.publicKey, 'spki') }), { ok: false })
})

test('requests: repeated, copied, changed, moved or unsigned ones are refused', { skip }, async () => {
  const w = world()
  const pc = await w.joined()
  const good = pc.req('next')
  assert.ok(await w.link.next(good, pc.session))
  assert.equal(await w.link.next(good, pc.session), null, 'the same request again')
  const thief = new Pc(w.link)
  thief.id = pc.id
  thief.n = pc.n + 100
  assert.equal(await w.link.next(thief.req('next'), pc.session), null, 'right name, wrong key')
  const r = pc.req('next', 'hello')
  for (const over of [{ body: 'other' }, { path: 'result' }, { counter: r.counter + 1 }, { signature: '' }, { signature: 'AAAA' }, { computerId: 'nobody' }]) assert.equal(await w.link.next({ ...r, ...over }, pc.session), null, JSON.stringify(over))
  for (const counter of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) assert.equal(await w.link.next({ ...pc.req('next'), counter }, pc.session), null)
  assert.ok(await w.link.next(r, pc.session), 'the real one still works')
  const burst = pc.req('next')
  const out = await Promise.all(Array.from({ length: 30 }, () => w.link.next(burst, pc.session)))
  assert.equal(out.filter(Boolean).length, 1, 'thirty copies at once: one counts')
})

test('sound to be heard is taken only from a connected computer of somebody who still works here', { skip }, async () => {
  const w = world()
  const pc = await w.joined()
  assert.equal(await pc.known(), true)
  const once = pc.req('why', 'x')
  assert.deepEqual([await w.link.known(once), await w.link.known(once)], [true, false], 'the same request twice')
  assert.equal(await pc.known({ body: 'other sound' }), false)
  assert.equal(await pc.known({ path: 'shown' }), false)
  assert.equal(await pc.known({ computerId: randomUUID() }), false)
  assert.equal(await new Pc(w.link).known(), false, 'never connected')
  // Said while the add-on still waits for its next task: neither gets in the way of the other.
  const waiting = pc.next()
  assert.equal(await pc.known(), true)
  await waiting
  w.left.add('asha')
  assert.equal(await pc.known(), false, 'gone from the firm')
})

test('one live link: a second one ends the first', { skip }, async () => {
  const w = world()
  const pc = await w.joined()
  const old = pc.session
  assert.ok(await pc.hello())
  assert.notEqual(pc.session, old)
  assert.equal(await w.link.next(pc.req('next'), old), null)
  assert.ok(await pc.next())
  assert.equal(await w.link.next(pc.req('next'), ''), null)
})

test('a command: signed by the worker, handed out once, answered once', { skip }, async () => {
  const w = world()
  const pc = await w.joined()
  const ctx = w.ctx()
  const sent = w.sender.send(ctx, 'chrome', 'forms.look', { url: 'https://example.com/' }, false)
  const got = await take(pc)
  const { body, signature } = got.command!
  assert.ok(verify('sha256', Buffer.from(body), { key: worker.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64')))
  const b = JSON.parse(body)
  assert.deepEqual([b.computerId, b.actionId, b.what, b.args, b.hasEffect], [pc.id, ctx.actionId, 'forms.look', { url: 'https://example.com/' }, false])
  assert.equal((await pc.next())!.command, null, 'not handed out again')
  assert.deepEqual(await pc.done(b.id, 'done', { title: 'Permit' }), { kept: true })
  assert.deepEqual(await pc.done(b.id, 'done', { title: 'Other' }), { kept: false })
  assert.deepEqual(await sent, { title: 'Permit' })
  await assert.rejects(t.q(`UPDATE "CoworkerCommand" SET "status" = 'ready' WHERE "id" = $1`, b.id), /not allowed/)
  const [first, second] = [w.sender.send(ctx, 'chrome', 'a', {}, false), w.sender.send(ctx, 'chrome', 'b', {}, false)]
  const both = Promise.allSettled([first, second])
  const ids = await Promise.all([take(pc), take(pc)].map(async (x) => idOf(await x)))
  assert.equal(new Set(ids).size, 2)
  await pc.done(ids[0]!, 'failed', { why: 'page-gone' }); await pc.done(ids[1]!, 'unsure', { why: 'closed' })
  const ends = await both
  const errors = ends.map((e) => (e as PromiseRejectedResult).reason as Error)
  assert.deepEqual(errors.map((e) => [e instanceof NotDoneError, e.message]).sort(), [[false, 'closed'], [true, 'page-gone']])
})

test('nobody else gets it: other people, other firms, other kinds', { skip }, async () => {
  const w = world()
  const ravi = await w.joined({ orgId: w.org, userId: 'ravi' })
  const other = world()
  const far = await other.joined()
  const gone = (e: unknown) => e instanceof NotDoneError && e.message === 'computer-not-connected'
  await assert.rejects(w.sender.send(w.ctx(), 'chrome', 'x', {}, true), gone, "a colleague's computer is not used")
  const pc = await w.joined()
  await assert.rejects(w.sender.send(w.ctx(), 'windows', 'x', {}, true), gone)
  const sent = w.sender.send(w.ctx(), 'chrome', 'x', {}, true)
  await soon(async () => ((await status(w.org)).length === 1 ? true : null))
  assert.equal((await ravi.next())!.command, null)
  assert.equal((await far.next())!.command, null)
  const id = idOf(await take(pc))
  assert.deepEqual(await ravi.done(id), { kept: false })
  assert.equal(await w.link.remove({ orgId: other.org, userId: 'asha' }, pc.id), false)
  assert.equal(await w.link.remove({ orgId: w.org, userId: 'ravi' }, pc.id), false)
  assert.deepEqual((await w.link.computers(w.who)).map((c) => c.id), [pc.id])
  await pc.done(id)
  await sent
})

test('a lost connection repeats nothing: a send is "not sure", a look has failed, the rest waits', { skip }, async () => {
  const w = world()
  const pc = await w.joined()
  const act = w.sender.send(w.ctx(), 'chrome', 'forms.submit', {}, true)
  const a = idOf(await take(pc))
  const look = w.sender.send(w.ctx(), 'chrome', 'forms.look', {}, false)
  await take(pc)
  const waiting = w.sender.send(w.ctx(), 'chrome', 'later', {}, true)
  await soon(async () => ((await status(w.org)).length === 3 ? true : null))
  const settled = Promise.allSettled([act, look])
  assert.ok(await pc.hello())
  assert.deepEqual((await settled).map((e) => (e as PromiseRejectedResult).reason instanceof NotDoneError), [false, true])
  assert.deepEqual(await pc.done(a), { kept: false }, 'too late to change')
  const next = await take(pc)
  assert.equal(JSON.parse(next.command!.body).what, 'later')
  await pc.done(idOf(next)); await waiting
  assert.deepEqual((await status(w.org)).sort(), ['done', 'failed', 'unsure'])
})

test('no answer in time: never handed over = not done; handed over = not sure', { skip }, async () => {
  const w = world()
  const pc = await w.joined()
  const quiet = w.sender.send(w.ctx(), 'chrome', 'x', {}, true, 50)
  await soon(async () => ((await status(w.org)).length === 1 ? true : null))
  w.clock.ms += 51
  await assert.rejects(quiet, (e) => e instanceof NotDoneError && e.message === 'no-answer')
  assert.equal((await pc.next())!.command, null, 'an old command is never handed over')
  const taken = w.sender.send(w.ctx(), 'chrome', 'x', {}, true, 50)
  await take(pc)
  w.clock.ms += 51
  await assert.rejects(taken, (e) => !(e instanceof NotDoneError))
  const stopped = w.sender.send(w.ctx(), 'chrome', 'x', {}, true)
  await soon(async () => ((await status(w.org)).length === 3 ? true : null))
  w.abort.abort()
  await assert.rejects(stopped, NotDoneError)
})

test('removing a computer, or leaving the firm, ends it at once', { skip }, async () => {
  const w = world()
  const pc = await w.joined()
  const act = w.sender.send(w.ctx(), 'chrome', 'x', {}, true)
  await take(pc)
  const end = assert.rejects(act, (e) => !(e instanceof NotDoneError))
  assert.equal(await w.link.remove(w.who, pc.id), true)
  await end
  assert.equal(await pc.next(), null)
  assert.equal(await pc.hello(), false)
  assert.deepEqual(await w.link.computers(w.who), [])
  const two = await w.joined()
  w.left.add('asha')
  assert.equal(await two.next(), null)
  w.left.clear()
  w.clock.ms += 60_000
  assert.deepEqual((await w.link.computers(w.who)).map((c) => c.online), [false])
  await assert.rejects(w.sender.send(w.ctx(), 'chrome', 'x', {}, true), NotDoneError)
  const events = (await t.q<{ e: string }>(`SELECT "event" AS e FROM "CoworkerRecord" WHERE "organizationId" = $1 ORDER BY "seq"`, w.org)).map((r) => r.e)
  assert.deepEqual(events, ['computer-added', 'computer-removed', 'computer-added'])
})

test('work that goes on hears "stop" when its computer is removed or its person left; a stranger hears nothing', { skip }, async () => {
  const w = world()
  const going = async (pc: Pc, id: string) => w.link.result(pc.req('result'), pc.session, id, { status: 'going', result: { done: 3, of: 40 } })
  const begin = async (): Promise<{ pc: Pc; id: string }> => {
    const pc = await w.joined()
    const sent = w.sender.send(w.ctx(), 'chrome', 'x', {}, true).catch(() => undefined)
    const id = idOf(await take(pc))
    assert.deepEqual(await going(pc, id), { kept: true })
    await sent
    return { pc, id }
  }
  const one = await begin()
  w.left.add('asha')
  assert.deepEqual(await going(one.pc, one.id), { kept: false, stop: true })
  assert.equal(await one.pc.done(one.id), null, 'anything else is refused as before')
  w.left.clear()
  assert.deepEqual(await going(one.pc, one.id), { kept: true })
  assert.equal(await w.link.remove(w.who, one.pc.id), true)
  assert.deepEqual(await going(one.pc, one.id), { kept: false, stop: true })
  assert.equal(await one.pc.done(one.id), null)
  assert.equal(await w.link.result(one.pc.req('result', '', { signature: 'AAAA' }), one.pc.session, one.id, { status: 'going', result: null }), null, 'not signed with its key')
  const [c] = await t.q<{ s: string; r: unknown }>(`SELECT "status" AS s, "result" AS r FROM "CoworkerCommand" WHERE "id" = $1`, one.id)
  assert.deepEqual(c, { s: 'going', r: { done: 3, of: 40 } }, 'Forge keeps how far it was when it last heard')
})

test('waiting for a command: it comes when it is there, and the wait ends when the link does', { skip }, async () => {
  const w = world()
  const pc = await w.joined()
  const wait = w.link.next(pc.req('next'), pc.session, 5000)
  const sent = w.sender.send(w.ctx(), 'chrome', 'x', {}, false)
  const got = await wait
  await pc.done(idOf(got)); await sent
  const t0 = Date.now()
  assert.equal((await w.link.next(pc.req('next'), pc.session, 600))!.command, null)
  assert.ok(Date.now() - t0 >= 600)
  const dead = w.link.next(pc.req('next'), pc.session, 20_000)
  await new Promise((r) => setTimeout(r, 100))
  await w.link.remove(w.who, pc.id)
  assert.equal(await dead, null)
  assert.ok(Date.now() - t0 < 10_000)
})
