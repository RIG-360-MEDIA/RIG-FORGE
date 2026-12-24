// Memory beside models, skills and standing work: whose words count as typed, what gets a card, what a changed card
// teaches, what two compared models are told, and what never reaches the firm's record.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { Desk } from '../../../lib/coworkers/desk'
import { editCard } from '../../../lib/coworkers/edit-card'
import { lookAgain } from '../../../lib/coworkers/memory-again'
import { makeCards, whereWeAre } from '../../../lib/coworkers/memory-card'
import { memoryCare } from '../../../lib/coworkers/memory-care'
import { Habits } from '../../../lib/coworkers/memory-habit'
import { learnOnce } from '../../../lib/coworkers/memory-learn'
import { atMessage, atStart } from '../../../lib/coworkers/memory-moment'
import { myDrafts } from '../../../lib/coworkers/memory-trust'
import { saidIn } from '../../../lib/coworkers/memory-typed'
import { Notes } from '../../../lib/coworkers/notes'
import { makeOffer, Offers } from '../../../lib/coworkers/offers'
import { writeNotes } from '../../../lib/coworkers/standing'
import { startJob } from '../../../lib/coworkers/start'
import { findWords } from './find-words'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld } from './world'

let t: TestDb
const asha = { orgId: 'firm-a', userId: 'asha' }
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now())`)
  await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ('asha','firm-a','asha','asha@forge.test','x','EMPLOYEE'::"Role",false,now())`)
  await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ('p1','firm-a','Lake house','ACTIVE','MEDIUM','asha',now())`)
})
after(async () => { if (!skip) await t.close() })

const REST = 'The drawings for the second floor are ready. Please send your remarks soon so that we can begin.'
const dear = `Dear Sir,\n\n${REST}\n\nRegards,\nAsha`
const namaste = `Namaste,\n\n${REST}\n\nRegards,\nAsha`
const make = async () => {
  for (const table of ['CoworkerNote', 'CoworkerForgotten', 'CoworkerHabit', 'CoworkerDraftMark', 'CoworkerJobCard', 'CoworkerLearn', 'CoworkerSchedule', 'CoworkerOffer']) await t.q(`DELETE FROM "${table}"`)
  // Jobs of the tests before are put out of sight: a job with a check is no work of the person.
  await t.q(`UPDATE "CoworkerJob" SET "checkId" = 'old', "status" = CASE WHEN "status" = 'done' THEN 'done' ELSE 'stopped' END`)
  let drafts: string[] = []
  const w = await makeWorld(t, (h) => (h.turn <= drafts.length ? [['mail.send', { to: 'client@example.com', text: drafts[h.turn - 1]! }]] : 'Sent.'))
  const now = (): number => w.s.clock.ms
  const notes = new Notes({ db: t.db, now })
  const care = memoryCare({ db: t.db, now })
  const desk = new Desk({ db: t.db, now })
  const card = async () => (await desk.waiting(asha))[0]!
  const edit = async (text: string): Promise<void> => { const c = await card(); const r = await editCard(t.db, asha, { id: c.id, hash: c.hash }, { text }, now()); assert.ok(r.ok, JSON.stringify(r)) }
  /** One letter: each step is a new wording by the person, or a no after which the coworker writes the next one. */
  const letter = async (texts: string[], steps: Array<{ write: string } | 'no'>): Promise<string> => {
    drafts = texts
    const j = await w.job('Write to the client')
    await w.drain()
    for (const s of steps) {
      if (s !== 'no') { await edit(s.write); continue }
      const c = await card()
      assert.ok((await w.approvals.reject('firm-a', 'asha', c.id, 'not like this')).ok)
      await w.main.wakeAfterAnswer('firm-a', c.id)
      await w.drain()
    }
    await w.sayYes()
    await w.drain()
    assert.equal((await w.row(j.jobId)).status, 'done')
    w.s.clock.ms += 1000
    await care()
    return j.jobId
  }
  return { w, now, notes, care, letter, habits: new Habits({ db: t.db, notes }) }
}
const events = (event: string) => t.q<{ summary: string }>(`SELECT "summary" FROM "CoworkerRecord" WHERE "event" = $1 ORDER BY "seq" DESC`, event)

test('words the person changes on a card are asked about after the second time, like a no and a new draft', { skip }, async () => {
  const x = await make()
  await x.letter([dear], [{ write: namaste }])
  assert.deepEqual(await x.habits.list(asha), [], 'once may be a mood')
  // Written in twice on the same card: what counts is what the coworker had asked with, and what went out.
  const second = await x.letter([dear], [{ write: dear.replace('Sir', 'Madam') }, { write: namaste }])
  const list = await x.habits.list(asha)
  assert.deepEqual(list.map((h) => [h.question, h.rule, h.jobId]), [['Two times you had the greeting "Dear Sir" changed to "Namaste" in emails. Always do this?', 'Begin emails with "Namaste", not with "Dear Sir".', second]])
  assert.equal((await x.notes.list(asha)).length, 0, 'nothing is a rule before the yes')
  const [d] = await myDrafts(t.db, asha, new Date(x.now()))
  assert.deepEqual([d!.drafts, d!.asWritten, d!.small + d!.large, d!.notUsed], [2, 0, 2, 0], 'a draft the person wrote in was not sent as it was written')
  assert.deepEqual(x.w.faults, [])
})

test('a card that was changed and then refused still shows how the coworker had begun', { skip }, async () => {
  const x = await make()
  for (let i = 0; i < 2; i++) await x.letter([dear, namaste], [{ write: dear.replace('Sir', 'Madam') }, 'no'])
  assert.deepEqual((await x.habits.list(asha)).map((h) => h.rule), ['Begin emails with "Namaste", not with "Dear Sir".'])
  // Nothing changed by anybody teaches nothing.
  const y = await make()
  for (let i = 0; i < 2; i++) await y.letter([dear], [])
  assert.deepEqual(await y.habits.list(asha), [])
  assert.deepEqual((await myDrafts(t.db, asha, new Date(y.now()))).map((d) => [d.drafts, d.asWritten]), [[2, 2]])
})

test('forgetting reaches the first wording of a changed card, and the step stays sound', { skip }, async () => {
  const x = await make()
  const job = await x.letter([`${dear}\nWe use Zorvex paint.`], [{ write: `${dear}\nWe use Zorvex paint, two coats.` }, { write: `${dear}\nZorvex paint it is.` }])
  const rows = () => t.q<{ status: string; reason: string | null; edited: string[] | null; insteadOf: string | null; text: string; wiped: boolean }>(`SELECT "status","reason","edited","insteadOf","args"->>'text' AS text,"wipedAt" IS NOT NULL AS wiped FROM "CoworkerAction" WHERE "jobId" = $1 ORDER BY "requestKey"`, job)
  assert.deepEqual((await rows()).map((r) => [r.status, r.reason]).sort(), [['cancelled', 'edited'], ['cancelled', 'edited'], ['done', 'send']])
  const before = await rows()
  assert.ok((await x.notes.write(asha, { scope: 'me', projectId: null, topic: 'Paint', text: 'Allergic to Zorvex paint' })).ok)
  x.w.s.clock.ms += 1
  assert.equal(await x.notes.remove(asha, (await x.notes.list(asha))[0]!.id), true)
  await x.care()
  assert.deepEqual(await findWords(t, /zorvex/i, ['CoworkerRecord']), [])
  const now = await rows()
  assert.ok(now.every((r) => r.wiped && r.text.startsWith('Dear Sir')))
  assert.deepEqual(now.map((r) => [r.status, r.reason, r.edited, r.insteadOf]), before.map((r) => [r.status, r.reason, r.edited, r.insteadOf]), 'which one took the place of which stays readable')
  assert.equal((await x.w.s.chain('firm-a')).ok, true)
  // A draft with a hole in it teaches nothing.
  await t.q(`UPDATE "CoworkerJobCard" SET "habitsAt" = NULL`)
  await x.care()
  assert.deepEqual(await t.q(`SELECT * FROM "CoworkerHabit"`), [])
})

test('the first words of a job that a card or a board began are nobody’s typed words, and nothing is learned from them', { skip }, async () => {
  const x = await make()
  const start = async (over: { notTyped?: { label: number; fromOutside: boolean }; parts?: unknown }, goal = 'Remember that I like short mails'): Promise<string> => {
    const r = await t.db.tx((q) => startJob(q, asha, { goal, coworkerId: 'w01', modelId: 'qwen', projectId: null, ...over }, new Date(x.now())))
    assert.ok(r.ok, JSON.stringify(r))
    await t.q(`UPDATE "CoworkerJob" SET "status" = 'done', "updatedAt" = "createdAt" WHERE "id" = $1`, r.id)
    return r.id
  }
  const read: string[] = []
  const ask = async (_w: unknown, _k: string, a: { messages: ReadonlyArray<{ text: string }> }) => { read.push(a.messages.map((m) => m.text).join('\n')); return { ok: true as const, reply: { text: '[]', toolCalls: [], finish: 'stop' as const, tokensIn: 1, tokensOut: 1 } } }
  const learn = (): Promise<unknown> => learnOnce({ db: t.db, notes: x.notes, ask: ask as never, now: x.now })
  const card = await start({ notTyped: { label: 0, fromOutside: false } })
  x.w.s.clock.ms += 3_600_000
  await learn()
  assert.deepEqual([read, await t.q(`SELECT "jobId" FROM "CoworkerLearn"`)], [[], []], 'not even taken up')
  // The person writes in it later: that is read, and the words of the card are not.
  await t.q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","createdAt") VALUES ('m-own','firm-a',$1,'person','Always write the date first',$2::timestamptz)`, card, new Date(x.now()).toISOString())
  x.w.s.clock.ms += 3_600_000
  await learn()
  assert.ok(read.length > 0 && read.every((r) => r.includes('the date first') && !r.includes('short mails')))
  assert.deepEqual((await t.db.tx((q) => saidIn(q, 'firm-a', 'asha', card))).map((s) => s.id), ['m-own'])
  // A person who types is heard, also with a link among the words.
  read.length = 0
  const typed = await start({})
  const mixed = await start({ parts: [{ from: 0, to: 14, how: 'typed' }, { from: 14, to: 32, how: 'link' }] }, 'Remember this https://a.example/x')
  assert.equal((await t.db.tx((q) => saidIn(q, 'firm-a', 'asha', mixed))).length, 1)
  assert.equal((await t.db.tx((q) => saidIn(q, 'firm-a', 'asha', typed)))[0]!.typed[0], 'Remember that I like short mails')
  x.w.s.clock.ms += 3_600_000
  await learn()
  assert.ok(read.length > 0)
})

test('a job that reads a document or tries out a skill is no work of the person: no card, no line in the project', { skip }, async () => {
  const x = await make()
  const kinds = ['learn', 'trial', 'wording', 'book', 'run', 'card'] as const
  for (const kind of kinds) {
    const j = await x.w.job(`Job for ${kind}`, { projectId: 'p1' })
    await t.q(`UPDATE "CoworkerJob" SET "status" = 'done', "standing" = $2::jsonb WHERE "id" = $1`, j.jobId, JSON.stringify({ kind }))
  }
  const plain = await x.w.job('Job by hand', { projectId: 'p1' })
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'done' WHERE "id" = $1`, plain.jobId)
  await t.q(`UPDATE "CoworkerPerson" SET "memoryOn" = true WHERE "userId" = 'asha'`)
  await makeCards(t.db)
  assert.deepEqual((await t.q<{ goal: string }>(`SELECT j."goal" FROM "CoworkerJobCard" c JOIN "CoworkerJob" j ON j."id" = c."jobId" WHERE j."projectId" = 'p1' ORDER BY 1`)).map((r) => r.goal), ['Job by hand', 'Job for card', 'Job for run'])
  const { text } = await t.db.tx((q) => whereWeAre(q, { id: 'new', organizationId: 'firm-a', userId: 'asha', projectId: 'p1' }))
  assert.match(text, /Job by hand/)
  assert.doesNotMatch(text, /Job for (learn|trial|wording|book)/)
  // What such a job is told itself: how the person wants it, and not that the same thing was finished before.
  await t.q(`INSERT INTO "CoworkerNote" ("id","organizationId","userId","scope","kind","topic","text","status","acceptedBy","always","phrases","createdAt","changedAt") VALUES ('n4','firm-a','asha','me','fact','Lists','Lists have numbers','kept','asha',true,'{}',$1::timestamptz,$1::timestamptz)`, new Date(x.now()).toISOString())
  const fresh = await x.w.job('Job by hand', { projectId: 'p1' })
  const told = (standing: unknown) => t.db.tx((q) => atStart(q, { id: fresh.jobId, organizationId: 'firm-a', userId: 'asha', projectId: 'p1', coworkerId: 'w01', goal: 'Job by hand', standing }, new Date(x.now())))
  for (const standing of [null, { kind: 'run' }]) assert.match((await told(standing)).text, /Lists have numbers[^]*Job by hand/)
  for (const kind of ['learn', 'trial', 'wording', 'book']) { const r = await told({ kind }); assert.match(r.text, /Lists have numbers/); assert.doesNotMatch(r.text, /finished/) }
})

test('two models that are compared are told nothing that is remembered, also not when they read of it', { skip }, async () => {
  const x = await make()
  await t.q(`INSERT INTO "CoworkerNote" ("id","organizationId","userId","scope","kind","topic","text","status","acceptedBy","always","phrases","createdAt","changedAt") VALUES ('n1','firm-a','asha','me','fact','Client tone','Write to the client in Hindi','kept','asha',true,'{}',$1::timestamptz,$1::timestamptz),('n2','firm-a','asha','me','fact','Neem Tower','The lift is late','kept','asha',false,'{"neem tower"}',$1::timestamptz,$1::timestamptz)`, new Date(x.now()).toISOString())
  const told = async (checkId: string | null): Promise<{ start: string; later: number }> => {
    const j = await x.w.job('Write to the client')
    await t.q(`UPDATE "CoworkerJob" SET "checkId" = $2 WHERE "id" = $1`, j.jobId, checkId)
    await x.w.drain()
    const [r] = await t.q<{ remembered: string }>(`SELECT "remembered" FROM "CoworkerJob" WHERE "id" = $1`, j.jobId)
    await t.q(`INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","result","createdAt","finishedAt") VALUES ($1,'firm-a',$2,'t9c0','web','open','R','{}',$3,'Read','done','{"text":"Neem Tower is behind."}',$4::timestamptz,$4::timestamptz)`, `read-${j.jobId}`, j.jobId, 'a'.repeat(64), new Date(x.now()).toISOString())
    await t.db.tx((q) => lookAgain(q, 'firm-a', j.jobId, new Date(x.now())))
    return { start: r!.remembered, later: (await t.q(`SELECT 1 FROM "CoworkerMessage" WHERE "jobId" = $1 AND "role" = 'news' AND "extra" IS NOT NULL`, j.jobId)).length }
  }
  const usual = await told(null)
  assert.match(usual.start, /in Hindi/)
  assert.equal(usual.later, 1)
  assert.deepEqual(await told('cmp-1'), { start: '', later: 0 })
})

test('when the firm has its own model under the same name, that one says whether memory may be used', { skip }, async () => {
  const x = await make()
  await t.q(`INSERT INTO "CoworkerNote" ("id","organizationId","userId","scope","kind","topic","text","status","acceptedBy","always","phrases","createdAt","changedAt") VALUES ('n3','firm-a','asha','me','fact','Neem Tower','The lift is late','kept','asha',false,'{"neem tower"}',$1::timestamptz,$1::timestamptz)`, new Date(x.now()).toISOString())
  const extra = async (): Promise<number> => {
    const j = await x.w.job('Hello')
    await t.q(`UPDATE "CoworkerJob" SET "status" = 'done' WHERE "id" = $1`, j.jobId)
    const id = `m-${j.jobId}`
    await t.q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","createdAt") VALUES ($1,'firm-a',$2,'person','How is Neem Tower?',$3::timestamptz)`, id, j.jobId, new Date(x.now()).toISOString())
    await t.db.tx((q) => atMessage(q, asha, j.jobId, id, 'How is Neem Tower?', new Date(x.now())))
    return (await t.q(`SELECT 1 FROM "CoworkerMessage" WHERE "id" = $1 AND COALESCE("extra", '') <> ''`, id)).length
  }
  assert.equal(await extra(), 1)
  await t.q(`INSERT INTO "CoworkerModel" SELECT (jsonb_populate_record(m, '{"organizationId":"firm-a","isPrivate":false,"address":"https://models.example"}'::jsonb)).* FROM "CoworkerModel" m WHERE m."id" = 'qwen' AND m."organizationId" = '*'`)
  try { assert.equal(await extra(), 0, 'theirs is outside') } finally { await t.q(`DELETE FROM "CoworkerModel" WHERE "organizationId" = 'firm-a'`) }
})

test('what the person writes in the notes of a repeating job, and what their skills and reminders are called, never reaches the firm’s record', { skip }, async () => {
  const x = await make()
  const at = new Date(x.now())
  await t.q(`INSERT INTO "CoworkerSchedule" ("id","organizationId","userId","coworkerId","goal","kind","rule","status","modelId","createdAt") VALUES ('s1','firm-a','asha','w01','Look at the prices','page','{}','on','qwen',$1::timestamptz)`, at.toISOString())
  assert.equal(await t.db.tx((q) => writeNotes(q, asha, 's1', 'Allergic to Zorvex paint', 0, at)), 'saved')
  assert.deepEqual((await events('schedule-notes-changed'))[0], { summary: 'their version 1' })
  const offers = new Offers({ db: t.db, take: {}, now: x.now })
  for (const [kind, label] of [['skill-keep', 0], ['skill-unused', 0], ['skill-change', 0], ['own-word', 0], ['book', 2]] as const) {
    const r = await t.db.tx((q) => makeOffer(q, asha, { kind, source: `s:${kind}`, title: 'Keep using "Zorvex letters"?', why: 'Because', body: {}, label }, at))
    assert.ok(r.ok, `${kind} ${JSON.stringify(r)}`)
    assert.equal((await events('offered'))[0]!.summary, kind)
    assert.equal(await offers.no(asha, r.id), true)
    assert.equal((await events('offer-no'))[0]!.summary, kind)
  }
  const r = await t.db.tx((q) => makeOffer(q, asha, { kind: 'work', source: 's:work', title: 'Compare the quotes', why: 'Because', body: {} }, at))
  assert.ok(r.ok)
  assert.equal((await events('offered'))[0]!.summary, 'work: Compare the quotes', 'work for the firm is told as before')
  assert.deepEqual(await t.q(`SELECT 1 FROM "CoworkerRecord" WHERE "summary" ~* 'zorvex' AND "event" IN ('schedule-notes-changed','offered','offer-no')`), [])
})
