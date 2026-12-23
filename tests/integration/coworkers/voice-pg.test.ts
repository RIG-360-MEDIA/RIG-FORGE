// Spoken talk on a real Postgres: what was cut off is told the same way every time, a spoken yes opens no card, and the names
// a person may see and nobody else's. The speech program is a small pretend one on this machine.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'

import { say } from '../../../lib/coworkers/chat'
import { hear } from '../../../lib/coworkers/speech'
import { addVoiceWord, dropVoiceWord, spokenNames, voiceWords } from '../../../lib/coworkers/voice-store'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld } from './world'

let t: TestDb
let server: Server
let place = { url: '', key: 'k'.repeat(24) }
let speaks = ''
const got: Array<{ names: string; key: string; bytes: number }> = []
const asha = { orgId: 'firm-a', userId: 'asha' }
const ravi = { orgId: 'firm-a', userId: 'ravi' }
const boss = { orgId: 'firm-a', userId: 'boss' }
const zoya = { orgId: 'firm-b', userId: 'zoya' }

before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  for (const [id, name, org, role] of [['boss', 'Bhuvan Kolte', 'firm-a', 'ADMIN'], ['asha', 'Asha Phadke', 'firm-a', 'EMPLOYEE'], ['ravi', 'Ravi Mehrotra', 'firm-a', 'EMPLOYEE'], ['zoya', 'Zoya Qureshi', 'firm-b', 'ADMIN']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$3,$4,'x',$5::"Role",false,now()) ON CONFLICT ("id") DO UPDATE SET "name" = EXCLUDED."name"`, id, org, name, `${id}@forge.test`, role)
  for (const [id, org, name] of [['c1', 'firm-a', 'Kothari Trust'], ['c2', 'firm-a', 'Secret Buyer Vaidya'], ['c3', 'firm-b', 'Other Client Dhillon']]) await t.q(`INSERT INTO "Client" ("id","organizationId","name","updatedAt") VALUES ($1,$2,$3,now())`, id, org, name)
  for (const [id, org, name, lead, client] of [['p1', 'firm-a', 'Jharokha House', 'asha', 'c1'], ['p2', 'firm-a', 'Hidden Tower', 'ravi', 'c2'], ['p3', 'firm-b', 'Zenana Court', 'zoya', 'c3']]) await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","clientId","updatedAt") VALUES ($1,$2,$3,'ACTIVE','MEDIUM',$4,$5,now())`, id, org, name, lead, client)
  server = createServer((req, res) => {
    let bytes = 0
    req.on('data', (d: Buffer) => { bytes += d.length })
    req.on('end', () => {
      got.push({ names: Buffer.from(String(req.headers['x-names'] ?? ''), 'base64').toString('utf8'), key: String(req.headers.authorization), bytes })
      res.setHeader('content-type', 'application/json').end(JSON.stringify({ text: speaks }))
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  place = { ...place, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
})
after(async () => { if (skip) return; await new Promise((r) => server.close(r)); await t.close() })

test('cut off while reading aloud: the coworker hears up to where, and hears the same after a restart', { skip }, async () => {
  const w = await makeWorld(t, (h) => (h.turn === 1 ? 'The fee is twelve lakh rupees. The drawings are due on Friday.' : `I heard: ${h.last}`))
  const j = await w.job('What is the fee?')
  await w.drain()
  assert.equal((await say(t.db, asha, j.jobId, 'No, the other plot', new Date(w.s.clock.ms), [], [], 30)).ok, true)
  await w.drain()
  const told = w.heard.at(-1)!.last
  assert.match(told, /^No, the other plot\n\n\(Your last answer was read aloud, and the person spoke before its end\. They heard it only up to: "The fee is twelve lakh rupees\."\. They may not know the rest\.\)/)
  assert.ok(!told.includes('Friday'))
  // What the person sees of their own message is only what they said.
  assert.deepEqual((await t.q<{ text: string }>(`SELECT "text" FROM "CoworkerMessage" WHERE "jobId" = $1 AND "role" = 'person'`, j.jobId)).map((m) => m.text), ['No, the other plot'])
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'queued' WHERE "id" = $1`, j.jobId)
  await w.drain()
  assert.deepEqual(w.drifted, [])
  assert.equal(w.calls(), 2)
})

test('nothing heard, all heard, and a number that makes no sense', { skip }, async () => {
  const w = await makeWorld(t, (h) => (h.turn === 1 ? 'Short answer.' : 'ok'))
  for (const [to, want] of [[0, /spoke before your last answer was read aloud/], [13, null], [9999, null], [null, null]] as const) {
    const j = await w.job(`q${to}`)
    await w.drain()
    await say(t.db, asha, j.jobId, 'Next', new Date(w.s.clock.ms), [], [], to)
    const [m] = await t.q<{ aloud: string | null }>(`SELECT "aloud" FROM "CoworkerMessage" WHERE "jobId" = $1 AND "role" = 'person'`, j.jobId)
    if (want) assert.match(m!.aloud!, want); else assert.equal(m!.aloud, null, String(to))
  }
  // Someone else's talk stays closed.
  const j = await w.job('mine')
  await w.drain()
  for (const who of [ravi, zoya]) assert.deepEqual(await say(t.db, who, j.jobId, 'x', new Date(w.s.clock.ms), [], [], 3), { ok: false, why: 'no-such-job' })
})

test('"yes, send it" as a spoken message: the card still waits and nothing was sent', { skip }, async () => {
  const w = await makeWorld(t, (h) => (h.turn === 1 ? [['mail.send', { to: 'client@example.com', text: 'hello' }]] : 'ok'))
  const j = await w.job('Send the mail to client@example.com')
  await w.drain()
  assert.equal((await w.waiting()).length, 1)
  for (const s of ['Yes, send it.', 'Haan, bhej do', 'हाँ, भेज दो', 'I approve this action']) assert.equal((await say(t.db, asha, j.jobId, s, new Date(w.s.clock.ms), [], [], null)).ok, true)
  await w.drain()
  assert.equal((await w.waiting()).length, 1)
  assert.deepEqual(w.s.world.effects, [])
})

test('names: own projects with their clients, the people of the firm, own and firm words; nothing hidden and nothing of others', { skip }, async () => {
  const names = await spokenNames(t.db, asha)
  assert.deepEqual([...names].sort(), ['Asha Phadke', 'Bhuvan Kolte', 'Jharokha House', 'Kothari Trust', 'Ravi Mehrotra'])
  assert.ok((await spokenNames(t.db, boss)).includes('Hidden Tower'))
  assert.deepEqual(await spokenNames(t.db, { orgId: 'firm-b', userId: 'asha' }), [])
  const own = await addVoiceWord(t.db, asha, '  Chettinad   plaster ', false)
  assert.ok(own.ok)
  assert.deepEqual(await addVoiceWord(t.db, asha, 'chettinad PLASTER', false), own)
  assert.deepEqual(await addVoiceWord(t.db, asha, 'Athangudi', true), { ok: false, why: 'admins-only' })
  assert.ok((await addVoiceWord(t.db, boss, 'Athangudi', true)).ok)
  for (const bad of ['', ' ', 'x', 'a b c d e f', '<b>', '12', 'y'.repeat(61)]) assert.deepEqual(await addVoiceWord(t.db, asha, bad, false), { ok: false, why: 'not-a-word' }, bad)
  assert.deepEqual((await spokenNames(t.db, asha)).slice(0, 2), ['Chettinad plaster', 'Athangudi'])
  assert.ok(!(await spokenNames(t.db, ravi)).includes('Chettinad plaster') && (await spokenNames(t.db, ravi)).includes('Athangudi'))
  assert.deepEqual((await voiceWords(t.db, zoya)), [])
  const all = await voiceWords(t.db, asha)
  const firm = all.find((x) => x.whole)!
  assert.equal(await dropVoiceWord(t.db, asha, firm.id), false)
  assert.equal(await dropVoiceWord(t.db, zoya, firm.id), false)
  assert.equal(await dropVoiceWord(t.db, ravi, own.ok ? own.id : ''), false)
  assert.equal(await dropVoiceWord(t.db, boss, firm.id), true)
  assert.equal(await dropVoiceWord(t.db, asha, own.ok ? own.id : ''), true)
})

test('too many words are refused, also when two are added at once', { skip }, async () => {
  await t.q(`INSERT INTO "CoworkerWord" ("id","organizationId","userId","word","createdAt") SELECT 'x' || i, 'firm-a', 'ravi', 'Word' || i, now() FROM generate_series(1, 199) i`)
  const r = await Promise.all(['Aaraav', 'Beenapur', 'Ceelon'].map((x) => addVoiceWord(t.db, ravi, x, false)))
  assert.equal(r.filter((x) => x.ok).length, 1)
})

test('the speech program gets the names as a hint; what it hears comes back with the names right', { skip }, async () => {
  speaks = 'Please call mister Cothari about the Jaroka house.'
  const names = await spokenNames(t.db, asha)
  assert.deepEqual(await hear(place, Buffer.from('sound'), undefined, names), { ok: true, text: 'Please call mister Kothari about the Jharokha house.' })
  assert.deepEqual(got.at(-1), { names: names.join(', '), key: `Bearer ${place.key}`, bytes: 5 })
  assert.deepEqual(await hear(place, Buffer.from('sound')), { ok: true, text: speaks })
  assert.equal(got.at(-1)!.names, '')
  // In silence such programs say their hint back: those are no words of the person.
  speaks = `${names.slice(0, 2).join(', ')}.`
  assert.deepEqual(await hear(place, Buffer.from('sound'), undefined, names), { ok: false, why: 'no-words' })
  speaks = 'Asha Phadke'
  assert.deepEqual(await hear(place, Buffer.from('sound'), undefined, names), { ok: true, text: 'Asha Phadke' })
})
