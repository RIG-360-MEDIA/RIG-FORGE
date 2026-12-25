// The person changes the words of an email on its card. The yes covers the new words, and only those go out.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { Desk } from '../../../lib/coworkers/desk'
import { editCard } from '../../../lib/coworkers/edit-card'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase() })
after(async () => { if (!skip) await t.close() })

const asha = { orgId: 'firm-a', userId: 'asha' }
const MAIL = { to: 'ravi@dealer.example', text: 'Dear Ravi, the price is 40 lakh.' }
const NEW = 'Dear Ravi, the price is 42 lakh.\nPlease call me.'
const script: Script = (h) => (h.turn === 1 ? [['mail.send', MAIL]] : 'It was sent to Ravi.')
async function open(say: Script = script) {
  const w = await makeWorld(t, say)
  const j = await w.job('Write to ravi@dealer.example what it costs')
  await w.drain()
  const desk = new Desk({ db: t.db, now: () => w.s.clock.ms })
  const card = async () => (await desk.waiting(asha))[0]!
  const edit = async (changes: Record<string, string>, who = asha, c?: { id: string; hash: string }) => editCard(t.db, who, c ?? (await card()), changes, w.s.clock.ms)
  return { w, j, desk, card, edit }
}
const rows = (jobId: string) => t.q<{ id: string; status: string; reason: string | null; requestKey: string; args: { text: string }; insteadOf: string | null }>(`SELECT * FROM "CoworkerAction" WHERE "jobId" = $1 AND "tool" = 'mail' ORDER BY "createdAt", "insteadOf" NULLS FIRST`, jobId)

test('the new words go out once, under one yes, and the coworker reads what it was in the end', { skip }, async () => {
  const { w, j, card, edit, desk } = await open()
  const first = await card()
  assert.deepEqual([first.mayEdit, first.edited], [['text'], []])
  const r = await edit({ text: NEW })
  assert.ok(r.ok)
  const now = await card()
  assert.deepEqual([now.id, now.hash, now.edited, (now.details as { text: string }).text, (now.details as { to: string }).to, now.needsDevice, now.expiresAt], [r.ok && r.id, r.ok && r.hash, ['text'], NEW, MAIL.to, first.needsDevice, first.expiresAt])
  assert.notEqual(now.hash, first.hash)
  assert.equal((await desk.waiting(asha)).length, 1)
  assert.equal(w.s.world.effects.length, 0, 'a change is no yes')
  // The old card is over: a yes to it does nothing.
  assert.equal((await w.approvals.approve('firm-a', 'asha', [{ id: first.id, hash: first.hash }])).ok, false)
  await w.sayYes()
  await w.drain()
  assert.deepEqual(w.faults, [])
  assert.deepEqual(w.s.world.effects.map((e) => (e.args as { text: string }).text), [NEW])
  const [old, next] = await rows(j.jobId)
  assert.deepEqual([old!.status, old!.reason, old!.args.text, next!.status, next!.insteadOf], ['cancelled', 'edited', MAIL.text, 'done', old!.id])
  assert.equal(old!.requestKey, `${next!.requestKey}#was-${old!.id}`)
  const [told, check] = w.heard.slice(1).map((h) => h.last)
  assert.match(told!, /The person changed the text on the card before they said yes/)
  assert.match(told!, /42 lakh/)
  // The last look names what went out, not the first wording.
  assert.match(check!, /What really ran:\n- mail\.send \{"text":"Dear Ravi, the price is 42 lakh/)
  assert.ok(!check!.includes('40 lakh'))
  assert.equal((await w.row(j.jobId)).status, 'done')
  const view = (await desk.job(asha, j.jobId))!
  assert.deepEqual(view.steps.map((s) => s.status), ['done'], 'the first wording is no step of its own')
  assert.deepEqual((await w.s.records('firm-a')).filter((x) => x.jobId === j.jobId).map((x) => x.event).filter((e) => ['asked', 'edited', 'approved', 'started', 'done'].includes(e)), ['asked', 'edited', 'approved', 'started', 'done'])
  assert.equal((await w.s.chain('firm-a')).ok, true)
})

test('changed twice, then no: nothing goes out, and the coworker hears the no once', { skip }, async () => {
  const { w, j, card, edit } = await open((h) => (h.turn === 1 ? [['mail.send', MAIL]] : 'I sent nothing.'))
  assert.ok((await edit({ text: NEW })).ok)
  assert.ok((await edit({ text: 'Third wording' })).ok)
  const c = await card()
  assert.equal((c.details as { text: string }).text, 'Third wording')
  assert.ok((await w.approvals.reject('firm-a', 'asha', c.id, 'Not today')).ok)
  await w.main.wakeAfterAnswer('firm-a', c.id)
  await w.drain()
  assert.equal(w.s.world.effects.length, 0)
  assert.deepEqual((await rows(j.jobId)).map((r) => r.status).sort(), ['cancelled', 'cancelled', 'rejected'])
  assert.equal(w.heard.filter((h) => /Not today/.test(h.last)).length, 1)
})

test('what cannot be done to a card', { skip }, async () => {
  const { w, card, edit } = await open()
  const c = await card()
  const why = async (...a: Parameters<typeof edit>) => { const r = await edit(...a); return r.ok ? 'ok' : r.why }
  assert.equal(await why({ to: 'other@dealer.example' }), 'cannot-be-changed')
  assert.equal(await why({ text: 'x', to: 'other@dealer.example' }), 'cannot-be-changed')
  assert.equal(await why({ __proto__x: 'x' }), 'cannot-be-changed')
  assert.equal(await why({}), 'nothing-changed')
  assert.equal(await why({ text: MAIL.text }), 'nothing-changed')
  assert.equal(await why({ text: ' \n ' }), 'empty')
  assert.equal(await why({ text: 'x'.repeat(50_001) }), 'too-long')
  assert.equal(await why({ text: NEW }, { orgId: 'firm-a', userId: 'ravi' }, c), 'not-your-decision')
  assert.equal(await why({ text: NEW }, { orgId: 'firm-b', userId: 'zoya' }, c), 'not-found')
  assert.equal(await why({ text: NEW }, asha, { id: c.id, hash: 'x' }), 'content-changed')
  assert.equal(await why({ text: NEW }, asha, { id: 'nothing', hash: c.hash }), 'not-found')
  assert.equal((await card()).hash, c.hash, 'none of that touched it')
  await w.sayYes()
  assert.equal(await why({ text: NEW }, asha, c), 'already-answered')
  const late = await open()
  const l = await late.card()
  late.w.s.clock.ms = l.expiresAt!.getTime()
  assert.deepEqual(await late.edit({ text: NEW }, asha, l), { ok: false, why: 'expired' })
  const stopped = await open()
  const s = await stopped.card()
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'stopped' WHERE "id" = $1`, stopped.j.jobId)
  assert.deepEqual(await stopped.edit({ text: NEW }, asha, s), { ok: false, why: 'job-not-active' })
})

test('a senior decides, but only the asker may change the words', { skip }, async () => {
  const { w, card, edit } = await open()
  const c = await card()
  await t.q(`UPDATE "CoworkerAction" SET "seniorUserId" = 'boss' WHERE "id" = $1`, c.id)
  assert.deepEqual(await edit({ text: NEW }, { orgId: 'firm-a', userId: 'boss' }, c), { ok: false, why: 'not-your-decision' })
  const desk = new Desk({ db: t.db, now: () => w.s.clock.ms })
  assert.deepEqual((await desk.waiting({ orgId: 'firm-a', userId: 'boss' })).map((x) => x.mayEdit), [[]])
  assert.ok((await edit({ text: NEW }, asha, c)).ok)
  const [forBoss] = await desk.waiting({ orgId: 'firm-a', userId: 'boss' })
  assert.deepEqual([(forBoss!.details as { text: string }).text, forBoss!.edited], [NEW, ['text']], 'the senior sees the new words')
})

test('what the person types counts as typed by them: an id number makes the job private, a password is pointed at, and hidden letters go', { skip }, async () => {
  const { w, j, card, edit } = await open()
  await t.q(`UPDATE "CoworkerJob" SET "label" = 0 WHERE "id" = $1`, j.jobId)
  await t.q(`ALTER TABLE "CoworkerAction" DISABLE TRIGGER USER`)
  await t.q(`UPDATE "CoworkerAction" SET "notes" = '[{"kind":"warn","text":"This address is new."}]'::jsonb, "nowhere" = '{40 lakh,7 March}' WHERE "status" = 'waiting' AND "jobId" = $1`, j.jobId)
  await t.q(`ALTER TABLE "CoworkerAction" ENABLE TRIGGER USER`)
  assert.ok((await edit({ text: 'Dear\u200b Ravi, the password: Blue-Lamp-77! My PAN is ABCDE1234F. See https://firm-page.example/tiles . It costs 40 lakh.' })).ok)
  const c = await card()
  assert.ok(!(c.details as { text: string }).text.includes('\u200b'))
  assert.deepEqual(c.nowhere, ['40 lakh'])
  assert.deepEqual([c.notes[0], c.notes.length], [{ kind: 'warn', text: 'This address is new.' }, 2])
  assert.match(c.notes[1]!.text, /password, code or key/)
  assert.ok((await w.row(j.jobId)).label >= 2, 'private now')
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerKnownValue" WHERE "jobId" = $1`, j.jobId)).length > 0, true)
  // The password is taken out again: its warning goes, the one about the address stays.
  assert.ok((await edit({ text: 'Dear Ravi, call me.' })).ok)
  assert.deepEqual((await card()).notes, [{ kind: 'warn', text: 'This address is new.' }])
})

test('twenty at once: one change wins, the others are told, and one card is left', { skip }, async () => {
  const { w, j, card } = await open()
  const c = await card()
  const all = await Promise.all(Array.from({ length: 20 }, (_, i) => editCard(t.db, asha, c, { text: `Wording ${i}` }, w.s.clock.ms)))
  assert.equal(all.filter((r) => r.ok).length, 1)
  assert.ok(all.every((r) => r.ok || r.why === 'already-answered'))
  assert.equal((await w.waiting()).length, 1)
  // A yes to the old words and a change of them at the same moment: never both.
  const now = await card()
  const [yes, change] = await Promise.all([w.s.yes('firm-a', 'asha', [now.id]), editCard(t.db, asha, now, { text: 'Last wording' }, w.s.clock.ms)])
  assert.notEqual(yes.ok, change.ok)
  assert.equal((await rows(j.jobId)).filter((r) => ['waiting', 'approved'].includes(r.status)).length, 1)
})
