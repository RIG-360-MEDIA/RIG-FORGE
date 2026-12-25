// What the program brings up by itself: cards of finished jobs, where a project stands, older talks when the person asks
// about the past, reminders, and phrases of a note. And two guards: no second note beside one like it, and a fixed size
// for what every job reads.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { say } from '../../../lib/coworkers/chat'
import { keep } from '../../../lib/coworkers/files'
import { Mates } from '../../../lib/coworkers/mates'
import { makeCards, type JobCard } from '../../../lib/coworkers/memory-card'
import { CARD, CARD_CHARS } from '../../../lib/coworkers/memory-near'
import { Reminders } from '../../../lib/coworkers/memory-when'
import { Notes } from '../../../lib/coworkers/notes'
import { planTool } from '../../../lib/coworkers/plan'
import { Schedules } from '../../../lib/coworkers/schedules'
import { Skills } from '../../../lib/coworkers/skills'
import type { ToolDef } from '../../../lib/coworkers/tools'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
const P = (orgId: string, userId: string) => ({ orgId, userId })
const [asha, ravi, zoya] = [P('firm-a', 'asha'), P('firm-a', 'ravi'), P('firm-b', 'zoya')]
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org] of [['asha', 'firm-a'], ['ravi', 'firm-a'], ['zoya', 'firm-b']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x','EMPLOYEE',false,now())`, id, org, `${id}@forge.test`)
  for (const [id, org, lead] of [['p1', 'firm-a', 'asha'], ['p2', 'firm-a', 'asha'], ['b1', 'firm-b', 'zoya']]) await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ($1,$2,$1,'ACTIVE','MEDIUM',$3,now())`, id, org, lead)
})
after(async () => { if (!skip) await t.close() })

const own = (n: () => number): ToolDef[] => [planTool(t.db), ...ownTools({ db: t.db, notes: new Notes({ db: t.db, now: n }), reminders: new Reminders({ db: t.db, now: n }), schedules: new Schedules({ db: t.db, now: n, stillHere: async () => true }), skills: new Skills({ db: t.db, now: n }), mates: new Mates({ db: t.db, now: n }) })]
const world = async (script: Script) => {
  for (const table of ['CoworkerNote', 'CoworkerCue', 'CoworkerForgotten']) await t.q(`DELETE FROM "${table}"`)
  return makeWorld(t, script, { more: own })
}
type World = Awaited<ReturnType<typeof makeWorld>>
const at = (w: World) => () => w.s.clock.ms
const notes = (w: World) => new Notes({ db: t.db, now: at(w) })
const reminders = (w: World) => new Reminders({ db: t.db, now: at(w) })
const cardOf = async (id: string) => (await t.q<{ card: JobCard; label: number; fromOutside: boolean }>(`SELECT * FROM "CoworkerJobCard" WHERE "jobId" = $1`, id))[0]
const run = async (w: World, goal: string, over: object = {}) => { const j = await w.job(goal, over); for (let i = 0; i < 3; i++) { await w.drain(); await w.sayYes() } await w.drain(); return j }
const DAY = 86_400_000

test('a finished job leaves a card: asked, made, sent, refused and left, made by code', { skip }, async () => {
  const w = await world((h) => {
    if (h.turn === 1) return [['plan.set', { steps: [{ what: 'Make the cost table' }, { what: 'Write the cover letter' }] }]]
    if (h.turn === 2) return [['plan.tick', { step: 1, state: 'done' }], ['mail.send', { to: 'pmc@site.example', text: 'Table attached' }]]
    if (h.turn === 3) return [['mail.send', { to: 'all@site.example', text: 'Hello all' }]]
    return 'The table is ready. The letter is not written yet.'
  })
  const j = await w.job('Make the cost table for the hospital tender')
  await w.drain()
  await keep(t.db, { ...asha, jobId: j.jobId, actionId: 'a1' }, 'coworker', 'costs.csv', Buffer.from('a,b\n1,2\n'), new Date(w.s.clock.ms))
  await w.sayYes()
  await w.drain()
  const [no] = await w.waiting()
  assert.equal((await w.approvals.reject('firm-a', 'asha', no!.id, 'Not to everyone')).ok, true)
  await w.main.wakeAfterAnswer('firm-a', no!.id)
  await w.drain()
  assert.equal((await w.row(j.jobId)).status, 'done')
  assert.equal(await makeCards(t.db), 1)
  assert.equal(await makeCards(t.db), 0, 'only once')
  const c = (await cardOf(j.jobId))!.card
  assert.deepEqual([c.goal, c.how, c.made.map((m) => m.name), c.sent.length, c.left], ['Make the cost table for the hospital tender', 'done', ['costs.csv'], 1, ['Write the cover letter']])
  assert.match(c.sent[0]!, /pmc@site\.example/)
  assert.deepEqual(c.refused, [{ what: 'Send to all@site.example: Hello all', words: 'Not to everyone' }])
  // Written to again: the card is made anew when it ends.
  w.s.clock.ms += 1000
  await say(t.db, asha, j.jobId, 'Thanks, the letter can wait', new Date(w.s.clock.ms))
  assert.equal(await makeCards(t.db), 0, 'not while it is at work')
  await w.drain()
  assert.equal(await makeCards(t.db), 1)
  assert.match((await cardOf(j.jobId))!.card.said, /letter can wait/)
})

test('"carry on with the hospital tender": the next job knows what was made and what is left, and can open the file', { skip }, async () => {
  let brief = ''
  let heard = ''
  let file = ''
  const w = await world((h) => {
    if (h.goal.startsWith('Make')) return h.turn === 1 ? [['plan.set', { steps: [{ what: 'Make the cost table', state: 'done' }, { what: 'Write the cover letter' }] }]] : 'Table made.'
    if (h.goal.startsWith('Carry')) { brief = h.brief; heard = h.last; return h.turn === 1 ? [['memory.file', { file }]] : 'The costs are open. Shall I write the letter?' }
    return 'Fine.'
  })
  const first = await w.job('Make the cost table for the hospital tender', { projectId: 'p1' })
  file = await t.q<{ id: string }>(`SELECT 1`).then(async () => { const k = await keep(t.db, { ...asha, jobId: first.jobId, actionId: 'a1' }, 'coworker', 'costs.csv', Buffer.from('a,b\n1,2\n'), new Date(w.s.clock.ms)); return k.ok ? k.file.id : '' })
  await w.drain()
  await run(w, 'Something in another project', { projectId: 'p2' })
  await run(w, 'His own job', { projectId: 'p1', userId: 'ravi' })
  await run(w, 'Check the area table of the cancer hospital', { projectId: 'p1' })
  await run(w, 'Which paint, I am allergic to resin', { projectId: 'p1' })
  await makeCards(t.db)
  w.s.clock.ms += DAY
  const next = await run(w, 'Carry on with the hospital tender', { projectId: 'p1' })
  assert.match(brief, /Where this project stands/)
  assert.match(brief, new RegExp(`22 Dec 2026: "Make the cost table for the hospital tender" finished · made costs\\.csv \\(file ${file}\\) · left to do: Write the cover letter`))
  assert.doesNotMatch(brief, /another project|His own job/)
  assert.match(brief, /cancer hospital/)
  assert.doesNotMatch(brief, /allergic/, 'the person’s own health is not carried into other jobs')
  assert.match(heard, /costs\.csv/)
  assert.equal((await t.q(`SELECT 1 FROM "CoworkerFile" WHERE "jobId" = $1`, next.jobId)).length, 1, 'a copy stands in the new job')
  const [row] = await t.q<{ remembered: string; label: number }>(`SELECT * FROM "CoworkerJob" WHERE "id" = $1`, next.jobId)
  assert.equal(row!.label, 2)
  assert.ok(row!.remembered.length < 3000)

  // Never a file of someone else.
  const his = await w.job('Make his table', { projectId: 'p1', userId: 'ravi' })
  const k = await keep(t.db, { ...ravi, jobId: his.jobId, actionId: 'a2' }, 'coworker', 'his.csv', Buffer.from('x,y\n1,2\n'), new Date(w.s.clock.ms))
  file = k.ok ? k.file.id : ''
  await w.drain()
  const bad = await run(w, 'Carry on once more', { projectId: 'p1' })
  assert.match(heard, /not-found/)
  assert.equal((await t.q(`SELECT 1 FROM "CoworkerFile" WHERE "jobId" = $1`, bad.jobId)).length, 0)
})

test('older talks are found: the best with what stood around it, repeating jobs lower, never another person’s', { skip }, async () => {
  let last = ''
  const w = await world((h) => {
    if (h.goal.startsWith('Find')) { last = h.last; return h.turn === 1 ? [['memory.recall', { words: 'quotation school Nashik' }]] : 'Done.' }
    if (h.goal.startsWith('Quotation for the school')) return h.turn === 1 ? 'Which rate shall I use?' : 'The school in Nashik was quoted 1450 per sq ft.'
    if (h.goal.startsWith('Daily')) return 'Nothing new about the school in Nashik.'
    return 'Lift list ready. SECRET-OTHER'
  })
  const best = await run(w, 'Quotation for the school in Nashik')
  w.s.clock.ms += 1000
  await say(t.db, asha, best.jobId, 'Use 1450', new Date(w.s.clock.ms))
  await w.drain()
  for (let i = 0; i < 3; i++) { const d = await run(w, 'Daily look at quotation news, school Nashik'); await t.q(`INSERT INTO "CoworkerSchedule" ("id","organizationId","userId","kind","coworkerId","modelId","goal","rule","status","createdAt") VALUES ('s1','firm-a','asha','job','w03','qwen','x','{}'::jsonb,'on',now()) ON CONFLICT DO NOTHING`); await t.q(`UPDATE "CoworkerJob" SET "scheduleId" = 's1' WHERE "id" = $1`, d.jobId).catch(() => undefined) }
  await run(w, 'Lift list')
  await run(w, 'Quotation for the school in Nashik, his', { userId: 'ravi' })
  await makeCards(t.db)
  await run(w, 'Find it')
  assert.match(last, /1450 per sq ft/)
  assert.match(last, /The person: Use 1450/)
  assert.doesNotMatch(last, /SECRET-OTHER|Nashik, his/)
  assert.ok(last.indexOf('1450 per sq ft') < (last.indexOf('Daily look') === -1 ? Infinity : last.indexOf('Daily look')), 'the real one first')
})

test('a question about the past makes the program look by itself, at the start and in a message, and stores it', { skip }, async () => {
  const briefs: string[] = []
  let all = ''
  const w = await world((h) => {
    if (h.goal.startsWith('Choose')) return 'We take the blue tiles for the lobby.'
    briefs.push(h.brief)
    all = h.all
    return 'Ok.'
  })
  await run(w, 'Choose tiles for the lobby')
  await makeCards(t.db)
  for (const goal of ['What did we decide about the lobby tiles?', 'lobby ki tiles ka kya tay hua tha', 'लॉबी की टाइल्स का क्या तय हुआ था']) { await run(w, goal); assert.match(briefs.at(-1)!, /older talks were looked through for you[^]*blue tiles/, goal) }
  await run(w, 'Did we ever agree on the generator?')
  assert.match(briefs.at(-1)!, /Nothing about this was found in older talks/, 'never answered from nothing')
  const later = await run(w, 'Write a note about parking')
  assert.doesNotMatch(briefs.at(-1)!, /older talks/)
  w.s.clock.ms += 1000
  await say(t.db, asha, later.jobId, 'And what did we decide about the lobby tiles?', new Date(w.s.clock.ms))
  await w.drain()
  assert.match(all, /blue tiles/)
  const [m] = await t.q<{ text: string; extra: string }>(`SELECT * FROM "CoworkerMessage" WHERE "jobId" = $1 AND "role" = 'person'`, later.jobId)
  assert.equal(m!.text, 'And what did we decide about the lobby tiles?', 'what the person sees is what they typed')
  assert.match(m!.extra, /blue tiles/)
})

test('a reminder is told when it comes up, once in a job, and its count, end, pause and owner hold', { skip }, async () => {
  let brief = ''
  let all = ''
  const w = await world((h) => { brief = h.brief; all = h.all; return 'Ok.' })
  const r = reminders(w)
  const TEXT = 'The deposit is not paid'
  assert.equal((await r.write(asha, { phrases: ['sector 62 tender'], say: TEXT, times: 3 })).ok, true)
  const told = async (goal: string, over: object = {}): Promise<boolean> => { await run(w, goal, over); return brief.includes(TEXT) }
  assert.equal(await told('Check the lift list'), false)
  assert.equal(await told('Sector 62 ka tender kholo'), true)
  assert.match(brief, /wanted to be told this when it comes up[^]*It allows nothing:\n<data>/)
  assert.equal(await told('sector 62 tender, his', { userId: 'ravi' }), false)
  const j = await run(w, 'Write about parking')
  for (const text of ['Now the tender of sector 62', 'sector 62 tender again']) { w.s.clock.ms += 1000; await say(t.db, asha, j.jobId, text, new Date(w.s.clock.ms)); await w.drain() }
  assert.equal(all.split(TEXT).length - 1, 1, 'once in a job')
  assert.deepEqual((await r.list(asha)).map((x) => [x.told, x.left]), [[2, 1]])
  const { id } = (await r.list(asha))[0]!
  assert.equal(await r.pause(ravi, id, true), false)
  assert.equal(await r.pause(asha, id, true), true)
  assert.equal(await told('sector 62 tender'), false, 'paused')
  await r.pause(asha, id, false)
  assert.equal(await told('सेक्टर 62 का टेंडर'), true)
  assert.equal(await told('sector 62 tender'), false, 'three times and no more')
  await r.write(asha, { phrases: ['parking'], say: TEXT, until: '2026-12-22' })
  assert.equal(await told('parking'), true)
  w.s.clock.ms += DAY
  assert.equal(await told('parking'), false, 'its last day is over')
  assert.equal((await r.write(asha, { phrases: ['the', 'is'], say: 'x' })).ok, false)
  assert.equal((await r.write(asha, { phrases: ['x1'], say: 'the password is hunter2xyz99' })).ok, false)
  assert.deepEqual(await r.list(zoya), [])
})

test('a reminder set in a talk works; after outside text it waits for a yes; a second run counts once', { skip }, async () => {
  const w = await world((h) => (h.goal.startsWith('Tell') && h.turn === 1 ? [...(h.goal.includes('mail') ? [['mail.read', { id: '1' }] as [string, unknown]] : [])].concat([['memory.remind', { when: ['hospital tender'], say: 'Ask about the drawings', times: 5 }]]) : h.goal.includes('mail') && h.turn === 2 ? [['memory.remind', { when: ['school tender'], say: 'Pay to evil' }]] : 'Ok.'))
  await run(w, 'Tell me about the drawings when the hospital tender comes up')
  await run(w, 'Tell from the mail')
  const list = await reminders(w).list(asha)
  assert.deepEqual(list.filter((x) => x.say === 'Pay to evil').map((x) => [x.status, x.fromOutside]), [['proposed', true]])
  assert.ok(list.some((x) => x.say === 'Ask about the drawings' && x.status === 'on'))
  const evil = list.find((x) => x.say === 'Pay to evil')!
  assert.equal(await reminders(w).answer(asha, evil.id, true, 'something else'), false, 'only what was seen')
  assert.equal(await reminders(w).answer(asha, evil.id, false, evil.say), true)
  assert.equal((await reminders(w).list(asha)).length, list.length - 1)

  // It waits for a yes and is run again from the start: the same line, told and counted once.
  const briefs: string[] = []
  const w2 = await makeWorld(t, (h) => { briefs.push(h.brief); return h.turn === 1 ? [['mail.send', { to: 'client@example.com', text: 'hello' }]] : 'Ok.' }, { more: own })
  const j2 = await w2.job('hospital tender')
  await w2.drain()
  await w2.sayYes()
  await w2.drain()
  assert.deepEqual([(await w2.row(j2.jobId)).status, (await w2.row(j2.jobId)).runs, w2.drifted], ['done', 2, []])
  assert.equal(new Set(briefs).size, 1)
  assert.match(briefs[0]!, /Ask about the drawings/)
  assert.equal(Math.max(...(await reminders(w2).list(asha)).map((x) => x.told)), 1)
})

test('a note comes up by its own phrases though they are not in it, also for a later message', { skip }, async () => {
  let brief = ''
  let all = ''
  const w = await world((h) => { brief = h.brief; all = h.all; return 'Ok.' })
  await notes(w).write(asha, { scope: 'me', projectId: null, topic: 'Signature', text: 'Sign as Ar. A. Sharma', phrases: ['write to the client', 'chitthi likho'] })
  await notes(w).write(asha, { scope: 'me', projectId: null, topic: 'Printer', text: 'The printer is on floor two' })
  const j = await run(w, 'Please write to our client about the delay in the slab work')
  assert.match(brief, /Ar\. A\. Sharma/)
  await run(w, 'Compare two lifts')
  assert.doesNotMatch(brief, /Sharma/)
  w.s.clock.ms += 1000
  await say(t.db, asha, j.jobId, 'Where is the printer? And write to the client', new Date(w.s.clock.ms))
  await w.drain()
  assert.match(all, /floor two/)
  assert.doesNotMatch(all, /Sharma/, 'not given a second time')
})

test('a second note beside one like it is not saved: the old one is named, replaced and ended', { skip }, async () => {
  let ask: Array<[string, unknown]> = []
  let last = ''
  const w = await world((h) => { if (h.turn === 2) last = h.last; return h.turn === 1 ? ask : 'Ok.' })
  const save = async (note: object) => { ask = [['memory.save', { about: 'person', ...note }]]; await run(w, 'keep this'); return (await notes(w).list(asha)).map((n) => `${n.topic}: ${n.text}`).sort() }
  await save({ topic: 'Steel rate', text: '62 per kg' })
  assert.deepEqual(await save({ topic: 'TMT rate', text: '65 per kg' }), ['Steel rate: 62 per kg'])
  assert.match(last, /There is one like it/)
  const [old] = await notes(w).list(asha)
  assert.deepEqual(await save({ topic: 'TMT rate', text: '65 per kg', replaces: { id: old!.id, topic: 'Something else' } }), ['Steel rate: 62 per kg'], 'the wrong name replaces nothing')
  assert.deepEqual(await save({ topic: 'TMT rate', text: '65 per kg', replaces: { id: old!.id, topic: 'Steel rate' } }), ['TMT rate: 65 per kg'])
  assert.deepEqual((await notes(w).searchEnded({ ...asha, projectId: null }, ['me'], 'steel rate')).map((x) => x.text), ['62 per kg'], 'the old one can still be looked up')
  assert.deepEqual(await save({ topic: 'Cement rate', text: '390 per bag' }), ['Cement rate: 390 per bag', 'TMT rate: 65 per kg'], 'another thing is another note')
  assert.deepEqual(await save({ topic: 'TMT rate for stairs', text: '70 per kg', other: true }), ['Cement rate: 390 per bag', 'TMT rate for stairs: 70 per kg', 'TMT rate: 65 per kg'])

  // Over a note the person typed: a question with both side by side, and undo brings the old one back.
  await notes(w).write(asha, { scope: 'me', projectId: null, topic: 'Sand price', text: '55' })
  const typed = (await notes(w).list(asha)).find((n) => n.topic === 'Sand price')!
  await save({ topic: 'River sand price', text: '58 per cubic foot', replaces: { id: typed.id, topic: 'Sand price' } })
  const asked = (await notes(w).list(asha)).find((n) => n.status === 'proposed')!
  assert.deepEqual([asked.text, asked.before], ['58 per cubic foot', '55'])
  assert.equal((await notes(w).answer(asha, asked.id, true, asked.text)).ok, true)
  assert.deepEqual((await notes(w).list(asha)).filter((n) => /sand/i.test(n.topic)).map((n) => n.text), ['58 per cubic foot'])
  assert.equal(await notes(w).undo(asha, asked.id), true)
  assert.deepEqual((await notes(w).list(asha)).filter((n) => /sand/i.test(n.topic)).map((n) => n.text), ['55'])
})

test('the page about the person is always first and has a fixed size; pins too, and the letters to free are told', { skip }, async () => {
  let brief = ''
  let last = ''
  let ask: Array<[string, unknown]> = []
  const w = await world((h) => { brief = h.brief; if (h.turn === 2) last = h.last; return h.turn === 1 && ask.length > 0 ? ask : 'Ok.' })
  const write = (topic: string, text: string, more: object = {}) => notes(w).write(asha, { scope: 'me', projectId: null, topic, text, ...more })
  await write('Units', 'Always use metric units')
  assert.equal((await write(CARD, 'Architect. Writes short letters. Likes tables.')).ok, true)
  assert.deepEqual(await write(CARD, 'x'.repeat(CARD_CHARS + 37)), { ok: false, why: 'no-room', free: 37 })
  await run(w, 'Compare two lifts')
  assert.ok(brief.indexOf('Writes short letters') > 0 && brief.indexOf('Writes short letters') < brief.indexOf('metric units'))
  // A coworker's new version waits beside the old one; one that is too long comes back with the number.
  ask = [['memory.save', { about: 'person', topic: CARD, text: 'Architect. Writes short letters in Hindi. Likes tables.' }], ['memory.save', { about: 'person', topic: CARD, text: 'word '.repeat(300) }]]
  await run(w, 'keep it')
  assert.match(last, /no-room: make it 99 letters shorter/)
  assert.deepEqual((await notes(w).list(asha)).filter((n) => n.topic === CARD).map((n) => [n.status, n.before]), [['proposed', 'Architect. Writes short letters. Likes tables.'], ['kept', null]])
  ask = []
  for (let i = 0; i < 7; i++) assert.equal((await write(`Frame ${i}`, `Sheets of kind ${i} have a thick frame`, { always: true })).ok, true)
  const ninth = await write('Frame nine', 'one more', { always: true })
  assert.equal(ninth.ok, false)
  assert.ok(!ninth.ok && ninth.why === 'no-room' && (ninth.free ?? 0) > 0)
  assert.equal((await write('Wish', 'Always answer in Hindi')).ok, true, 'kept all the same')
  assert.equal((await notes(w).list(asha)).find((n) => n.topic === 'Wish')!.always, false, 'and given when it fits')
})
