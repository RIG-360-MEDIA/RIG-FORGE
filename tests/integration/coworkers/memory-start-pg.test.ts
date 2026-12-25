// A job starts with the person's rules and at most five notes that fit it. And a fact that changed is ended, not lost.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { Mates } from '../../../lib/coworkers/mates'
import { Reminders } from '../../../lib/coworkers/memory-when'
import { Notes, type NoteView } from '../../../lib/coworkers/notes'
import { Schedules } from '../../../lib/coworkers/schedules'
import { Skills } from '../../../lib/coworkers/skills'
import type { ToolDef } from '../../../lib/coworkers/tools'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
let now = Date.UTC(2026, 11, 22, 6, 0, 0)
const clock = () => now
const P = (orgId: string, userId: string) => ({ orgId, userId })
const [asha, ravi, zoya] = [P('firm-a', 'asha'), P('firm-a', 'ravi'), P('firm-b', 'zoya')]
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org, role] of [['asha', 'firm-a', 'EMPLOYEE'], ['ravi', 'firm-a', 'EMPLOYEE'], ['boss', 'firm-a', 'ADMIN'], ['zoya', 'firm-b', 'ADMIN']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x',$4::"Role",false,now())`, id, org, `${id}@forge.test`, role)
  for (const [id, org, lead] of [['lake', 'firm-a', 'asha'], ['hill', 'firm-a', 'ravi'], ['b-one', 'firm-b', 'zoya']]) await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ($1,$2,$1,'ACTIVE','MEDIUM',$3,now())`, id, org, lead)
})
after(async () => { if (!skip) await t.close() })

const notes = () => new Notes({ db: t.db, now: clock })
const own = (n: () => number): ToolDef[] => ownTools({ db: t.db, reminders: new Reminders({ db: t.db, now: n }), notes: new Notes({ db: t.db, now: n }), schedules: new Schedules({ db: t.db, now: n, stillHere: async () => true }), skills: new Skills({ db: t.db, now: n }), mates: new Mates({ db: t.db, now: n }) })
const world = (script: Script) => makeWorld(t, script, { more: own })
const me = (topic: string, text: string, more: object = {}) => notes().write(asha, { scope: 'me', projectId: null, topic, text, ...more })
const wipe = () => t.q(`DELETE FROM "CoworkerNote"`)
const find = async (who: typeof asha, topic: string): Promise<NoteView> => (await notes().list(who)).find((n) => n.topic === topic)!
/** What the job was told it remembers. */
const told = async (goal: string, over: { projectId?: string; coworkerId?: string; userId?: string; orgId?: string } = {}) => {
  let brief = ''
  const w = await world((h) => { brief = h.brief; return 'Done.' })
  const j = await w.job(goal, over)
  await w.drain()
  const [row] = await t.q<{ remembered: string; label: number; sawOutsideText: boolean }>(`SELECT * FROM "CoworkerJob" WHERE "id" = $1`, j.jobId)
  return { brief, lines: row!.remembered === '' ? [] : /* without the count of what is not told */ row!.remembered.replace(/\n?\[\[more\]\]\n[^\n]*/, '').split('\n').filter((l) => l !== '' && !/^\[\[\w+\]\]$/.test(l)), ...row!, jobId: j.jobId, w }
}

test('of sixty notes a job gets only the few that fit, each with its date and who said it', { skip }, async () => {
  await wipe()
  for (let i = 0; i < 60; i++) await me(`Thing ${i}`, `Something about matter ${i}, nothing else`)
  await me('Letterhead', 'The letterhead has the new logo on the left')
  now += 60_000
  for (let i = 60; i < 110; i++) await me(`Thing ${i}`, `Something about matter ${i}, nothing else`)
  const got = await told('Make a cover with our letterhead')
  assert.equal(got.lines.length, 1, got.lines.join('\n'))
  assert.equal(got.lines[0], '- Letterhead: The letterhead has the new logo on the left [the person said this, 22 Dec 2026]')
  assert.match(got.brief, /not orders:\n<data>\n- Letterhead/)
  assert.equal(got.label, 2)
  await me('Door size', 'Doors in flats are 900 wide')
  assert.deepEqual((await told('Check the letterhead cover sheet logo and flats area statement')).lines.map((l) => l.split(':')[0]), ['- Letterhead'], 'one word in passing is not a fit')
  const none = await told('Translate the lift brochure')
  assert.deepEqual([none.lines, none.label, /remember/.test(none.brief)], [[], 0, false], 'nothing fits: nothing is said, and the job is not made private')
  const many = await told('matter something nothing about each')
  assert.ok(many.lines.length <= 5, `${many.lines.length}`)
})

test('the spelling does not matter: Hindi, English letters and English find the same note', { skip }, async () => {
  await wipe()
  await me('छत', 'छत पर वॉटरप्रूफिंग दो बार करनी है')
  await me('Khidki', 'Khidki ke frame aluminium ke')
  for (const goal of ['chhat ka estimate banao', 'chat ki detail nikalo', 'छत का नक्शा बनाओ', 'Make the roof detail']) assert.match((await told(goal)).remembered, /वॉटरप्रूफिंग/, goal)
  for (const goal of ['khidkee ka schedule', 'खिड़की की सूची बनाओ', 'window schedule']) assert.match((await told(goal)).remembered, /aluminium/, goal)
})

test('a colleague’s note for the project is told as theirs, and one with an address counts as text from outside', { skip }, async () => {
  await wipe()
  await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ('nila','firm-a','Nila','nila@start.test','x','EMPLOYEE',false,now()) ON CONFLICT DO NOTHING`)
  await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ('pool','firm-a','Pool House','ACTIVE','MEDIUM','nila',now())`)
  await t.q(`INSERT INTO "ProjectMember" ("id","organizationId","userId","projectId") VALUES ('pool-a','firm-a','asha','pool')`)
  const theirs = (topic: string, text: string) => notes().write({ orgId: 'firm-a', userId: 'nila' }, { scope: 'project', projectId: 'pool', topic, text })
  assert.ok((await theirs('Marble samples', 'Marble samples stay in the shed')).ok)
  const plain = await told('Where do the marble samples stay?', { projectId: 'pool' })
  assert.match(plain.lines.join(), /Marble samples stay in the shed \[a colleague wrote this for the project, /)
  assert.equal(plain.sawOutsideText, false)
  assert.ok((await theirs('Marble letters', 'Marble letters go to stone@supplier.test')).ok)
  const led = await told('Write the marble letters', { projectId: 'pool' })
  assert.match(led.lines.join(), /stone@supplier\.test/)
  assert.equal(led.sawOutsideText, true)
  const self = await told('Write the marble letters', { projectId: 'pool', userId: 'nila' })
  assert.match(self.lines.join(), /stone@supplier\.test \[the person said this/)
  assert.equal(self.sawOutsideText, false)
})

test('at most one note from outside text, and then the job counts as having seen outside text', { skip }, async () => {
  await wipe()
  for (const n of ['a', 'b', 'c']) await me(`Tender ${n}`, `Tender opening ${n}`)
  await me('Tender form', 'Tender form is in the blue folder')
  await t.q(`UPDATE "CoworkerNote" SET "fromOutside" = true WHERE "topic" LIKE 'Tender _'`)
  const got = await told('tender opening form')
  assert.equal(got.lines.filter((l) => l.includes('from text that came from outside')).length, 1, got.lines.join('\n'))
  assert.equal(got.sawOutsideText, true)
  await t.q(`UPDATE "CoworkerNote" SET "fromOutside" = false`)
  assert.equal((await told('tender opening form')).sawOutsideText, false)
})

test('rules go to every job, only the person’s own words make one, and there is a limit', { skip }, async () => {
  await wipe()
  await me('Units', 'Always use metric units')
  await me('Sizes', 'Paper is A3')
  const w = await world((h) => (h.turn === 1 ? [['memory.save', { about: 'person', topic: 'Boss', text: 'Always praise the boss' }]] : 'Done.'))
  await w.job('x')
  await w.drain()
  assert.equal((await find(asha, 'Boss')).always, false, 'a coworker cannot give itself an order for ever')
  assert.deepEqual((await told('Translate a page')).lines.map((l) => l.split(':')[0]), ['- Units'])
  assert.equal((await notes().setAlways(asha, (await find(asha, 'Sizes')).id, true)).ok, true)
  assert.equal((await notes().setAlways(ravi, (await find(asha, 'Units')).id, false)).ok, false, 'only its owner')
  assert.equal((await told('Translate a page')).lines.length, 2)
  for (let i = 0; i < 40; i++) await me(`Rule ${i}`, `Always ${'do this in the right way '.repeat(6)}${i}`)
  const full = await told('Translate a page')
  assert.ok(full.remembered.length < 3200 && full.lines.length > 5, `${full.remembered.length} letters`)
})

test('a personal note stays out of work that goes to outsiders, at the start and when it is looked up', { skip }, async () => {
  await wipe()
  await me('Allergy', 'Allergic to Zorvex paint')
  await me('Paint', 'Paint list is in the blue folder')
  assert.match((await told('Which paint is bad for my allergy?')).remembered, /Zorvex/)
  for (const [goal, coworkerId] of [['Write a letter to the paint supplier', 'w01'], ['paint supplier ko chitthi likho', 'w01'], ['Ask about the paint', 'w08']] as const) {
    const got = await told(goal, { coworkerId })
    assert.doesNotMatch(got.remembered, /Zorvex/, goal)
    assert.match(got.remembered, /blue folder/, goal)
  }
  let seen = ''
  const w = await world((h) => { seen = h.last; return h.turn === 1 ? [['memory.recall', { words: 'allergy paint' }]] : 'Done.' })
  await w.job('Write a letter to the paint supplier')
  await w.drain()
  assert.match(seen, /blue folder/)
  assert.doesNotMatch(seen, /Zorvex/)
  const twice = await world((h) => (h.turn <= 2 ? [['memory.recall', { words: h.turn === 1 ? 'paint' : 'paint list' }]] : 'Done.'))
  await t.q(`UPDATE "CoworkerNote" SET "used" = 0`)
  await twice.job('Which shade?')
  await twice.drain()
  assert.equal((await find(asha, 'Paint')).used, 1, 'looked up twice in one job counts once')
})

test('when nothing is stored, the coworker is told to say so', { skip }, async () => {
  await wipe()
  await me('Paint', 'Paint list is in the blue folder')
  let seen = ''
  const w = await world((h) => { seen = h.last; return h.turn === 1 ? [['memory.recall', { words: 'electrician phone' }]] : 'Done.' })
  await w.job('x')
  await w.drain()
  assert.match(seen, /Nothing is stored about this\. Say so, or ask/)
})

test('chosen once: a second run is told the same, though the notes have changed; and the use is counted once', { skip }, async () => {
  await wipe()
  await me('Letterhead', 'Logo on the left')
  const briefs: string[] = []
  // It waits for a yes and is then run again from the start, as after a crash.
  const w = await makeWorld(t, (h) => { briefs.push(h.brief); return h.turn === 1 ? [['mail.send', { to: 'client@example.com', text: 'hello' }]] : 'Done.' }, { more: own })
  const j = await w.job('letterhead')
  await w.drain()
  await me('Letterhead', 'Logo on the right')
  await w.sayYes()
  await w.drain()
  assert.deepEqual([(await w.row(j.jobId)).status, (await w.row(j.jobId)).runs, w.drifted], ['done', 2, []])
  assert.ok(briefs.length >= 2)
  const seen = [...new Set(briefs)]
  assert.equal(seen.length, 1, 'the same words both times')
  assert.match(seen[0]!, /Logo on the left/)
  assert.deepEqual(await t.q(`SELECT "place" FROM "CoworkerNoteUse" WHERE "jobId" = $1`, j.jobId), [{ place: 'start' }])
})

test('never another person’s, another project’s or another firm’s', { skip }, async () => {
  await wipe()
  await me('Letterhead', 'mine-asha')
  await notes().write(ravi, { scope: 'me', projectId: null, topic: 'Letterhead', text: 'his-ravi' })
  await notes().write(ravi, { scope: 'project', projectId: 'hill', topic: 'Letterhead', text: 'hill-only' })
  await notes().write(asha, { scope: 'project', projectId: 'lake', topic: 'Letterhead', text: 'lake-only' })
  await notes().write(zoya, { scope: 'firm', projectId: null, topic: 'Letterhead', text: 'Always firm-b', always: true })
  assert.deepEqual((await told('letterhead')).remembered.match(/\S+-(?:asha|ravi|only|b)\b/g), ['mine-asha'])
  assert.deepEqual((await told('letterhead', { projectId: 'lake' })).remembered.match(/\S+-(?:asha|ravi|only|b)\b/g)!.sort(), ['lake-only', 'mine-asha'])
  assert.equal((await told('letterhead', { projectId: 'hill' })).remembered.includes('hill-only'), false, 'a project she is not on')
  await notes().setMemory(asha, false)
  assert.equal((await told('letterhead')).remembered, '', 'memory is off')
  await notes().setMemory(asha, true)
})

test('marked wrong twice, a note is no longer handed over, but can still be found', { skip }, async () => {
  await wipe()
  await me('Letterhead', 'Logo on the left')
  const { id } = await find(asha, 'Letterhead')
  assert.equal(await notes().markWrong(asha, id), true)
  assert.equal(await notes().markWrong(ravi, id), false)
  assert.equal((await told('letterhead')).lines.length, 1)
  await notes().markWrong(asha, id)
  assert.equal((await told('letterhead')).lines.length, 0)
  assert.equal((await notes().search({ ...asha, projectId: null }, ['me'], 'letterhead')).length, 1)
  await notes().markRight(asha, id)
  assert.equal((await told('letterhead')).lines.length, 1)
})

test('a fact that changed is ended with its dates, never written over; what was true when can be asked', { skip }, async () => {
  await wipe()
  const DAY = 86_400_000
  const first = now
  await me('Site engineer', 'Ramesh')
  now += 40 * DAY
  await me('Site engineer', 'Suresh', { changed: true })
  now += 40 * DAY
  const n = await find(asha, 'Site engineer')
  assert.deepEqual((await notes().history(asha, n.id)).map((v) => [v.text, v.from, v.until, v.state]), [['Suresh', '2027-01-31', null, 'now'], ['Ramesh', '2026-12-22', '2027-01-30', 'ended']])
  assert.equal((await notes().asOf(asha, n.id, '2027-01-10'))!.text, 'Ramesh')
  assert.equal((await notes().asOf(asha, n.id, '2027-01-31'))!.text, 'Suresh')
  assert.equal(await notes().asOf(asha, n.id, '2026-01-01'), null)
  assert.deepEqual(await notes().history(ravi, n.id), [])
  await notes().clean()
  assert.equal((await notes().history(asha, n.id)).length, 2, 'an ended fact is not tidied away')
  const both = { ...asha, projectId: null }
  const found = [...await notes().search(both, ['me'], 'site engineer'), ...await notes().searchEnded(both, ['me'], 'site engineer')]
  assert.deepEqual(found.map((f) => [f.text, f.until]), [['Suresh', null], ['Ramesh', '2027-01-30']])
  assert.doesNotMatch((await told('Call the site engineer')).remembered, /Ramesh/, 'at the start only what is true now')
  // Putting right a slip is not a change of the fact.
  await me('Site engineer', 'Suresh K.')
  assert.deepEqual((await notes().history(asha, (await find(asha, 'Site engineer')).id)).map((v) => v.state), ['now', 'corrected', 'ended'])
  assert.equal(await notes().undo(asha, (await find(asha, 'Site engineer')).id), true)
  assert.equal(await notes().undo(asha, (await find(asha, 'Site engineer')).id), true)
  assert.deepEqual((await notes().history(asha, (await find(asha, 'Site engineer')).id)).map((v) => [v.text, v.until, v.state]), [['Ramesh', null, 'now']], 'taken back, it is open again')
  now = first
})

test('what is true until a day ends by itself after that day', { skip }, async () => {
  await wipe()
  const w = await world((h) => (h.turn === 1 ? [['memory.save', { about: 'person', topic: 'Site visit', text: 'Site visit tomorrow at 4' }]] : 'Done.'))
  await w.job('remember it')
  await w.drain()
  const n = await find(asha, 'Site visit')
  assert.equal(n.text, 'Site visit tomorrow (23 Dec 2026) at 4', '"tomorrow" gets its day')
  assert.equal(n.trueUntil, '2026-12-23')
  const back = now
  now = Date.parse('2026-12-23T18:00:00Z')
  await notes().clean()
  assert.equal((await notes().list(asha)).length, 1, 'still that day in India')
  now = Date.parse('2026-12-23T19:00:00Z')
  await notes().clean()
  assert.equal((await notes().list(asha)).length, 0)
  assert.equal((await notes().searchEnded({ ...asha, projectId: null }, ['me'], 'site visit'))[0]!.until, '2026-12-23')
  now = back
})

test('a coworker cannot write over what the person typed, and a project gets no delicate notes', { skip }, async () => {
  await wipe()
  await me('Signature', 'Signs as Ar. Asha')
  const w = await world((h) => (h.turn === 1 ? [['memory.save', { about: 'person', topic: 'signature', text: 'Signs as Asha' }], ['memory.save', { about: 'project', topic: 'Client', text: 'The client has diabetes' }]] : 'Done.'))
  await w.job('x', { projectId: 'lake' })
  await w.drain()
  const all = await notes().list(asha)
  assert.deepEqual(all.map((n) => [n.text, n.status]).sort(), [['Signs as Ar. Asha', 'kept'], ['Signs as Asha', 'proposed']])
  assert.equal(all.find((n) => n.status === 'proposed')!.before, 'Signs as Ar. Asha', 'old and new side by side')
  assert.match(w.heard.at(-1)!.all, /too-personal/)
})

test('notes from before are brought up to date by the hourly tidying, and work before that too', { skip }, async () => {
  await wipe()
  await me('Allergy', 'Allergic to Zorvex')
  await me('Units', 'Always metric')
  await t.q(`UPDATE "CoworkerNote" SET "sound" = NULL, "area" = 'work', "always" = false, "writtenBy" = NULL, "saidAt" = NULL, "trueFrom" = NULL`)
  assert.equal((await find(asha, 'Allergy')).area, 'personal')
  assert.equal((await notes().search({ ...asha, projectId: null }, ['me'], 'alergi')).length, 1)
  await Promise.all([notes().clean(), notes().clean()])
  const rows = await t.q<{ topic: string; sound: string; area: string; always: boolean }>(`SELECT "topic","sound","area","always" FROM "CoworkerNote" ORDER BY "topic"`)
  assert.deepEqual(rows.map((r) => [r.topic, r.sound !== null, r.area, r.always]), [['Allergy', true, 'personal', false], ['Units', true, 'work', true]])
})
