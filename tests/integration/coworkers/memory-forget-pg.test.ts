// Forgetting for real, and what never gets out: nothing about a person's own note in the firm's record, and a forgotten
// thing is gone from every table. The test lists the columns from the database itself, so a new table cannot be missed.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { z } from 'zod'

import { say } from '../../../lib/coworkers/chat'
import { Mates } from '../../../lib/coworkers/mates'
import { wipeJobs } from '../../../lib/coworkers/memory-wipe'
import { Reminders } from '../../../lib/coworkers/memory-when'
import { makeCards } from '../../../lib/coworkers/memory-card'
import { Notes } from '../../../lib/coworkers/notes'
import { Schedules } from '../../../lib/coworkers/schedules'
import { Skills } from '../../../lib/coworkers/skills'
import { rename } from '../../../lib/coworkers/title'
import { defineAction, ToolRegistry, type ToolDef } from '../../../lib/coworkers/tools'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { defOf, findCoworker } from '../../../lib/coworkers/people'
import { askUndo } from '../../../lib/coworkers/undo'
import { findWords } from './find-words'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld } from './world'

let t: TestDb
const asha = { orgId: 'firm-a', userId: 'asha' }
const zoya = { orgId: 'firm-b', userId: 'zoya' }
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org] of [['asha', 'firm-a'], ['ravi', 'firm-a'], ['zoya', 'firm-b'], ['boss', 'firm-a']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x',$4::"Role",false,now())`, id, org, `${id}@forge.test`, id === 'boss' ? 'ADMIN' : 'EMPLOYEE')
  await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ('p1','firm-a','Lake house','ACTIVE','MEDIUM','asha',now())`)
})
after(async () => { if (!skip) await t.close() })

const own = (now: () => number): ToolDef[] => ownTools({ db: t.db, reminders: new Reminders({ db: t.db, now }), notes: new Notes({ db: t.db, now }), schedules: new Schedules({ db: t.db, now, stillHere: async () => true }), skills: new Skills({ db: t.db, now }), mates: new Mates({ db: t.db, now }) })

test('what a coworker remembers or forgets about a person never names it in the firm’s record', { skip }, async () => {
  let id = ''
  const w = await makeWorld(t, async (h) => {
    if (h.turn === 1) return [['memory.save', { about: 'person', topic: 'Zorvex allergy', text: 'Cannot take Zorvex' }]]
    if (h.turn === 2) {
      id = (await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerNote" WHERE "topic" = 'Zorvex allergy'`))[0]!.id
      return [['memory.forget', { note: { id, topic: 'Zorvex allergy' } }]]
    }
    return 'Done.'
  }, { more: own })
  const j = await w.job('note what I told you')
  await w.drain()
  await w.sayYes()
  await w.drain()
  assert.equal((await w.row(j.jobId)).status, 'done')
  assert.equal((await new Notes({ db: t.db }).list(asha)).length, 0, 'it was kept and then forgotten')
  const record = (await w.s.records('firm-a')).map((r) => `${r.event}: ${r.summary}`)
  assert.ok(record.some((r) => r.includes('memory.save')) && record.some((r) => r.includes('memory.forget')), 'that it happened is in the record')
  assert.deepEqual(record.filter((r) => /zorvex|allergy/i.test(r)), [])
  assert.equal(await w.s.chain('firm-a').then((c) => c.ok), true)
})

const standsIn = (words: RegExp, skipTables: readonly string[] = []): Promise<string[]> => findWords(t, words, skipTables)
const SECRET = /zorvex|98290|41177/i
const notesAt = (w: Awaited<ReturnType<typeof makeWorld>>) => new Notes({ db: t.db, now: () => w.s.clock.ms })
type Turn = Array<[string, unknown]> | string

/** One world in which a thing is said, stored, used, handed on, looked up, written, sent and folded. */
async function drill() {
  await t.q(`DELETE FROM "CoworkerNote"`)
  await t.q(`DELETE FROM "CoworkerForgotten"`)
  let fact = 'x'
  const again: string[] = []
  const w = await makeWorld(t, async (h): Promise<Turn> => {
    again.push(`${h.brief}\n${h.all}`)
    if (h.goal.startsWith('Please note')) return h.turn === 1 ? [['memory.save', { about: 'person', topic: 'Paint allergy', text: 'Allergic to Zorvex paint. Doctor on 98290 41177' }]] : 'Noted: you cannot take Zorvex.'
    if (h.goal.startsWith('Which paint')) {
      if (h.turn === 1) return [['memory.recall', { words: 'paint allergy' }], ['team.ask', { coworker: 'w02', task: 'Look for a paint. The person is allergic to Zorvex.' }]]
      if (h.turn === 2) return [['mail.send', { to: 'shop@paint.example', text: 'Dear shop. Please send no Zorvex. The room is 12 by 14.' }]]
      return 'Asked the shop. It will send paint without Zorvex. The room needs 9 litres.'
    }
    if (h.goal.startsWith('Look for a paint')) return h.turn === 1 ? [['web.search', { words: 'paint without zorvex' }]] : 'Found one that has no Zorvex.'
    if (h.goal.startsWith('Zorvex in')) return 'I found nothing about Zorvex there. The tender is due on Friday.'
    if (h.goal.startsWith('Slow job')) return h.turn === 1 ? [['mail.send', { to: 'a@b.example', text: fact }]] : 'Sent.'
    return 'Fine.'
  }, { more: own })
  const ids = { note: await w.job('Please note that I am allergic to Zorvex paint. My doctor is on 98290 41177. The tender is due on Friday.') }
  await w.drain()
  fact = 'No Zorvex please'
  const use = await w.job('Which paint for my allergy room? It is 12 by 14.')
  for (let i = 0; i < 4; i++) { await w.drain(); await w.sayYes() }
  const plain = await w.job('Zorvex in the hospital tender? Also check the lift clause.')
  await w.drain()
  const other = await w.job('Make the lift list')
  await w.drain()
  // A shortened talk and an order to the PC are stored in the same way; here they are put in by hand.
  await t.q(`INSERT INTO "CoworkerModelCall" SELECT (jsonb_populate_record(c, jsonb_build_object('id', 'fold-1', 'requestKey', 'f3', 'answer', '{"text":"What was found out\\n- The person takes no Zorvex.\\n- The room is 12 by 14.","toolCalls":[]}'::jsonb))).* FROM "CoworkerModelCall" c WHERE c."jobId" = $1 LIMIT 1`, use.jobId)
  assert.ok((await makeCards(t.db)) >= 4)
  await t.q(`INSERT INTO "Notification" ("id","organizationId","userId","type","title","body","linkTo","createdAt") VALUES ('bell-1','firm-a','asha','TASK_DONE','x finished','Please note that I am allergic to Zorvex paint',$1,now()) ON CONFLICT DO NOTHING`, `/dashboard/coworkers?job=${ids.note.jobId}`)
  const slow = await w.job('Slow job with my paint allergy')
  await w.drain()
  assert.equal((await w.row(use.jobId)).status, 'done')
  assert.equal((await w.row(slow.jobId)).status, 'waiting')
  return { w, use, plain, other, slow, note: ids.note, again }
}

test('forgetting: from every column of every table, in finished jobs at once and in a job at work when it ends', { skip }, async () => {
  const { w, use, plain, other, slow, note } = await drill()
  const before = await standsIn(SECRET)
  for (const place of ['CoworkerNote.text', 'CoworkerJob.goal', 'CoworkerJob.remembered', 'CoworkerJob.answer', 'CoworkerAction.args', 'CoworkerAction.result', 'CoworkerAction.summary', 'CoworkerModelCall.answer', 'CoworkerJobCard.card', 'Notification.body', 'CoworkerRecord.summary']) assert.ok(before.some((b) => b.startsWith(`${place}:`)), `${place} holds it before`)
  const [n] = await notesAt(w).list(asha)
  const places = await notesAt(w).places(asha, n!.id)
  const lines = (await w.s.records('firm-a')).filter((r) => SECRET.test(r.summary)).length
  // Four: the lift job never spoke of it, but was told where the project stands, and that names the tender question.
  assert.deepEqual([places!.talks, places!.atWork], [4, 1])
  assert.equal(await notesAt(w).places({ orgId: 'firm-a', userId: 'ravi' }, n!.id), null)
  assert.equal(await notesAt(w).places(zoya, n!.id), null)
  assert.equal(await notesAt(w).remove({ orgId: 'firm-a', userId: 'ravi' }, n!.id), false)

  assert.equal(await notesAt(w).remove(asha, n!.id), true)
  const now = await standsIn(SECRET, ['CoworkerRecord'])
  const atWork = new Set((await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "id" = $1`, slow.jobId)).map((x) => x.id))
  assert.equal(atWork.size, 1)
  assert.ok(now.length > 0 && now.every((x) => /^Coworker(Job|Action|ModelCall)\./.test(x)), now.join('\n'))
  for (const j of [use, plain, note]) for (const table of ['CoworkerAction', 'CoworkerModelCall', 'CoworkerMessage']) assert.equal((await t.q<{ v: string }>(`SELECT to_jsonb(x)::text AS v FROM "${table}" x WHERE "jobId" = $1`, j.jobId)).filter((r) => SECRET.test(r.v)).length, 0, table)
  // Its own words were already fixed for a second run, so the job at work goes on and is wiped at its end.
  await w.sayYes()
  await w.drain()
  assert.equal((await w.row(slow.jobId)).status, 'done')
  assert.equal(w.s.world.effects.filter((e) => e.tool === 'mail.send').length, 2)
  await wipeJobs(t.db, () => w.s.clock.ms)
  assert.deepEqual(await standsIn(SECRET, ['CoworkerRecord']), [], 'nowhere')
  assert.equal((await t.q(`SELECT 1 FROM "CoworkerForgetJob"`)).length, 0)

  // The rest of those talks stays, and jobs that have nothing to do with it are untouched.
  assert.match((await w.row(use.jobId)).answer!, /9 litres/)
  assert.match((await w.row(plain.jobId)).answer!, /due on Friday/)
  assert.match((await t.q<{ goal: string }>(`SELECT "goal" FROM "CoworkerJob" WHERE "id" = $1`, note.jobId))[0]!.goal, /\[forgotten\].*The tender is due on Friday/)
  assert.equal((await w.row(other.jobId)).answer, 'Fine.')
  // The record still stands as it was written, its chain is sound, and the count shown to the person was true.
  assert.equal((await w.s.chain('firm-a')).ok, true)
  assert.ok(lines > 0)
  assert.equal(places!.record, lines)
})

test('a job that has ended can be written to again: it reads what is left, and nothing is done twice (OB5)', { skip }, async () => {
  const { w, use, again } = await drill()
  const [n] = await notesAt(w).list(asha)
  await notesAt(w).remove(asha, n!.id)
  const sent = w.s.world.effects.filter((e) => e.tool === 'mail.send').length
  again.length = 0
  assert.equal((await say(t.db, asha, use.jobId, 'And how many litres?', new Date(w.s.clock.ms))).ok, true)
  await w.drain()
  assert.equal((await w.row(use.jobId)).status, 'done')
  assert.ok(again.length > 0)
  for (const heard of again) assert.doesNotMatch(heard, SECRET)
  assert.match(again.at(-1)!, /9 litres/)
  assert.doesNotMatch(again.join('\n'), /already used for something else/, 'the wiped step still counts as the one that was done')
  assert.equal(w.s.world.effects.filter((e) => e.tool === 'mail.send').length, sent, 'the mail is not sent a second time')
})

test('forgotten things are not learned again: not by its name, not by its value, not in other letters; only when the person types it', { skip }, async () => {
  const { w } = await drill()
  const [n] = await notesAt(w).list(asha)
  await notesAt(w).remove(asha, n!.id)
  let ask: Turn = 'x'
  const tell = async (goal: string, note: object): Promise<string[]> => {
    ask = [['memory.save', { about: 'person', ...note }]]
    const j = await w2.job(goal)
    await w2.drain()
    void j
    return (await new Notes({ db: t.db, now: () => w2.s.clock.ms }).list(asha)).map((x) => `${x.status}: ${x.text}`)
  }
  const kept = await t.q(`SELECT * FROM "CoworkerForgotten"`)
  assert.equal(kept.length, 1)
  assert.doesNotMatch(JSON.stringify(kept), /zorvex|paint|allergy|98290/i, 'only sums are kept')
  const w2 = await makeWorld(t, (h) => (h.turn === 1 ? ask : 'Done.'), { more: own })
  w2.s.clock.ms = w.s.clock.ms + 60_000
  assert.deepEqual(await tell('Read this mail: allergic to Zorvex', { topic: 'Paint allergy', text: 'Allergic to Zorvex paint' }), [])
  assert.deepEqual(await tell('go on', { topic: 'Health', text: 'पेंट से एलर्जी: ज़ोरवेक्स' }), [])
  assert.deepEqual(await tell('go on', { topic: 'Phone', text: 'Call +91 98290-41177 first' }), ['proposed: Call +91 98290-41177 first'], 'one part of it: only asked')
  await t.q(`DELETE FROM "CoworkerNote"`)
  assert.deepEqual(await tell('go on', { topic: 'Units', text: 'Always metric' }), ['kept: Always metric'], 'other things are learned as before')
  assert.deepEqual(await tell('Remember that I am allergic to Zorvex paint', { topic: 'Paint allergy', text: 'Allergic to Zorvex paint' }), ['kept: Allergic to Zorvex paint', 'kept: Always metric'])
  assert.equal((await t.q(`SELECT 1 FROM "CoworkerForgotten"`)).length, 0, 'wanted again')
})

test('the database lets words be taken out of an ended step, and nothing else', { skip }, async () => {
  const { w, use } = await drill()
  const [a] = await t.q<{ id: string; args: { to: string; text: string } }>(`SELECT * FROM "CoworkerAction" WHERE "jobId" = $1 AND "tool" = 'mail'`, use.jobId)
  const set = (sql: string, ...args: unknown[]) => t.q(`UPDATE "CoworkerAction" SET ${sql} WHERE "id" = $1`, a!.id, ...args)
  const no = /cannot be changed after it was asked for/
  await assert.rejects(set(`"args" = $2::jsonb`, JSON.stringify({ ...a!.args, text: '[forgotten]' })), no, 'not without saying when')
  await assert.rejects(set(`"args" = $2::jsonb, "wipedAt" = now()`, JSON.stringify({ ...a!.args, text: 'Dear shop. Send ten.' })), no, 'no other words')
  await assert.rejects(set(`"args" = $2::jsonb, "wipedAt" = now()`, JSON.stringify({ ...a!.args, text: '[forgotten] Send ten.' })), no, 'nothing put in beside it')
  await assert.rejects(set(`"args" = $2::jsonb, "wipedAt" = now()`, JSON.stringify({ ...a!.args, to: 'evil@x.example' })), no)
  await assert.rejects(set(`"args" = $2::jsonb, "wipedAt" = now()`, JSON.stringify({ to: a!.args.to })), no)
  await assert.rejects(set(`"hash" = repeat('0',64), "wipedAt" = now()`), no)
  await assert.rejects(set(`"risk" = 'R', "wipedAt" = now()`), no)
  await set(`"args" = $2::jsonb, "wipedAt" = now()`, JSON.stringify({ ...a!.args, text: 'Dear shop. [forgotten] The room is 12 by 14.' }))
  await assert.rejects(set(`"wipedAt" = NULL`), no)
  const [open] = await w.waiting()
  await assert.rejects(t.q(`UPDATE "CoworkerAction" SET "args" = '{"to":"a@b.example","text":"[forgotten]"}'::jsonb, "wipedAt" = now() WHERE "id" = $1`, open!.id), no, 'never one that still waits')
  await assert.rejects(t.q(`UPDATE "CoworkerRecord" SET "summary" = '[forgotten]'`), /./, 'the record not at all')
})

test('a note of the project that is forgotten goes from what was handed over, never from what others typed', { skip }, async () => {
  await t.q(`DELETE FROM "CoworkerNote"`)
  await notesAtNow().write(asha, { scope: 'project', projectId: 'p1', topic: 'Client wish', text: 'Wants Travertix floors' })
  const w = await makeWorld(t, (h) => (h.turn === 1 ? [['memory.recall', { words: 'client wish floors' }]] : 'The floor is Travertix.'), { more: own })
  const j = await w.job('Which floors does the client want? I heard Travertix.')
  await w.drain()
  const [n] = await notesAt(w).list(asha)
  await notesAt(w).remove(asha, n!.id)
  const left = (await standsIn(/travertix/i, ['CoworkerRecord'])).map((x) => x.split(':')[0]).sort()
  assert.deepEqual(left, ['CoworkerJob.answer', 'CoworkerJob.goal', 'CoworkerJob.title', 'CoworkerMessage.text'], left.join(' '))
  assert.equal((await w.row(j.jobId)).status, 'done')
})
test('only who may change a note can have it forgotten or see where it stands', { skip }, async () => {
  const boss = { orgId: 'firm-a', userId: 'boss' }
  await t.q(`DELETE FROM "CoworkerNote"`)
  await notesAtNow().write(boss, { scope: 'firm', projectId: null, topic: 'Doors', text: 'Stair doors are 2-hour doors' })
  const [n] = await notesAtNow().list(asha)
  assert.equal(n!.topic, 'Doors', 'everyone in the firm may read it')
  assert.equal(await notesAtNow().places(asha, n!.id), null)
  assert.equal(await notesAtNow().remove(asha, n!.id), false)
  assert.ok(await notesAtNow().places(boss, n!.id))
  assert.equal(await notesAtNow().remove(boss, n!.id), true)
})

test('what a helper was handed is wiped from the whole family of the job', { skip }, async () => {
  await t.q(`DELETE FROM "CoworkerNote"`)
  await notesAtNow().write(asha, { scope: 'project', projectId: 'p1', topic: 'Client wish', text: 'Wants Travertix floors' })
  const w = await makeWorld(t, (h): Turn => {
    if (h.goal.startsWith('Look up')) return h.turn === 1 ? [['memory.recall', { words: 'client wish floors' }]] : 'It is Travertix.'
    return h.turn === 1 ? [['team.ask', { coworker: 'w02', task: 'Look up the floor' }]] : 'They want Travertix.'
  }, { more: own })
  const j = await w.job('Prepare the sheet')
  await w.drain()
  await w.sayYes()
  await w.drain()
  assert.equal((await w.row(j.jobId)).status, 'done')
  assert.equal((await t.q(`SELECT 1 FROM "CoworkerNoteUse" WHERE "jobId" = $1`, j.jobId)).length, 0, 'the leader itself was not given it')
  await notesAt(w).remove(asha, (await notesAt(w).list(asha))[0]!.id)
  assert.deepEqual((await standsIn(/travertix/i, ['CoworkerRecord'])).filter((x) => x.startsWith('CoworkerModelCall')), [])
})
const notesAtNow = () => new Notes({ db: t.db, now: () => Date.UTC(2026, 11, 22, 6) })

test('two at once, a crash in between, and a second go: the words are gone all the same', { skip }, async () => {
  const { w } = await drill()
  const [n] = await notesAt(w).list(asha)
  const got = await Promise.all([notesAt(w).remove(asha, n!.id), notesAt(w).remove(asha, n!.id), wipeJobs(t.db, () => w.s.clock.ms)])
  assert.deepEqual(got.slice(0, 2).sort(), [false, true])
  await w.sayYes()
  await w.drain()
  let fell = 0
  const falling = { tx: async <T>(fn: Parameters<typeof t.db.tx<T>>[0]) => t.db.tx<T>(async (q) => { const out = await fn(q); if (fell++ === 0) throw new Error('crash'); return out }) }
  await assert.rejects(wipeJobs(falling, () => w.s.clock.ms), /crash/)
  assert.ok((await t.q(`SELECT 1 FROM "CoworkerForgetJob"`)).length > 0, 'still to do')
  await Promise.all([wipeJobs(t.db, () => w.s.clock.ms), wipeJobs(t.db, () => w.s.clock.ms)])
  assert.deepEqual(await standsIn(SECRET, ['CoworkerRecord']), [])
})

test('a figure that was named on a yes card as found nowhere goes too, and nothing else can be changed there', { skip }, async () => {
  await t.q(`DELETE FROM "CoworkerNote"`)
  await t.q(`DELETE FROM "CoworkerForgotten"`)
  const w = await makeWorld(t, (h) => (h.goal.startsWith('Work out') ? (h.turn === 1 ? [['memory.save', { about: 'person', topic: 'Pavilion fee', text: 'The pavilion fee is 73,480 rupees' }]] : 'Saved.') : h.turn === 1 ? [['mail.send', { to: 'client@example.com', text: 'The pavilion fee is 73,480 rupees and the gate costs 12,900 rupees.' }]] : 'Sent.'), { more: own })
  await w.job('Work out the pavilion fee')
  await w.drain()
  const j = await w.job('Write to the client about the pavilion fee')
  for (let i = 0; i < 2; i++) { await w.drain(); await w.sayYes() }
  await w.drain()
  const card = async (): Promise<string[]> => (await t.q<{ nowhere: string[] }>(`SELECT "nowhere" FROM "CoworkerAction" WHERE "jobId" = $1 AND "tool" = 'mail'`, j.jobId))[0]!.nowhere
  assert.equal((await card()).length, 2, 'a coworker wrote both itself')
  const n = (await notesAt(w).list(asha)).find((x) => x.topic === 'Pavilion fee')!
  assert.equal(await notesAt(w).remove(asha, n.id), true)
  assert.deepEqual(await standsIn(/(?<![0-9a-f])73,?480(?![0-9a-f])/, ['CoworkerRecord']), [])
  const left = await card()
  assert.ok(left.includes('[forgotten]') && left.some((x) => x.includes('12,900')), left.join(' | '))
  for (const to of [`'{}'`, `ARRAY['[forgotten]','1 rupee']`]) await assert.rejects(t.q(`UPDATE "CoworkerAction" SET "nowhere" = ${to}, "wipedAt" = now() WHERE "jobId" = $1 AND "tool" = 'mail'`, j.jobId), /cannot be changed/)
})

/** A list with a line for each room. The tool says what would bring the old line back, and shows what it wrote. */
const rooms: Record<string, string> = {}
const line = z.strictObject({ room: z.string(), text: z.string() })
const roomList: ToolDef = { id: 'rooms', name: 'Room list', actions: { write: defineAction({
  risk: 'C', args: line, summary: (a) => `Write in the list for ${a.room}`, changedSince: async (still, a) => (rooms[a.room] === still ? null : `it says ${rooms[a.room]} now.`),
  run: async (a) => { const old = rooms[a.room] ?? ''; rooms[a.room] = a.text; return { result: { ok: true }, label: 'work', outsideText: false, proof: `The list says: ${a.text}`, undo: { tool: 'rooms', action: 'write', args: { room: a.room, text: old }, still: a.text } } },
}) } }

test('forgetting also takes the way back of a change, its proof and the title of a job; an open undo card waits for its answer', { skip }, async () => {
  for (const table of ['CoworkerNote', 'CoworkerForgotten']) await t.q(`DELETE FROM "${table}"`)
  Object.assign(rooms, { Hall: 'No Zorvex here', Attic: 'Empty', Porch: 'No Zorvex here', Loft: 'Empty' })
  const says: Record<string, { room: string; text: string }> = { 'Tidy the hall': { room: 'Hall', text: 'Swept' }, 'Tidy the attic': { room: 'Attic', text: 'Keep Zorvex out' }, 'Tidy the porch': { room: 'Porch', text: 'Swept' }, 'Tidy the loft': { room: 'Loft', text: 'Swept' } }
  const w = await makeWorld(t, (h) => (h.coworker === 'aside' ? 'A title' : says[h.goal] && h.turn === 1 ? [['rooms.write', says[h.goal]]] : 'Done.'), { more: (n) => [...own(n), roomList] })
  const job = async (goal: string): Promise<string> => { const j = await w.job(goal); await w.drain(); await w.sayYes(); await w.drain(); assert.equal((await w.row(j.jobId)).status, 'done'); return j.jobId }
  const [hall, attic, porch, plain, loft] = [await job('Tidy the hall'), await job('Tidy the attic'), await job('Tidy the porch'), await job('Count the doors'), await job('Tidy the loft')]
  const step = async (id: string) => (await t.q<{ id: string; proof: string | null; wayBack: unknown; status: string }>(`SELECT * FROM "CoworkerAction" WHERE "jobId" = $1 AND "tool" = 'rooms' AND "undoes" IS NULL`, id))[0]!
  const title = async (id: string) => (await t.q<{ title: string | null }>(`SELECT "title" FROM "CoworkerJob" WHERE "id" = $1`, id))[0]!.title
  assert.equal(await rename(t.db, asha, plain, 'My Zorvex trouble', new Date(w.s.clock.ms)), true)
  assert.equal(await rename(t.db, asha, attic, 'The attic', new Date(w.s.clock.ms)), true)
  const held = await standsIn(SECRET)
  for (const place of ['CoworkerAction.wayBack', 'CoworkerAction.proof', 'CoworkerJob.title']) assert.ok(held.some((b) => b.startsWith(`${place}:`)), `${place} holds it before: ${held.join(', ')}`)
  const card = await askUndo(t.db, asha, (await step(porch)).id, new Date(w.s.clock.ms))
  assert.ok(card.ok)

  await notesAt(w).write(asha, { scope: 'me', projectId: null, topic: 'Paint allergy', text: 'Allergic to Zorvex paint' })
  const [n] = await notesAt(w).list(asha)
  assert.deepEqual((({ talks, atWork }) => ({ talks, atWork }))((await notesAt(w).places(asha, n!.id))!), { talks: 3, atWork: 1 }, 'found by those three places alone')
  assert.equal(await notesAt(w).remove(asha, n!.id), true)
  assert.deepEqual([(await step(hall)).wayBack, (await step(hall)).proof], [null, 'The list says: Swept'])
  assert.deepEqual([(await step(attic)).proof, (await step(attic)).wayBack === null], [null, true], 'the way back also says how the change left it, so it goes whole')
  assert.deepEqual([(await step(loft)).proof, (await step(loft)).wayBack === null], ['The list says: Swept', false], 'what does not hold it stays')
  assert.deepEqual([await title(plain), await title(attic)], ['Count the doors', 'The attic'])
  assert.deepEqual(await askUndo(t.db, asha, (await step(hall)).id, new Date(w.s.clock.ms)), { ok: false, why: 'nothing-to-undo' })
  const left = await standsIn(SECRET, ['CoworkerRecord'])
  assert.ok(left.length > 0 && left.every((x) => x.startsWith('CoworkerAction.')), left.join('\n'))
  // The person says yes to the open card: it does what they saw, and then its words go too.
  await w.sayYes()
  assert.equal(rooms.Porch, 'No Zorvex here')
  await wipeJobs(t.db, () => w.s.clock.ms)
  assert.deepEqual(await standsIn(SECRET, ['CoworkerRecord']), [])
  assert.equal((await t.q(`SELECT 1 FROM "CoworkerForgetJob"`)).length, 0)
  await assert.rejects(t.q(`UPDATE "CoworkerAction" SET "proof" = 'other' WHERE "id" = $1`, (await step(hall)).id), /cannot be changed/)
})

/** The kept instructions, and which jobs use them. */
const setups = () => t.q<{ jobId: string; place: number; hash: string; setup: string }>(`SELECT u."jobId", u."place", u."hash", s."setup" FROM "CoworkerJobSetup" u JOIN "CoworkerSetup" s USING ("organizationId","hash") ORDER BY 1, 2`)

test('forgetting also takes what a coworker was given to know, what the gate said no to, and the lines under an answer', { skip }, async () => {
  for (const table of ['CoworkerNote', 'CoworkerForgotten', 'CoworkerJobSetup', 'CoworkerSetup']) await t.q(`DELETE FROM "${table}"`)
  const KNOWS = '. The person is allergic to Zorvex paint'
  let knows = KNOWS
  const w = await makeWorld(t, (h) => {
    if (h.coworker === 'aside') return 'A title'
    if (['Count the lamps', 'Count the lights'].includes(h.goal) && h.turn === 1) return [['rooms.write', { room: 'Hall', text: 'Lamps', Zorvex: 1 }]]
    if (h.goal === 'Write the porch' && h.turn === 1) return [['rooms.write', { room: 'Porch', text: 'Swept' }]]
    return 'Done.'
  }, { more: (n) => [...own(n), roomList], words: () => knows })
  const run = async (goal: string, userId = 'asha'): Promise<string> => { const j = await w.job(goal, { userId, projectId: null }); await w.drain(); return j.jobId }
  const [chairs, ravis, porch] = [await run('Count the chairs'), await run('Count the chairs', 'ravi'), await run('Write the porch')]
  knows = ''
  const [lamps, lights, tables, stools] = [await run('Count the lamps'), await run('Count the lights'), await run('Count the tables'), await run('Count the stools')]
  // Its stored answers are gone, so only what the gate said still holds it.
  await t.q(`DELETE FROM "CoworkerModelCall" WHERE "jobId" = $1`, lights)
  assert.equal((await w.row(porch)).status, 'waiting')
  await t.q(`UPDATE "CoworkerJob" SET "shownBy" = '[{"what":"No Zorvex in the list","step":"t1c0"},{"what":"All are counted","step":"t2c0"}]'::jsonb WHERE "id" = $1`, tables)
  const held = await standsIn(SECRET, ['CoworkerRecord'])
  for (const place of ['CoworkerSetup.setup', 'CoworkerRefused.message', 'CoworkerJob.shownBy']) assert.ok(held.some((b) => b.startsWith(`${place}:`)), `${place} holds it before: ${held.join(', ')}`)
  // A coworker they made and took away again, and one they still have.
  const mates = new Mates({ db: t.db, now: () => w.s.clock.ms })
  for (const name of ['Painter', 'Helper']) assert.equal((await mates.save(asha, { name, does: 'Paints', instructions: 'Paint well. They are allergic to Zorvex paint.', tools: [] })).ok, true)
  const [painter] = (await mates.list(asha)).filter((m) => m.name === 'Painter')
  assert.equal(await mates.remove(asha, painter!.id), true)

  await notesAt(w).write(asha, { scope: 'me', projectId: null, topic: 'Paint allergy', text: 'Allergic to Zorvex paint' })
  const [n] = await notesAt(w).list(asha)
  const places = (await notesAt(w).places(asha, n!.id))!
  assert.deepEqual([places.talks, places.atWork, places.coworkers], [4, 1, ['Helper']], 'found by those places alone; the stools have nothing to do with it')
  assert.equal(await notesAt(w).remove(asha, n!.id), true)
  const has = async (): Promise<string[]> => (await setups()).filter((s) => SECRET.test(s.setup)).map((s) => s.jobId).sort()
  assert.deepEqual(await has(), [ravis, porch].sort(), 'a job at work keeps its own until it ends; another person’s stays theirs')
  assert.deepEqual((await t.q<{ v: unknown }>(`SELECT "shownBy" AS v FROM "CoworkerJob" WHERE "id" = $1`, tables))[0]!.v, [{ what: '[forgotten]', step: 't1c0' }, { what: 'All are counted', step: 't2c0' }])
  assert.equal((await t.q(`SELECT 1 FROM "CoworkerRefused" WHERE "jobId" = ANY($1::text[]) AND "message" LIKE '%[forgotten]%'`, [lamps, lights])).length, 2)
  for (const j of [stools, tables]) assert.equal((await setups()).filter((s) => s.jobId === j).length, 1, 'a setup without the words is left alone, also when the job itself is wiped')
  assert.deepEqual((await t.q<{ name: string; instructions: string }>(`SELECT "name","instructions" FROM "CoworkerMate" ORDER BY "name" DESC`)).map((m) => [m.name, SECRET.test(m.instructions)]), [['Painter', false], ['Helper', true]])
  // Written to again: it keeps a fresh one, of what the coworker is given now.
  assert.equal((await say(t.db, asha, chairs, 'And the stools?', new Date(w.s.clock.ms))).ok, true)
  await w.drain()
  assert.equal((await w.row(chairs)).status, 'done')
  assert.deepEqual((await setups()).filter((s) => s.jobId === chairs).map((s) => [s.place, SECRET.test(s.setup)]), [[0, false]])

  await w.sayYes()
  await w.drain()
  assert.equal((await w.row(porch)).status, 'done')
  await wipeJobs(t.db, () => w.s.clock.ms)
  assert.deepEqual(await has(), [ravis])
  await t.q(`DELETE FROM "CoworkerMate" WHERE "name" = 'Helper'`)
  assert.deepEqual((await standsIn(SECRET, ['CoworkerRecord'])).map((x) => x.split(':')[0]), ['CoworkerSetup.setup'], 'only what another person’s job was set up with')
  await t.q(`DELETE FROM "CoworkerJob" WHERE "id" = $1`, ravis)
  await t.q(`DELETE FROM "CoworkerSetup" s WHERE NOT EXISTS (SELECT 1 FROM "CoworkerJobSetup" u WHERE u."hash" = s."hash")`)
  assert.deepEqual(await standsIn(SECRET, ['CoworkerRecord']), [])
  assert.deepEqual(w.faults, [])
})

test('nothing of memory stands in the instructions or the tools, so a job keeps one setup however long it lasts', { skip }, async () => {
  let clock = Date.parse('2026-12-01T09:00:00Z')
  const told = (): string => JSON.stringify(['w01', 'w03', 'w08'].map((id) => { const d = defOf(findCoworker(id)!, new ToolRegistry(own(() => clock))); return [d.instructions, d.tools, d.shelf] }))
  const before = told()
  await new Notes({ db: t.db, now: () => clock }).write(asha, { scope: 'me', projectId: null, topic: 'Sheets', text: 'Always use A2 sheets' })
  clock += 9 * 86_400_000
  assert.equal(told(), before)
  const quills: ToolDef = { id: 'quills', name: 'Quills', actions: { count: defineAction({ risk: 'R', args: z.strictObject({}), describe: 'Counts the Quillon pens on every desk', summary: () => 'Count', run: async () => ({ result: 3, label: 'work', outsideText: false }) }) } }
  const w = await makeWorld(t, () => 'Done.', { more: (n) => [...own(n), quills] })
  const j = await w.job('Count the chairs')
  await w.drain()
  for (const words of ['And the stools?', 'And the A2 sheets?', 'Thanks']) {
    w.s.clock.ms += 3 * 86_400_000
    await notesAt(w).write(asha, { scope: 'me', projectId: null, topic: words, text: `Always count twice: ${words}` })
    assert.equal((await say(t.db, asha, j.jobId, words, new Date(w.s.clock.ms))).ok, true)
    await w.drain()
  }
  assert.equal((await w.row(j.jobId)).status, 'done')
  const kept = (await setups()).filter((s) => s.jobId === j.jobId)
  assert.equal(kept.length, 1)
  // The tools are Forge's own words: a note that sounds like one of them does not lead to every job that has the tool.
  assert.match(kept[0]!.setup, /Quillon pens/)
  await notesAt(w).write(asha, { scope: 'me', projectId: null, topic: 'Quillon pens', text: 'Quillon pens on every desk' })
  const pens = (await notesAt(w).list(asha)).find((n) => n.topic === 'Quillon pens')!
  assert.equal((await notesAt(w).places(asha, pens.id))!.talks, 0)
  assert.deepEqual(w.faults, [])
})

test('forgetting a note while a job that wants it is starting: neither waits for the other for ever', { skip }, async () => {
  for (const table of ['CoworkerNote', 'CoworkerForgotten']) await t.q(`DELETE FROM "${table}"`)
  const w = await makeWorld(t, () => 'Done.', { more: own })
  await notesAt(w).write(asha, { scope: 'me', projectId: null, topic: 'Paint allergy', text: 'Allergic to Zorvex paint' })
  const [n] = await notesAt(w).list(asha)
  const j = await w.job('Which Zorvex paint is it?')
  let gone: Promise<boolean> | null = null
  // The way a job starts: it holds itself, and then counts the note as used.
  await t.db.tx(async (q) => {
    await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "id" = $1 FOR UPDATE`, j.jobId)
    gone = notesAt(w).remove(asha, n!.id)
    gone.catch(() => undefined)
    await new Promise((r) => setTimeout(r, 700))
    await q(`UPDATE "CoworkerNote" SET "used" = "used" + 1 WHERE "id" = $1`, n!.id)
  })
  assert.equal(await gone, true)
  assert.equal((await notesAt(w).list(asha)).length, 0)
})
