// A long recording becomes a text file (OB36), on a real Postgres with a pretend speech program on this machine. The real one
// was not run here: it needs a model. What it must answer is written down in `parts`.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, test } from 'node:test'

import { attach, download } from '../../../lib/coworkers/files'
import { meetingParts, proven } from '../../../lib/coworkers/meeting'
import { addRecording, dropRecording, Ear, hearNext, recordings, wipeRecordings, written, type RecordingResult } from '../../../lib/coworkers/recordings'
import { addVoiceWord } from '../../../lib/coworkers/voice-store'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
let server: Server
let place = { url: '', key: 'k'.repeat(24) }
const asha = { orgId: 'firm-a', userId: 'asha' }
const ravi = { orgId: 'firm-a', userId: 'ravi' }
const zoya = { orgId: 'firm-b', userId: 'zoya' }
const HOUR = 3_600_000
let clock = Date.parse('2027-01-05T10:00:00Z')
const now = (): number => clock

interface Ask { from: number; bytes: number; first: string; names: string }
const asked: Ask[] = []
/** What the program answers: a status, or a part. */
let answer: (a: Ask) => { status?: number; body?: unknown; hold?: Promise<void> } = () => ({})
const SAID = 'We agreed to use the steel frame.'
/** Five minutes, two minutes a part, with a sentence that goes over the edge given to the next part. */
const five = (a: Ask) => ({ body: a.from === 0 ? { lines: [{ at: 1, text: 'Good morning.' }, { at: 65, text: SAID }], to: 118.4, of: 300 } : a.from === 118.4 ? { lines: [{ at: 118.4, text: 'Cothari sends the plan by Friday.' }], to: 238, of: 300 } : { lines: [{ at: 299, text: 'Goodbye.' }], to: 300, of: 300 } })

before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  for (const [id, org] of [['asha', 'firm-a'], ['ravi', 'firm-a'], ['zoya', 'firm-b']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x','EMPLOYEE'::"Role",false,now()) ON CONFLICT DO NOTHING`, id, org, `${id}@forge.test`)
  await addVoiceWord(t.db, asha, 'Kothari', false)
  server = createServer((req, res) => {
    const got: Buffer[] = []
    req.on('data', (d: Buffer) => { got.push(d) })
    req.on('end', () => void (async () => {
      const all = Buffer.concat(got)
      const a = { from: Number(req.headers['x-from']), bytes: all.length, first: all.subarray(0, 4).toString('latin1'), names: Buffer.from(String(req.headers['x-names'] ?? ''), 'base64').toString('utf8') }
      asked.push(a)
      const r = answer(a)
      await r.hold
      res.writeHead(r.status ?? 200, { 'content-type': 'application/json' }).end(JSON.stringify(r.body ?? {}))
    })())
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  place = { ...place, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
})
after(async () => { if (skip) return; server.closeAllConnections(); await new Promise((r) => server.close(r)); await t.close() })
beforeEach(async () => { if (skip) return; asked.length = 0; answer = five; await t.q(`DELETE FROM "CoworkerSound"`) })

const sound = (size = 1000): Buffer => Buffer.concat([Buffer.from('OggS'), Buffer.alloc(size - 4, 7)])
const add = async (who = asha, name = 'Site meeting.m4a', bytes = sound()): Promise<string> => { const r = await addRecording(t.db, who, name, bytes, new Date(clock)); assert.ok(r.ok, JSON.stringify(r)); clock += 1; return r.ok ? r.id : '' }
const pieces = async (): Promise<number> => (await t.q<{ n: number }>(`SELECT count(*)::int AS n FROM "CoworkerSoundPiece"`))[0]!.n
const mine = async (id: string, who = asha) => (await recordings(t.db, who)).find((r) => r.id === id)

test('part by part, then one text file of the person; the sound is gone and the names are right', { skip }, async () => {
  const id = await add(asha, 'Site meeting.m4a', sound(20 * 1024 * 1024))
  assert.equal(await pieces(), 3)
  assert.equal(await hearNext(t.db, place, now), true)
  assert.deepEqual([(await mine(id))!.status, (await mine(id))!.doneTo, (await mine(id))!.of], ['open', 118.4, 300])
  await hearNext(t.db, place, now); await hearNext(t.db, place, now)
  assert.equal(await hearNext(t.db, place, now), false)
  assert.deepEqual(asked.map((a) => [a.from, a.bytes, a.first]), [0, 118.4, 238].map((f) => [f, 20 * 1024 * 1024, 'OggS']))
  assert.match(asked[0]!.names, /Kothari/)
  const r = (await mine(id))!
  assert.deepEqual([r.status, r.why, r.doneTo], ['done', null, 300])
  assert.equal(await pieces(), 0)
  const f = await t.db.tx((q) => download(q, asha, r.fileId!))
  assert.equal(f!.name, 'Site meeting.txt')
  const text = f!.bytes.toString('utf8')
  assert.ok(text.includes(`[0:00:01] Good morning.\n[0:01:05] ${SAID} Kothari sends the plan by Friday.\n[0:04:59] Goodbye.`), text)
  assert.match(text, /does not know who speaks/)
  // Only the person has it, and it goes into a job like any other file of theirs.
  assert.equal(await t.db.tx((q) => download(q, ravi, r.fileId!)), null)
  // What was said is found again by the meeting notes, with an owner only where the words name one.
  const part = meetingParts(text)[0]!
  const lines = proven(JSON.stringify({ lines: [{ kind: 'action', what: 'Send the plan.', who: 'Kothari', by: 'Friday', quote: 'Kothari sends the plan by Friday' }, { kind: 'decision', what: 'Steel frame.', who: 'Asha', by: null, quote: SAID }] }), text, part)
  assert.deepEqual(lines.map((l) => [l.who, l.by]), [['Kothari', 'Friday'], [null, null]])
})

test('a worker that died in the middle costs one part; one that comes back too late changes nothing', { skip }, async () => {
  const id = await add()
  await hearNext(t.db, place, now)
  let open = (): void => {}
  const hold = new Promise<void>((r) => { open = r })
  answer = (a) => ({ ...five(a), hold })
  const slow = hearNext(t.db, place, now)
  while (asked.length < 2) await new Promise((r) => setTimeout(r, 10))
  // Taken: nobody else gets it, until the first one was away too long.
  assert.equal(await hearNext(t.db, place, now), false)
  clock += 13 * 60_000
  answer = five
  assert.equal(await hearNext(t.db, place, now), true)
  open()
  await slow
  assert.equal((await mine(id))!.doneTo, 238)
  await hearNext(t.db, place, now)
  const text = (await t.db.tx((q) => download(q, asha, ''))) ?? (await t.db.tx(async (q) => download(q, asha, (await mine(id))!.fileId!)))
  assert.equal(text!.bytes.toString('utf8').split('Kothari').length, 2, 'the part stands there once')
})

test('two workers at once take two recordings, never the same', { skip }, async () => {
  await add(asha); await add(ravi)
  // Nobody is ready before all three have looked for work.
  let ready: () => void = () => undefined
  const hold = new Promise<void>((r) => { ready = r })
  answer = (a) => ({ ...five(a), hold })
  const three = [0, 1, 2].map(() => hearNext(t.db, place, now))
  const first = await Promise.race([...three, new Promise((r) => setTimeout(() => r('all three are at work'), 5000))])
  ready()
  assert.deepEqual([first, (await Promise.all(three)).filter(Boolean).length], [false, 2])
  assert.deepEqual((await t.q<{ d: number }>(`SELECT "doneTo" AS d FROM "CoworkerSound"`)).map((x) => x.d), [118.4, 118.4])
})

test('a worker that was away too long writes nothing any more: the part of the next one counts, once', { skip }, async () => {
  const id = await add()
  const gates: Array<() => void> = []
  answer = (a) => ({ ...five(a), hold: new Promise<void>((r) => { gates.push(r) }) })
  const until = async (n: number): Promise<void> => { for (let i = 0; gates.length < n; i++) { assert.ok(i < 500, `asked ${gates.length} times`); await new Promise((r) => setTimeout(r, 10)) } }
  const slow = hearNext(t.db, place, now)
  await until(1)
  clock += 13 * 60_000
  const next = hearNext(t.db, place, now)
  await until(2)
  gates[0]!()
  await slow
  assert.equal((await mine(id))!.doneTo, 0, 'the first one lost it')
  gates[1]!()
  await next
  assert.equal((await mine(id))!.doneTo, 118.4)
})

test('a part that went well wipes the failures before it', { skip }, async () => {
  const id = await add()
  const fail = async (times: number): Promise<void> => { answer = () => ({ status: 500 }); for (let i = 0; i < times; i++) { assert.equal(await hearNext(t.db, place, now), true); clock += 11 * 60_000 } }
  await fail(6)
  answer = five
  assert.equal(await hearNext(t.db, place, now), true)
  await fail(6)
  assert.deepEqual([(await mine(id))!.status, (await mine(id))!.doneTo], ['open', 118.4])
})

test('the count of open recordings is taken one at a time', { skip }, async () => {
  let done = false
  let later: Promise<unknown> = Promise.resolve()
  await t.db.tx(async (q) => {
    await q(`SELECT pg_advisory_xact_lock(7206, hashtext($1))::text`, 'firm-a\nsound\nasha')
    later = add().then(() => { done = true })
    await new Promise((r) => setTimeout(r, 800))
    assert.equal(done, false, 'it waits its turn')
  })
  await later
})

test('busy is no failure; a program that is away is asked again, slower and slower, and at the end it is said', { skip }, async () => {
  const id = await add()
  answer = () => ({ status: 503 })
  for (let i = 0; i < 12; i++) { assert.equal(await hearNext(t.db, place, now), true); clock += 21_000 }
  assert.equal((await mine(id))!.status, 'open')
  answer = () => ({ status: 500 })
  let asks = 0
  const began = clock
  while ((await mine(id))!.status === 'open') { if (await hearNext(t.db, place, now)) asks++; clock += 10_000; assert.ok(asks < 50) }
  assert.ok(clock - began > 15 * 60_000, 'a restart of the speech program is outlived')
  assert.deepEqual([(await mine(id))!.status, (await mine(id))!.why, await pieces()], ['failed', 'speech-not-working', 0])
})

test('a stopped worker is no failed try; a broken file and silence are said at once', { skip }, async () => {
  const id = await add()
  const stop = new AbortController()
  stop.abort()
  await hearNext(t.db, place, now, stop.signal)
  assert.deepEqual(await t.q(`SELECT "tries","status" FROM "CoworkerSound" WHERE "id" = $1`, id), [{ tries: 0, status: 'open' }])
  clock += 30_000
  answer = () => ({ status: 422 })
  await hearNext(t.db, place, now)
  assert.deepEqual([(await mine(id))!.why, await pieces()], ['not-readable', 0])
  const quiet = await add()
  answer = () => ({ body: { lines: [], to: 60, of: 60 } })
  await hearNext(t.db, place, now)
  assert.deepEqual([(await mine(quiet))!.status, (await mine(quiet))!.why, (await mine(quiet))!.fileId], ['failed', 'no-words', null])
  // An answer that goes nowhere must not be asked for for ever.
  const loop = await add()
  answer = (a) => ({ body: { lines: [], to: a.from, of: 300 } })
  await hearNext(t.db, place, now)
  assert.deepEqual(await t.q(`SELECT "tries","status" FROM "CoworkerSound" WHERE "id" = $1`, loop), [{ tries: 1, status: 'open' }])
})

test('what is no recording, too much, and what belongs to somebody else', { skip }, async () => {
  const why = (r: RecordingResult): string => (r.ok ? 'ok' : r.why)
  for (const [b, want] of [[Buffer.alloc(0), 'empty'], [Buffer.from('%PDF-1.7 hello'), 'not-a-recording'], [Buffer.from('MZ not a sound at all'), 'not-a-recording'], [Buffer.from('ab'), 'not-a-recording']] as const) assert.equal(why(await addRecording(t.db, asha, 'x', b)), want)
  for (const head of ['\x1aE\xdf\xa3', 'fLaC', 'ID3', 'xxxxftypM4A ', 'RIFFxxxxWAVE', '\xff\xfb\x90\x00']) { const r = await addRecording(t.db, zoya, 'x', Buffer.concat([Buffer.from(head, 'latin1'), Buffer.alloc(50)]), new Date(clock)); assert.ok(r.ok, head); if (r.ok) await dropRecording(t.db, zoya, r.id) }
  const all = await Promise.all(Array.from({ length: 5 }, () => addRecording(t.db, asha, '../..\\evil\u202e.mp3', sound(), new Date(clock))))
  assert.deepEqual(all.map(why).sort(), ['ok', 'ok', 'ok', 'too-many-recordings', 'too-many-recordings'])
  const [one] = await recordings(t.db, asha)
  assert.equal(one!.name, 'evil')
  for (const who of [ravi, zoya]) { assert.deepEqual(await recordings(t.db, who), []); assert.equal(await dropRecording(t.db, who, one!.id), false) }
  assert.equal(await dropRecording(t.db, asha, one!.id), true)
  assert.equal((await recordings(t.db, asha)).length, 2)
})

test('deleted while it is written down: nothing comes of it. Old sound is wiped in any case', { skip }, async () => {
  const id = await add()
  let open = (): void => {}
  const hold = new Promise<void>((r) => { open = r })
  answer = () => ({ body: { lines: [{ at: 0, text: 'secret words' }], to: 60, of: 60 }, hold })
  const files = async () => (await t.q<{ n: number }>(`SELECT count(*)::int AS n FROM "CoworkerFile"`))[0]!.n
  const had = await files()
  const run = hearNext(t.db, place, now)
  while (asked.length < 1) await new Promise((r) => setTimeout(r, 10))
  await dropRecording(t.db, asha, id)
  open(); await run
  assert.equal(await files(), had)
  const old = await add()
  await wipeRecordings(t.db, new Date(clock + 11 * HOUR))
  assert.equal(await pieces(), 1)
  await wipeRecordings(t.db, new Date(clock + 13 * HOUR))
  assert.deepEqual([(await mine(old))!.why, await pieces()], ['took-too-long', 0])
  await wipeRecordings(t.db, new Date(clock + 25 * HOUR))
  assert.deepEqual(await recordings(t.db, asha), [])
})

test('the ear goes on by itself, survives an error, and stops', { skip }, async () => {
  const problems: string[] = []
  const id = await add()
  // The real clock is behind the one of these tests; an open recording without a lease is taken all the same.
  const ear = new Ear(t.db, place, (p) => { problems.push(p) })
  const run = ear.keepGoing(20)
  for (let i = 0; i < 400 && (await mine(id))!.status === 'open'; i++) await new Promise((r) => setTimeout(r, 20))
  ear.stop()
  await run
  assert.deepEqual([(await mine(id))!.status, problems], ['done', []])
  await new Ear(t.db, null, () => {}).keepGoing()
})

test('times stand about every minute, also over an hour, and nothing is lost between parts', () => {
  assert.equal(written('', [{ at: 3661, text: 'a' }, { at: 3700, text: 'b' }, { at: 3722, text: 'c' }]), '[1:01:01] a b\n[1:02:02] c')
  assert.equal(written('[0:00:00] a', [{ at: 30, text: 'b' }]), '[0:00:00] a b')
  assert.equal(written('x', []), 'x')
})

test('the text goes with a message into a job', { skip }, async () => {
  const id = await add()
  for (let i = 0; i < 3; i++) await hearNext(t.db, place, now)
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','q','q','q','http://x',true,1000000,4000,0,0,'{tools}',true) ON CONFLICT DO NOTHING`)
  const { Desk } = await import('../../../lib/coworkers/desk')
  const r = await new Desk({ db: t.db }).start(asha, { goal: 'Notes of the meeting', coworkerId: 'w05', modelId: 'q', files: [(await mine(id))!.fileId!] })
  assert.ok(r.ok, JSON.stringify(r))
  assert.equal(typeof attach, 'function')
})
