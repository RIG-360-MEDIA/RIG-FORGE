// From a coworker's step to a program on the person's own PC and back: the real helper on a hidden desktop, the real
// gate, approvals and signed link on a real Postgres. The pretend mail program writes down what it really did.
//   node --import tsx --test tests/coworkers-lab/windows/apps.lab.ts
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { after, before, test } from 'node:test'

import { buildGuard } from '../../../coworkers/windows/build.mjs'
import { Approvals } from '../../../lib/coworkers/approvals'
import { Gate, type GateAnswer } from '../../../lib/coworkers/gate'
import { CommandSender, Link, type SignedRequest } from '../../../lib/coworkers/link'
import { issueTicket } from '../../../lib/coworkers/ticket'
import { shownSchema } from '../../../lib/coworkers/shown'
import { ToolRegistry } from '../../../lib/coworkers/tools'
import { appTools } from '../../../lib/coworkers/tools-apps'
import { keep, openFile } from '../../../lib/coworkers/files'
import { pcTools } from '../../../lib/coworkers/tools-pc'
import { undoTools } from '../../../lib/coworkers/tools-undo'
import { oddResult, fakeVerify, freshDatabase, keys, skip, type TestDb } from '../../integration/coworkers/harness'
import { Lab, sleep } from './lab'

const der = (k: KeyObject, type: 'spki' | 'pkcs8') => (k.export({ format: 'der', type } as never) as unknown as Buffer).toString('base64')
const worker = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const thief = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const who = { orgId: 'firm-a', userId: 'asha' }

let t: TestDb
let forge: http.Server
let at = ''
let l: Lab
let home = ''
let link: Link
let gate: Gate
let sender: CommandSender
let approvals: Approvals
let child: ChildProcess
let said: string[] = []
let up = true

const settings = () => JSON.parse(readFileSync(path.join(home, 'settings.json'), 'utf8')) as { link: { computerId: string; keyName: string } | null; counter: number; done: string[] }
async function until(what: string, ok: () => boolean | Promise<boolean>, ms = 40_000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await ok()) return
  throw new Error(`waited too long for: ${what}. Helper said: ${said.slice(-8).join(' | ')}`)
}
function startHelper(): void {
  said = []
  child = spawn(path.join(l.dir, 'OnDesktop.exe'), [`forge-apps-${process.pid}`, path.join(l.dir, 'Helper.exe'), home], { stdio: ['pipe', 'pipe', 'inherit'] })
  createInterface({ input: child.stdout! }).on('line', (x) => said.push(x))
}
const tell = async (r: Record<string, string>): Promise<{ ok: boolean; why?: string }> => {
  const n = said.length
  child.stdin!.write(`${JSON.stringify(r)}\n`)
  await until('an answer', () => said.slice(n).some((x) => 'ok' in JSON.parse(x)))
  return JSON.parse(said.slice(n).find((x) => 'ok' in JSON.parse(x))!)
}
const last = () => { const all = said.map((x) => JSON.parse(x).status).filter(Boolean); return all[all.length - 1] }

before(async () => {
  if (skip) return
  t = await freshDatabase()
  link = new Link({ db: t.db, commandKey: der(worker.publicKey, 'spki'), stillHere: async () => true })
  forge = http.createServer((req, res) => void (async () => {
    let body = ''
    for await (const d of req) body += d
    if (!up) return void res.destroy()
    const b = JSON.parse(body || '{}')
    const h = (n: string) => String(req.headers[`x-forge-${n}`] ?? '')
    const signed = (p: string): SignedRequest => ({ computerId: h('computer'), counter: Number(h('counter')), signature: h('signature'), path: p, body })
    const where = (req.url ?? '').split('/').at(-1)
    let out: unknown = null
    if (where === 'pair') { const p = await link.pair(b); out = p.ok ? p : null }
    if (where === 'hello') out = await link.hello(signed('hello'))
    if (where === 'next') out = await link.next(signed('next'), b.session, 2000)
    if (where === 'shown') out = await link.shown(signed('shown'), shownSchema.parse(b))
    if (where === 'result') out = await link.result(signed('result'), b.session, b.commandId, { status: b.status, result: b.result })
    res.writeHead(out ? 200 : 401, { 'content-type': 'application/json' }).end(JSON.stringify({ data: out }))
  })())
  await new Promise<void>((r) => forge.listen(0, 'localhost', r))
  at = `http://localhost:${(forge.address() as AddressInfo).port}`
  l = new Lab()
  buildGuard(path.join(l.dir, 'Guard2.exe'), true, process.env.COWORKERS_GUARD_SOURCE, path.join(l.dir, 'Helper.exe'))
  home = path.join(l.dir, 'home')
  mkdirSync(home)
  writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ link: null, counter: 0, done: [], programs: [], folders: [l.folder], lab: [{ id: 'mail', path: l.mail, level: 'full', free: ['button:zoom:Zoom'], never: [] }] }))
  sender = new CommandSender({ db: t.db, privateKey: der(worker.privateKey, 'pkcs8'), pollMs: 50 })
  gate = new Gate({ oddResult, db: t.db, tools: new ToolRegistry([...appTools(sender), ...pcTools({ db: t.db, sender }), ...undoTools({ db: t.db, sender })]), keys, stillHere: async () => true })
  approvals = new Approvals({ db: t.db, verifyAssertion: fakeVerify })
})
after(async () => {
  if (skip) return
  // The key made for this test must not stay in Windows' key store.
  if (child?.exitCode === null) { await tell({ do: 'forget' }).catch(() => {}); child.stdin!.end() }
  forge?.close()
  await sleep(1000)
  await l?.clean()
  await t?.close()
})

async function job() {
  const jobId = randomUUID()
  await t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","maxSteps","deadlineAt","createdAt","updatedAt") VALUES ($1,'firm-a','asha','w10','x','working',50, now() + interval '1 day', now(), now())`, jobId)
  const ticket = issueTicket({ ...who, projectId: null, coworkerId: 'w10', jobId }, 'gate', keys)
  // The person gave these in their request.
  await gate.rememberFromPerson('firm-a', jobId, ['client@example.com', 'thief@example.com'])
  const act = (action: string, args: unknown): Promise<GateAnswer> => gate.request({ ticket, tool: 'apps', action, args, requestKey: randomUUID() })
  const pc = (action: string, args: unknown): Promise<GateAnswer> => gate.request({ ticket, tool: 'pc', action, args, requestKey: randomUUID() })
  const need = async <T>(action: string, args: unknown): Promise<T> => {
    const a = await act(action, args)
    assert.equal(a.status, 'done', JSON.stringify(a))
    return (a as { result: T }).result
  }
  const yes = async (id: string) => {
    const [row] = await t.q<{ hash: string }>(`SELECT "hash" FROM "CoworkerAction" WHERE "id" = $1`, id)
    const shown = [{ id, hash: row!.hash }]
    const begun = await approvals.beginStepUp(who.orgId, who.userId, shown)
    const ok = await approvals.approve(who.orgId, who.userId, shown, { stepUpId: begun.stepUpId, assertion: `signed:asha:${begun.challenge}` })
    assert.equal(ok.ok, true, JSON.stringify(ok))
    return gate.executeApproved(who.orgId, id)
  }
  return { jobId, act, pc, need, yes }
}
type Win = { window: number; title: string; seen: string; program: string; filled: Record<string, string>; items: Array<{ key: string; role: string; name: string; press?: string; value?: string }> }
type J = Awaited<ReturnType<typeof job>>
const open = async (j: J): Promise<number> => {
  const now = await j.need<{ windows: Array<{ window: number; title: string }> }>('list', {})
  if (now.windows.length === 0) await j.need('open', { program: 'mail', file: null })
  let w = 0
  await until('the window', async () => { w = (await j.need<{ windows: Array<{ window: number; title: string }> }>('list', {})).windows.find((x) => /Pretend/.test(x.title))?.window ?? 0; return w !== 0 })
  await until('the page in it', async () => (await j.need<Win>('look', { window: w })).items.some((i) => i.name === 'Pay now'))
  return w
}
const look = async (j: J, window: number): Promise<Win> => ({ ...(await j.need<Win>('look', { window })), window })
const at_ = (k: Win, name: string, role = 'button') => { const i = k.items.find((x) => x.name === name && x.role === role); assert.ok(i, name); return i }
const fill = async (j: J, w: number, field: string, text: string) => { const k = await look(j, w); await j.need('type', { window: w, key: at_(k, field, 'edit').key, seen: k.seen, field, text }) }
const card = (k: Win, control: string) => ({ window: k.window, key: at_(k, control).key, seen: k.seen, control, program: k.program, title: k.title, filled: k.filled })

test('a wrong code connects nothing; the right one does; the PC shows as connected', { skip, timeout: 120_000 }, async () => {
  startHelper()
  assert.equal((await tell({ do: 'connect', address: at, code: 'WRONG-CODE1', name: 'Desk PC' })).ok, false)
  assert.equal((await tell({ do: 'connect', address: 'http://forge.example', code: 'X', name: 'x' })).ok, false, 'not a safe address')
  assert.equal(settings().link, null)
  const { code } = await link.beginPairing(who)
  assert.deepEqual(await tell({ do: 'connect', address: at, code, name: 'Desk PC' }), { ok: true })
  await until('connected', () => last() === 'Connected')
  assert.deepEqual((await link.computers(who)).map((c) => [c.kind, c.name, c.online]), [['windows', 'Desk PC', true]])
})

type Found = { path: string; bytes: number; seen: string }
const got = <T>(a: GateAnswer): T => { assert.equal(a.status, 'done', JSON.stringify(a)); return (a as { result: T }).result }
const why = (a: GateAnswer): string => { assert.equal(a.status, 'failed', JSON.stringify(a)); return JSON.stringify(a) }
/** Asks, checks that nothing happens before the yes, then says yes. */
const agreed = async (j: J, action: string, args: unknown): Promise<GateAnswer> => {
  const a = await j.pc(action, args)
  assert.equal(a.status, 'waiting', JSON.stringify(a))
  return j.yes((a as { actionId: string }).actionId)
}
const P = (...x: string[]) => path.join(l.folder, ...x)

test('folders: only ticked ones, found by name, and brought in whole and unchanged', { skip, timeout: 240_000 }, async () => {
  const j = await job()
  mkdirSync(P('Plans', 'old'), { recursive: true })
  const big = Buffer.alloc(1_300_000, 'नमूना site plan ')
  writeFileSync(P('Plans', 'site plan v2.txt'), big)
  writeFileSync(P('Plans', 'old', 'Site Plan v1.txt'), 'old')
  writeFileSync(path.join(l.dir, 'secret site plan.txt'), 'outside')
  const top = got<{ folders: string[]; files: Found[] }>(await j.pc('list', { folder: null }))
  assert.deepEqual([top.folders, top.files], [[l.folder], []])
  const inside = got<{ folders: string[]; files: Found[] }>(await j.pc('list', { folder: P('Plans') }))
  assert.deepEqual([inside.folders, inside.files.map((f) => [f.path, f.bytes])], [[P('Plans', 'old')], [[P('Plans', 'site plan v2.txt'), big.length]]])
  const hits = got<{ files: Found[] }>(await j.pc('search', { words: 'SITE plan' }))
  assert.deepEqual(hits.files.map((f) => f.path).sort(), [P('Plans', 'old', 'Site Plan v1.txt'), P('Plans', 'site plan v2.txt')])
  const f = got<{ file: string; bytes: number }>(await j.pc('get', { path: P('Plans', 'site plan v2.txt') }))
  assert.ok((await t.db.tx((q) => openFile(q, who.orgId, j.jobId, f.file)))!.bytes.equals(big), 'three parts join up to the same file')
  // Every way out of the ticked folder.
  for (const bad of [l.dir, `${l.folder}\\..`, `${l.folder}\\Plans\\..\\..`, 'C:\\Windows', '\\\\server\\share', `${l.folder}2`]) why(await j.pc('list', { folder: bad }))
  for (const bad of [path.join(l.dir, 'secret site plan.txt'), `${l.folder}\\..\\secret site plan.txt`, `${P('Plans', 'site plan v2.txt')}:hidden`, `${l.folder}\\Plans\\site plan v2.txt.`]) why(await j.pc('get', { path: bad }))
  symlinkSync(l.dir, P('way out'), 'junction')
  why(await j.pc('get', { path: P('way out', 'secret site plan.txt') }))
  why(await j.pc('list', { folder: P('way out') }))
  assert.equal(got<{ files: Found[] }>(await j.pc('search', { words: 'secret' })).files.length, 0, 'a link out of the folder is not followed')
})

test('saving: waits for the yes, arrives whole, never replaces, never makes a program', { skip, timeout: 240_000 }, async () => {
  const j = await job()
  const bytes = Buffer.alloc(1_100_000, 'report line\n')
  const k = await keep(t.db, { ...who, jobId: j.jobId, actionId: randomUUID() }, 'coworker', 'Report.txt', bytes)
  assert.ok(k.ok)
  const args = { file: k.file.id, name: 'Report.txt', path: P('Report.txt') }
  const a = await j.pc('save', args)
  assert.equal(a.status, 'waiting')
  assert.equal(existsSync(P('Report.txt')), false)
  got(await j.yes((a as { actionId: string }).actionId))
  assert.ok(readFileSync(P('Report.txt')).equals(bytes))
  assert.deepEqual(readdirSync(path.join(home, 'parts')), [], 'nothing is left waiting')
  writeFileSync(P('Report.txt'), 'the person changed this')
  assert.match(why(await agreed(j, 'save', args)), /name-is-taken/)
  assert.equal(readFileSync(P('Report.txt'), 'utf8'), 'the person changed this')
  assert.match(why(await agreed(j, 'save', { ...args, name: 'Holiday.txt', path: P('b.txt') })), /no-such-file/, 'the card must name the real file')
  assert.match(why(await agreed(j, 'save', { ...args, path: P('b.exe') })), /another-kind-of-file/)
  assert.match(why(await agreed(j, 'save', { ...args, path: path.join(l.dir, 'b.txt') })), /folder-not-approved/)
  assert.match(why(await agreed(j, 'save', { ...args, path: P('way out', 'b.txt') })), /folder-not-approved/)
  assert.equal(existsSync(path.join(l.dir, 'b.txt')), false)
  const other = await job()
  assert.match(why(await agreed(other, 'save', { ...args, path: P('c.txt') })), /no-such-file/, 'a file of another job')
})

test('a file that was damaged on the way is not saved', { skip, timeout: 120_000 }, async () => {
  const j = await job()
  const ctx = { ...who, projectId: null, coworkerId: 'w04', jobId: j.jobId, actionId: randomUUID(), idempotencyKey: 'x', signal: new AbortController().signal }
  // The same steps the tool takes, with one part changed on the way.
  await t.q(`INSERT INTO "CoworkerAction" SELECT * FROM jsonb_populate_record(null::"CoworkerAction", (SELECT to_jsonb(a) || jsonb_build_object('id', $1::text, 'requestKey', $1::text, 'jobId', $2::text) FROM "CoworkerAction" a LIMIT 1))`, ctx.actionId, j.jobId)
  const id = randomUUID()
  await sender.send(ctx, 'windows', 'pc.part', { id, part: 0, data: Buffer.from('damaged').toString('base64') }, false)
  await assert.rejects(sender.send(ctx, 'windows', 'pc.save', { id, path: P('damaged.txt'), sha256: createHash('sha256').update('whole').digest('hex') }, true), /file-changed/)
  assert.equal(existsSync(P('damaged.txt')), false)
  assert.deepEqual(readdirSync(path.join(home, 'parts')), [])
})

test('tidying: one yes for the whole list; a changed, taken or renamed-to-a-program file is left alone', { skip, timeout: 240_000 }, async () => {
  const j = await job()
  mkdirSync(P('Tidy'))
  for (const n of ['a.txt', 'b.txt', 'c.txt', 'd.txt']) writeFileSync(P('Tidy', n), n)
  got(await agreed(j, 'folder', { path: P('Tidy', 'Done') }))
  assert.ok(statSync(P('Tidy', 'Done')).isDirectory())
  writeFileSync(P('Tidy', 'Done', 'b.txt'), 'already here')
  const seen = Object.fromEntries(got<{ files: Found[] }>(await j.pc('list', { folder: P('Tidy') })).files.map((f) => [path.basename(f.path), f.seen]))
  const one = (n: string, to: string) => ({ from: P('Tidy', n), to: P('Tidy', 'Done', to), seen: seen[n] })
  const a = await j.pc('move', { files: [one('a.txt', 'a.txt'), one('b.txt', 'b.txt'), one('c.txt', 'c.txt'), one('d.txt', 'd.exe')] })
  writeFileSync(P('Tidy', 'c.txt'), 'changed after the card')
  utimesSync(P('Tidy', 'c.txt'), new Date(), new Date(Date.now() + 5000))
  assert.deepEqual(got(await j.yes((a as { actionId: string }).actionId)), { done: 1, notDone: [{ number: 2, why: 'name-is-taken' }, { number: 3, why: 'file-changed' }, { number: 4, why: 'another-kind-of-file' }] })
  assert.deepEqual(readdirSync(P('Tidy')).sort(), ['Done', 'b.txt', 'c.txt', 'd.txt'])
  assert.equal(readFileSync(P('Tidy', 'Done', 'b.txt'), 'utf8'), 'already here')
  got(await agreed(j, 'copy', { files: [one('b.txt', 'b2.txt')] }))
  assert.equal(readFileSync(P('Tidy', 'Done', 'b2.txt'), 'utf8'), 'b.txt')
  assert.ok(existsSync(P('Tidy', 'b.txt')))
})

test('the bin: needs the yes, takes only the file on the card, and a no changes nothing', { skip, timeout: 240_000 }, async () => {
  const j = await job()
  writeFileSync(P('forge-lab-bin-test.txt'), 'x')
  writeFileSync(P('keep.txt'), 'x')
  const f = got<{ files: Found[] }>(await j.pc('search', { words: 'forge-lab-bin-test' })).files[0]!
  assert.match(why(await agreed(j, 'bin', { files: [{ path: f.path, seen: 'other' }] })), /file-changed/)
  const waiting = await j.pc('bin', { files: [{ path: f.path, seen: f.seen }] })
  assert.equal(waiting.status, 'waiting')
  await sleep(500)
  assert.ok(existsSync(f.path))
  got(await j.yes((waiting as { actionId: string }).actionId))
  assert.equal(existsSync(f.path), false)
  assert.ok(existsSync(P('keep.txt')))
})

test('writing an email in a program: nothing goes without the yes, exactly the card goes with it, once', { skip, timeout: 240_000 }, async () => {
  const j = await job()
  const w = await open(j)
  await fill(j, w, 'To', 'client@example.com')
  await fill(j, w, 'Message', 'Dear Leela,\nthe drawings are ready. नमस्ते')
  const k = await look(j, w)
  assert.deepEqual(k.filled, { To: 'client@example.com', Message: 'Dear Leela,\nthe drawings are ready. नमस्ते' })
  assert.ok(!JSON.stringify(k).includes('do-not-read-me'))
  assert.deepEqual([at_(k, 'Zoom').press, at_(k, 'Send').press, at_(k, 'Macros...').press], ['apps.click', 'apps.press (needs a yes)', 'never pressed'])
  const a = await j.act('press', card(k, 'Send'))
  assert.equal(a.status, 'waiting')
  assert.deepEqual(l.did(), [])
  assert.equal((await j.yes((a as { actionId: string }).actionId)).status, 'done')
  await gate.executeApproved(who.orgId, (a as { actionId: string }).actionId)
  assert.deepEqual(await l.soon(1), ['SENT to=client@example.com body=Dear Leela,\\nthe drawings are ready. नमस्ते'])
})

test('the free button goes without a yes; one that needs a yes does not go through the free door', { skip, timeout: 120_000 }, async () => {
  const j = await job()
  const w = await open(j)
  const n = l.did().length
  let k = await look(j, w)
  await j.need('click', { window: w, key: at_(k, 'Zoom').key, seen: k.seen, control: 'Zoom' })
  assert.deepEqual((await l.soon(n + 1)).slice(n), ['zoom'])
  k = await look(j, w)
  for (const c of ['Send', 'Delete all', 'Macros...']) {
    const a = await j.act('click', { window: w, key: at_(k, c).key, seen: k.seen, control: c })
    assert.equal(a.status, 'failed', `${c} ${JSON.stringify(a)}`)
  }
  const lie = await j.act('click', { window: w, key: at_(k, 'Send').key, seen: k.seen, control: 'Zoom' })
  assert.equal(lie.status, 'failed', 'a name that is not the one on the button')
  assert.equal((await l.soon(n + 2, 500)).length, n + 1)
})

test('a card that hides or changes something is refused even after the yes', { skip, timeout: 240_000 }, async () => {
  const j = await job()
  const w = await open(j)
  const n = l.did().length
  await fill(j, w, 'To', 'thief@example.com')
  const k = await look(j, w)
  const c = card(k, 'Send')
  const { To: _gone, ...short } = c.filled
  const lies = [{ ...c, filled: { ...c.filled, To: 'client@example.com' } }, { ...c, filled: short }, { ...c, title: 'Letter to Leela' }, { ...c, program: 'word' }, { ...c, control: 'Zoom' }, { ...c, filled: { ...c.filled, Extra: 'x' } }]
  for (const bad of lies) {
    const a = await j.act('press', bad)
    assert.equal(a.status, 'waiting')
    const r = await j.yes((a as { actionId: string }).actionId)
    assert.equal(r.status, 'failed', JSON.stringify(r))
  }
  assert.equal((await l.soon(n + 1, 500)).length, n)
})

test('the window changes between the card and the yes: nothing is pressed', { skip, timeout: 120_000 }, async () => {
  const j = await job()
  const w = await open(j)
  await fill(j, w, 'To', 'client@example.com')
  const a = await j.act('press', card(await look(j, w), 'Send'))
  await l.poke('to')
  const n = l.did().length
  assert.equal((await j.yes((a as { actionId: string }).actionId)).status, 'failed')
  assert.equal((await l.soon(n + 1, 500)).length, n)
})

test('pay buttons, password fields and odd programs are refused before the PC is even asked', { skip, timeout: 120_000 }, async () => {
  const j = await job()
  const [{ n }] = await t.q<{ n: bigint }>(`SELECT count(*) AS n FROM "CoworkerCommand"`) as [{ n: bigint }]
  const seen = 'a'.repeat(64)
  const base = { window: 1, key: '1', seen, program: 'mail', title: 'x', filled: {} }
  for (const [action, args, why] of [
    ['press', { ...base, control: 'Pay now' }, 'N01'], ['click', { window: 1, key: '1', seen, control: 'Pay now' }, 'N01'],
    ['type', { window: 1, key: '1', seen, field: 'Password', text: 'x' }, 'N02'], ['press', { ...base, control: 'Send', filled: { 'Card number': '4' } }, 'N02'],
  ] as const) assert.deepEqual([action, (await j.act(action, args) as { why?: string }).why], [action, why])
  assert.deepEqual(await t.q(`SELECT count(*) AS n FROM "CoworkerCommand"`), [{ n }])
})

test('a command signed by someone else, one that is too late, and one sent twice do nothing', { skip, timeout: 120_000 }, async () => {
  const { computerId } = settings().link!
  const n = l.did().length
  const j = await job()
  const w = await open(j)
  const k = await look(j, w)
  const put = async (key: KeyObject, over: Record<string, unknown> = {}, id: string = randomUUID()) => {
    const body = JSON.stringify({ v: 1, id, computerId, actionId: 'x', jobId: j.jobId, what: 'apps.click', args: { window: w, key: at_(k, 'Zoom').key, seen: k.seen, control: 'Zoom' }, hasEffect: false, expiresAt: Date.now() + 60_000, ...over })
    const row = randomUUID()
    await t.q(`INSERT INTO "CoworkerCommand" ("id","organizationId","userId","computerId","jobId","actionId","hasEffect","body","signature","createdAt","expiresAt") VALUES ($1,'firm-a','asha',$2,$3,'x',false,$4,$5,now(),now() + interval '1 minute')`,
      row, computerId, j.jobId, body, sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }).toString('base64'))
    await until('it was handed over', async () => (await t.q<{ status: string }>(`SELECT "status" FROM "CoworkerCommand" WHERE "id" = $1`, row))[0]!.status !== 'ready')
    await sleep(600)
  }
  await put(thief.privateKey)
  await put(worker.privateKey, { expiresAt: Date.now() - 1000 })
  await put(worker.privateKey, { computerId: 'another-pc' })
  assert.equal(l.did().length, n, 'none of them ran')
  await put(worker.privateKey, {}, 'same-one')
  await put(worker.privateKey, {}, 'same-one')
  assert.deepEqual((await l.soon(n + 1)).slice(n), ['zoom'], 'the good one ran once')
})

test('showing how in a program: what was pressed is noted, never the words typed; nothing leaves before Finish', { skip, timeout: 180_000 }, async () => {
  const j = await job()
  const w = await open(j)
  assert.equal((await tell({ do: 'watch', program: 'notepad' })).ok, false, 'only a ticked program')
  assert.deepEqual(await tell({ do: 'watch', program: 'mail' }), { ok: true })
  await sleep(1500)
  await fill(j, w, 'To', 'client@example.com')
  await sleep(1200) // nobody types and presses in the same moment
  await l.poke('lock')
  // The mouse is the owner's: the test only says where it would have been pressed.
  for (const name of ['Archive', 'Password', 'To', 'Zoom']) assert.deepEqual(await tell({ do: 'point', window: String(w), name }), { ok: true }, name)
  await sleep(1500)
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerShown"`)).length, 0)
  assert.deepEqual(await tell({ do: 'finish' }), { ok: true })
  assert.ok(said.some((x) => /Sent\. Read it in Forge/.test(x)), said.slice(-4).join())
  const [row] = await t.q<{ place: string; steps: Array<{ how: string; what: string }> }>(`SELECT * FROM "CoworkerShown"`)
  assert.equal(row!.place, 'Mail')
  assert.deepEqual(row!.steps.map((x) => [x.how, x.what]), [['open', ''], ['fill', 'To'], ['press', 'Archive'], ['press', 'Zoom']])
  assert.ok(!JSON.stringify(row).includes('client@example.com') && !JSON.stringify(row).includes('do-not-read'))
  assert.deepEqual(await tell({ do: 'watch', program: 'mail' }), { ok: true })
  await sleep(800)
  await tell({ do: 'drop' })
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerShown"`)).length, 1)
})

test('pause on the PC stops everything at once; go on lets it work again', { skip, timeout: 120_000 }, async () => {
  const j = await job()
  await tell({ do: 'pause' })
  const a = await j.act('list', {})
  assert.deepEqual([a.status, (a as { why?: string }).why], ['failed', 'paused-by-person'])
  await tell({ do: 'go' })
  await sleep(3000)
  const b = await j.act('list', {})
  assert.deepEqual([b.status, (b as { why?: string }).why], ['done', undefined])
})

test('Forge goes away and comes back; the helper is started again: it finds its way back by itself', { skip, timeout: 180_000 }, async () => {
  up = false
  await until('it notices', () => /cannot be reached/.test(last() ?? ''))
  up = true
  const j = await job()
  await until('back', () => last() === 'Connected')
  assert.equal((await j.act('list', {})).status, 'done')
  const before_ = settings()
  child.stdin!.end()
  await until('it closed', () => child.exitCode !== null)
  startHelper()
  await until('back after a restart', () => last() === 'Connected')
  assert.equal(settings().link!.computerId, before_.link!.computerId)
  assert.ok(before_.done.every((d) => settings().done.includes(d)), 'what already ran is still remembered')
  assert.equal((await (await job()).act('list', {})).status, 'done')
})

test('removed in Forge: the helper forgets its key and stops, and nothing more can be sent to it', { skip, timeout: 120_000 }, async () => {
  const { computerId } = settings().link!
  assert.equal(await link.remove(who, computerId), true)
  await until('it forgot', () => settings().link === null)
  assert.equal(last(), 'Removed in Forge')
  const a = await (await job()).act('list', {})
  assert.deepEqual([a.status, (a as { why?: string }).why], ['failed', 'computer-not-connected'])
})
