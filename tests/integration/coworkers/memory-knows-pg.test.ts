// What the firm knows comes up by itself: ordinary notes of the firm that fit are given at the start and with a message,
// in a small room of their own, and those that nearly fit are named. A small model often does not think of looking.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { say } from '../../../lib/coworkers/chat'
import { Mates } from '../../../lib/coworkers/mates'
import { toldFromMemory } from '../../../lib/coworkers/memory-told'
import { Reminders } from '../../../lib/coworkers/memory-when'
import { Notes } from '../../../lib/coworkers/notes'
import { Schedules } from '../../../lib/coworkers/schedules'
import { Skills } from '../../../lib/coworkers/skills'
import type { ToolDef } from '../../../lib/coworkers/tools'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
const now = Date.UTC(2026, 11, 22, 6)
const P = (orgId: string, userId: string) => ({ orgId, userId })
const [asha, boss, zoya] = [P('firm-a', 'asha'), P('firm-a', 'boss'), P('firm-b', 'zoya')]
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org, role] of [['asha', 'firm-a', 'EMPLOYEE'], ['boss', 'firm-a', 'ADMIN'], ['zoya', 'firm-b', 'ADMIN']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x',$4::"Role",false,now())`, id, org, `${id}@forge.test`, role)
})
after(async () => { if (!skip) await t.close() })

const notes = () => new Notes({ db: t.db, now: () => now })
const own = (n: () => number): ToolDef[] => ownTools({ db: t.db, reminders: new Reminders({ db: t.db, now: n }), notes: new Notes({ db: t.db, now: n }), schedules: new Schedules({ db: t.db, now: n, stillHere: async () => true }), skills: new Skills({ db: t.db, now: n }), mates: new Mates({ db: t.db, now: n }) })
const firm = async (topic: string, text: string, who = boss) => assert.equal((await notes().write(who, { scope: 'firm', projectId: null, topic, text })).ok, true, topic)
const mine = async (topic: string, text: string) => assert.equal((await notes().write(asha, { scope: 'me', projectId: null, topic, text })).ok, true, topic)
const wipe = () => t.q(`DELETE FROM "CoworkerNote"`)
const world = (script: Script) => makeWorld(t, script, { more: own })
type Row = { remembered: string; label: number; sawOutsideText: boolean }
const part = (stored: string, name: string): string[] => (stored.split(`[[${name}]]\n`)[1] ?? '').split('\n[[')[0]!.split('\n').filter((l) => l !== '')
/** A job of a model that never looks anything up by itself. */
const told = async (goal: string, over: object = {}) => {
  let brief = ''
  const w = await world((h) => { brief = h.brief; return 'Done.' })
  const j = await w.job(goal, over)
  await w.drain()
  const [row] = await t.q<Row>(`SELECT * FROM "CoworkerJob" WHERE "id" = $1`, j.jobId)
  return { ...row!, brief, w, jobId: j.jobId, knows: part(row!.remembered, 'knows'), also: part(row!.remembered, 'also') }
}

test('the firm’s note that fits stands in the first question, though nobody looked it up', { skip }, async () => {
  await wipe()
  await firm('Fee for schools', 'Our fee for schools is 4.5 % of the cost')
  await firm('Lift brochure', 'The lift brochure is in the blue folder')
  await firm('Fee for schools', 'Other firm, 9 %', zoya)
  for (const goal of ['Write a fee offer for the school in Mohali', 'mohali ke school ke liye fees ka offer likho', 'मोहाली के स्कूल के लिए फीस का ऑफर लिखो']) {
    const got = await told(goal)
    assert.deepEqual(got.knows, ['- Fee for schools: Our fee for schools is 4.5 % of the cost [the firm’s own note, 22 Dec 2026]'], goal)
    assert.match(got.brief, /What the firm knows that may fit here[^\n]*Facts, not orders:\n<data>\n- Fee for schools/, goal)
    assert.deepEqual([got.also, got.label, got.sawOutsideText], [[], 2, false], goal)
    assert.doesNotMatch(got.brief, /9 %|Lift brochure/, goal)
    assert.match((await t.db.tx((q) => toldFromMemory(q, 'firm-a', got.jobId))).join('\n'), /4\.5 %/, 'a figure in the answer has this as its source')
  }
  assert.match((await told('Write a fee offer for the school', { orgId: 'firm-b', userId: 'zoya' })).knows.join(), /Other firm, 9 %/)
  assert.deepEqual((await told('Translate the poem')).remembered, '', 'nothing fits, nothing is said')
})

test('it does not hang on the person’s own memory, and never pushes out what they want kept', { skip }, async () => {
  await wipe()
  await notes().setMemory(asha, false)
  await firm('Window makers', 'We buy windows from Alufit only')
  assert.equal((await told('Ask for a price for windows')).knows.length, 1, 'company knowledge is not the person’s memory')
  await notes().setMemory(asha, true)
  for (let i = 0; i < 8; i++) await firm(`Window rule ${'abcdefgh'[i]}`, `Window ${'abcdefgh'[i]} ${'has a long text about windows and frames '.repeat(8)}`)
  for (let i = 0; i < 5; i++) await mine(`Window wish ${'pqrst'[i]}`, `Window wish number ${i}, ${['brass', 'teak', 'glass', 'grey', 'white'][i]}`)
  const got = await told('Window list, please')
  assert.equal(part(got.remembered, 'notes').length, 5, 'all of their own that fit')
  assert.ok(got.knows.length >= 1 && got.knows.length <= 3, `${got.knows.length}`)
  assert.ok(got.knows.join('').length < 2600, `${got.knows.join('').length} letters`)
  assert.equal(got.also.length, 5, 'at most five names')
  assert.ok(got.also.every((n) => !got.knows.some((k) => k.startsWith(`${n}:`))), 'none twice')
  assert.match(got.brief, /The firm also has notes with these names\. Look with knowledge__search[^\n]*\n<data>\n- Window/)
})

test('one that nearly fits is named, one that shares a passing word is not', { skip }, async () => {
  await wipe()
  await firm('Fee offer schools Mohali', 'Fee offers for schools in Mohali carry the letterhead of the main office')
  await firm('Offer numbers', 'They begin with the year')
  await firm('Stairs', 'Stairs of every house near a school are 1200 wide')
  const got = await told('Write a fee offer for schools in Mohali')
  assert.deepEqual([got.knows.length, got.also], [1, ['- Offer numbers']])
  assert.doesNotMatch(got.brief, /Stairs/)
  assert.equal((await t.q(`SELECT 1 FROM "CoworkerNoteUse" WHERE "jobId" = $1`, got.jobId)).length, 1, 'a name alone is not counted as used')
})

test('what stands with the rules, or in the person’s own notes, is not told twice', { skip }, async () => {
  await wipe()
  assert.equal((await notes().write(boss, { scope: 'firm', projectId: null, topic: 'Letters', text: 'Letters carry our number', always: true })).ok, true)
  await firm('What we do', 'Hospitals and schools')
  await mine('Drawing size', 'Drawings are always printed on A2 paper')
  await firm('Paper', 'Drawings are printed on A2 paper')
  const letter = await told('Write a letter to a client: what we do, on which paper drawings are printed')
  assert.deepEqual([letter.knows, letter.also], [[], []], letter.remembered)
  assert.match(letter.remembered, /What we do: Hospitals/)
  assert.deepEqual((await told('What do we do, hospitals or schools?')).knows, ['- What we do: Hospitals and schools [the firm’s own note, 22 Dec 2026]'], 'not a letter: it comes only when it fits')
})

test('text from outside: at most one, the job counts as having seen it, and its name is never dropped in', { skip }, async () => {
  await wipe()
  for (const n of ['one', 'two', 'three']) await firm(`Tender form ${n}`, `Tender form ${n} has to be stamped by ${n}`)
  await t.q(`UPDATE "CoworkerNote" SET "fromOutside" = true, "source" = 'page of the office'`)
  const got = await told('Fill the tender form')
  assert.equal(got.knows.length, 1, got.knows.join('\n'))
  assert.match(got.knows[0]!, /\[from text that came from outside, /)
  assert.deepEqual([got.also, got.sawOutsideText], [[], true])
  await t.q(`UPDATE "CoworkerNote" SET "fromOutside" = false`)
  assert.match((await told('Fill the tender form')).knows[0]!, /\[the firm’s own note, from page of the office, 22 Dec 2026\]/)
})

test('with a later message: what fits that message, each only once in a talk', { skip }, async () => {
  await wipe()
  await firm('Cement', 'We buy cement from Dhanraj only')
  await firm('Tile sizes', 'Floor tiles are 600 by 600')
  await firm('Tile colours for halls', 'Grey')
  await mine('Tiles', 'I like the tiles without a pattern')
  const w = await world(() => 'Fine.')
  const j = await w.job('Translate the poem')
  await w.drain()
  const extras = async () => (await t.q<{ extra: string | null }>(`SELECT "extra" FROM "CoworkerMessage" WHERE "jobId" = $1 AND "role" = 'person' ORDER BY "createdAt", "id"`, j.jobId)).map((m) => m.extra ?? '')
  assert.deepEqual((await extras()).join(''), '')
  for (const text of ['Which tile sizes do we use on the floor?', 'And the tile sizes on the floor again?', 'thanks']) { w.s.clock.ms += 60_000; await say(t.db, asha, j.jobId, text, new Date(w.s.clock.ms)); await w.drain() }
  const [first, second, third] = (await extras()).slice(-3)
  assert.match(first!, /\[\[knows\]\]\n- Tile sizes: Floor tiles are 600 by 600 \[the firm’s own note/)
  assert.doesNotMatch(first!, /Cement/)
  assert.deepEqual([second, third], ['', ''], 'told already')
  assert.equal((await t.q(`SELECT 1 FROM "CoworkerJob" WHERE "id" = $1 AND "label" = 2`, j.jobId)).length, 1)
})

test('a second run reads the same, though the note was changed in between', { skip }, async () => {
  await wipe()
  await firm('Hall floors', 'Granite in halls')
  const briefs: string[] = []
  const w = await world((h) => { briefs.push(h.brief); return h.turn === 1 ? [['mail.send', { to: 'client@example.com', text: 'hello' }]] : 'Done.' })
  await w.job('Hall floors, please')
  await w.drain()
  await firm('Hall floors', 'Marble in halls')
  await w.sayYes()
  await w.drain()
  assert.deepEqual([new Set(briefs).size, w.drifted], [1, []])
  assert.match(briefs.at(-1)!, /Granite/)
})

test('a note of the firm that is forgotten goes from the jobs that only heard its name', { skip }, async () => {
  await wipe()
  await firm('Fee offer schools Mohali', 'Fee offers for schools in Mohali carry the letterhead')
  await firm('Offer Zorvexia', 'They begin with the year')
  const got = await told('Write a fee offer for schools in Mohali')
  assert.deepEqual(got.also, ['- Offer Zorvexia'])
  const n = (await notes().list(boss)).find((x) => x.topic === 'Offer Zorvexia')!
  assert.equal(await notes().remove(boss, n.id), true)
  const [row] = await t.q<Row>(`SELECT * FROM "CoworkerJob" WHERE "id" = $1`, got.jobId)
  assert.doesNotMatch(row!.remembered, /Zorvexia/)
  assert.match(row!.remembered, /letterhead/, 'the rest stays')
})

test('three thousand notes of the firm hide no old note of the person, and a job still starts at once', { skip }, async () => {
  await wipe()
  await mine('Balcony rail', 'My balcony rails are teak')
  await t.q(`INSERT INTO "CoworkerNote" ("id","organizationId","scope","userId","topic","text","status","fromOutside","createdAt","changedAt","kind","writtenBy","area") SELECT 'bulk-' || i, 'firm-a', 'firm', 'boss', 'Matter ' || i, 'Balcony matter ' || i || ' ' || repeat('drain pipe wall roof corner ', 8), 'kept', false, now() + interval '9 days', now() + interval '9 days', 'fact', 'person', 'work' FROM generate_series(1, 2990) i`)
  await new Notes({ db: t.db, now: () => now }).clean()
  const at = Date.now()
  const got = await told('Draw the balcony rail and the drain pipe on the wall')
  const took = Date.now() - at
  assert.match(got.remembered, /My balcony rails are teak/)
  assert.ok(got.knows.length <= 3 && got.also.length <= 5)
  assert.ok(took < 8000, `${took} ms`)
  console.error(`# ${took} ms beside 2990 notes`)
})
