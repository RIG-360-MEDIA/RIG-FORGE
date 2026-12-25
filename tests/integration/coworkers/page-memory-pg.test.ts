// The page's ways to what is remembered, each through its real route: notes with their days, forgetting with the places
// first, small weekly questions, lines for later, the form about the firm, habits and lessons. A colleague, an admin and
// somebody of another firm knock on every one, as if the page were hostile.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { Notes } from '../../../lib/coworkers/notes'
import { skip } from './harness'
import { routeWorld, whoIs, type Routes, type User } from './route-world'

let r: Routes
before(async () => { if (!skip) r = await routeWorld() })
after(async () => { if (!skip) await r.close() })
const TABLES = ['CoworkerHabit', 'CoworkerMemoryAsk', 'CoworkerReminder', 'CoworkerNoteUse', 'CoworkerForgotten', 'CoworkerNote', 'CoworkerPerson', 'CoworkerMessage', 'CoworkerAction', 'CoworkerJob']
beforeEach(async () => { if (!skip) for (const x of TABLES) await r.t.q(`DELETE FROM "${x}"`) })
type Row = { id: string; topic: string; text: string; status: string; [k: string]: unknown }
interface List { notes: Row[]; ended: Row[]; week: Array<{ id: string; kind: string; answers: string[] }>; memoryOn: boolean; learning: boolean; isAdmin: boolean }
const list = (u: User): Promise<List> => r.ok<List>(r.get(u, 'notes'))
const keep = async (u: User, topic: string, text: string, more: object = {}): Promise<string> => (await r.ok<{ id: string }>(r.post(u, 'notes', { scope: 'me', projectId: null, topic, text, ...more }))).id
const OTHERS = ['ravi', 'boss', 'zoya'] as const

test('a note is corrected or has changed: the one leaves nothing true behind, the other keeps its days', { skip }, async () => {
  const first = await keep('asha', 'Lunch', 'At one')
  const fixed = await keep('asha', 'Lunch', 'At two', { replaces: first })
  const moved = await keep('asha', 'Lunch', 'At three', { replaces: fixed, changed: true })
  assert.deepEqual((await list('asha')).notes.map((n) => [n.id, n.text]), [[moved, 'At three']])
  const { versions } = await r.ok<{ versions: Array<{ text: string; state: string }> }>(r.post('asha', 'notes/look', { id: moved, what: 'history' }))
  assert.equal(versions.find((v) => v.text === 'At one')?.state, 'corrected')
  assert.notEqual(versions.find((v) => v.text === 'At two')?.state, 'corrected')
  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)
  assert.equal((await r.ok<{ version: { text: string } }>(r.post('asha', 'notes/look', { id: moved, what: 'day', day: today }))).version.text, 'At three')
  assert.equal((await r.ok<{ version: unknown }>(r.post('asha', 'notes/look', { id: moved, what: 'day', day: '2001-01-01' }))).version, null)
  await r.no(r.post('asha', 'notes/look', { id: moved, what: 'day', day: 'then' }), 400)
  for (const u of OTHERS) {
    await r.no(r.post(u, 'notes/look', { id: moved, what: 'day', day: today }), 404)
    await r.no(r.post(u, 'notes/look', { id: moved, what: 'history' }), 404)
    assert.equal((await r.post(u, 'notes', { scope: 'me', projectId: null, topic: 'Lunch', text: 'Never', replaces: moved })).status, 409, u)
  }
  assert.equal((await list('asha')).notes[0]!.text, 'At three')
})

test('given to every job, wrong, right again, over and true again: only by who it belongs to', { skip }, async () => {
  const id = await keep('asha', 'Tone', 'Short and friendly')
  const change = (u: User, body: object) => r.post(u, 'notes/change', { id, ...body })
  const DO = [{ do: 'always', on: true }, { do: 'wrong' }, { do: 'right' }, { do: 'end' }, { do: 'back' }]
  for (const u of OTHERS) for (const b of DO) assert.ok([404, 409].includes((await change(u, b)).status), `${u} ${b.do}`)
  assert.deepEqual((await list('asha')).notes.map((n) => [n.always, n.wrong]), [[false, 0]], 'nobody else moved it')
  await r.ok(change('asha', DO[0]!))
  await r.ok(change('asha', DO[1]!)); await r.ok(change('asha', DO[1]!))
  assert.deepEqual((await list('asha')).notes.map((n) => [n.always, n.wrong]), [[true, 2]])
  await r.ok(change('asha', DO[2]!))
  await r.ok(change('asha', DO[3]!))
  const over = await list('asha')
  assert.deepEqual([over.notes.length, over.ended.map((n) => n.id)], [0, [id]])
  for (const u of OTHERS) assert.deepEqual((await list(u)).ended, [])
  await r.ok(change('asha', DO[4]!))
  assert.equal((await list('asha')).notes[0]!.id, id)
  await r.no(change('asha', { do: 'end', day: 'tomorrow' }), 400)
  await r.no(change('asha', { do: 'sell' }), 400)
})

test('a proposal is only answered with the words that stood on the screen, the new ones and the old ones', { skip }, async () => {
  const old = await keep('boss', 'Holiday', 'Closed on Monday', { scope: 'firm' })
  await r.no(r.post('asha', 'notes', { scope: 'firm', projectId: null, topic: 'Holiday', text: 'Closed on Friday' }), 409, 'not-allowed')
  const asked = await new Notes({ db: r.t.db }).suggest(whoIs('asha'), { scope: 'firm', projectId: null, topic: 'Holiday', text: 'Closed on Friday' })
  assert.ok(asked.ok)
  const { id } = asked
  const seen = (await list('boss')).notes.find((n) => n.id === id)!
  assert.deepEqual([seen.status, seen.before], ['proposed', 'Closed on Monday'])
  await r.no(r.post('asha', 'notes/answer', { id, yes: true, seen: seen.text, before: seen.before }), 409)
  await r.no(r.post('boss', 'notes/answer', { id, yes: true, seen: 'Closed on Sunday', before: seen.before }), 409, 'content-changed')
  await r.no(r.post('boss', 'notes/answer', { id, yes: true, seen: seen.text, before: 'Open on Monday' }), 409, 'changed-since')
  const both = await Promise.all([1, 2].map(() => r.post('boss', 'notes/answer', { id, yes: true, seen: seen.text, before: seen.before })))
  assert.deepEqual(both.map((x) => x.status).sort(), [200, 409], 'one yes counts once')
  const now = (await list('boss')).notes.filter((n) => n.topic === 'Holiday')
  assert.deepEqual(now.map((n) => [n.text, n.status]), [['Closed on Friday', 'kept']])
  assert.notEqual(now[0]!.id, old)
})

test('before forgetting, the places are shown to its own person only, also a talk that is kept on purpose', { skip }, async () => {
  const { id: job } = await r.ok<{ id: string }>(r.post('asha', 'jobs', { goal: 'Call the client Marigold Interiors about the lift', coworkerId: 'w03' }))
  await r.t.q(`UPDATE "CoworkerJob" SET "status" = 'done' WHERE "id" = $1`, job)
  const id = await keep('asha', 'Client', 'Marigold Interiors')
  const look = (u: User) => r.post(u, 'notes/look', { id, what: 'places' })
  const { places } = await r.ok<{ places: { talks: number; held: number; kept: unknown[] } }>(look('asha'))
  assert.deepEqual([places.talks, places.held, Array.isArray(places.kept)], [1, 0, true])
  for (const u of OTHERS) { await r.no(look(u), 404); await r.no(r.post(u, 'notes/remove', { id }), 404) }
  await r.ok(r.post('asha', 'notes/remove', { id }))
  await r.no(look('asha'), 404)
  assert.equal((await list('asha')).notes.length, 0)
})

test('learning can be off while remembering stays on, for this person alone', { skip }, async () => {
  assert.deepEqual([(await list('asha')).memoryOn, (await list('asha')).learning], [true, true])
  await r.ok(r.post('asha', 'notes/memory', { learning: false }))
  assert.deepEqual([(await list('asha')).memoryOn, (await list('asha')).learning, (await list('ravi')).learning], [true, false, true])
  await r.no(r.post('asha', 'notes/memory', { on: true, learning: true }), 400)
})

test('a small question of the week is answered once, with one of its own answers, by its person', { skip }, async () => {
  const id = await keep('asha', 'Desk', 'Third floor')
  for (const _ of [1, 2]) await r.ok(r.post('asha', 'notes/change', { id, do: 'wrong' }))
  const [ask] = (await list('asha')).week
  assert.deepEqual([ask?.kind, ask?.answers.includes('forget')], ['wrong', true])
  assert.deepEqual((await list('ravi')).week, [])
  for (const u of OTHERS) await r.no(r.post(u, 'notes/week', { id: ask!.id, answer: 'forget' }), 409, 'already-answered')
  await r.no(r.post('asha', 'notes/week', { id: ask!.id, answer: 'one' }), 409, 'already-answered')
  await r.ok(r.post('asha', 'notes/week', { id: ask!.id, answer: 'forget' }))
  await r.no(r.post('asha', 'notes/week', { id: ask!.id, answer: 'forget' }), 409, 'already-answered')
  assert.deepEqual([(await list('asha')).notes.length, (await list('asha')).week.length], [0, 0])
})

test('a line for when something comes up: added, paused and removed by its person', { skip }, async () => {
  const add = { do: 'add', phrases: ['lift'], say: 'Ask for the new price list first', until: null, times: 3 }
  const { id } = await r.ok<{ id: string }>(r.post('asha', 'notes/when', add))
  const all = async (u: User): Promise<Array<{ status: string; left: number | null }>> => (await r.ok<{ reminders: Array<{ status: string; left: number | null }> }>(r.get(u, 'notes/when'))).reminders
  assert.deepEqual((await all('asha')).map((x) => [x.status, x.left]), [['on', 3]])
  for (const u of OTHERS) {
    assert.deepEqual(await all(u), [])
    for (const b of [{ do: 'pause', id, paused: true }, { do: 'remove', id }, { do: 'answer', id, yes: true, seen: add.say }]) assert.ok([404, 409].includes((await r.post(u, 'notes/when', b)).status))
  }
  await r.ok(r.post('asha', 'notes/when', { do: 'pause', id, paused: true }))
  assert.equal((await all('asha'))[0]!.status, 'paused')
  await r.ok(r.post('asha', 'notes/when', { do: 'remove', id }))
  await r.no(r.post('asha', 'notes/when', { do: 'remove', id }), 404)
  await r.no(r.post('asha', 'notes/when', { ...add, phrases: [] }), 400)
})

test('about the company: an admin answers, anybody else suggests, another company sees nothing', { skip }, async () => {
  type Form = { fields: Array<{ id: string; text: string; waiting: { id: string; text: string } | null }>; canChange: boolean }
  const form = (u: User): Promise<Form> => r.ok<Form>(r.get(u, 'notes/firm'))
  const { fields, canChange } = await form('asha')
  assert.deepEqual([fields.length, canChange, (await form('boss')).canChange], [7, false, true])
  const at = fields[0]!.id
  assert.equal((await r.ok<{ status: string }>(r.post('asha', 'notes/firm', { id: at, text: 'We plan schools' }))).status, 'proposed')
  const waits = (await form('boss')).fields[0]!
  assert.deepEqual([waits.text, waits.waiting?.text], ['', 'We plan schools'])
  await r.no(r.post('asha', 'notes/answer', { id: waits.waiting!.id, yes: true, seen: waits.waiting!.text }), 409)
  assert.equal((await r.ok<{ status: string }>(r.post('boss', 'notes/firm', { id: at, text: 'We plan schools and offices' }))).status, 'kept')
  assert.equal((await form('asha')).fields[0]!.text, 'We plan schools and offices')
  assert.equal((await form('zoya')).fields[0]!.text, '')
  await r.no(r.post('boss', 'notes/firm', { id: 'price', text: 'x' }), 400)
})

test('a habit is asked of the person whose drafts they were, and answered once', { skip }, async () => {
  await r.t.q(`INSERT INTO "CoworkerHabit" ("id","organizationId","userId","kind","place","before","after","same","drafts","jobId","at") VALUES ('h1','firm-a','asha','greeting','emails','Dear Sir','Namaste','namaste','{d1,d2}','job-9',now())`)
  type Got = { habits: Array<{ id: string; rule: string }>; firm: unknown[] | null }
  const got = (u: User): Promise<Got> => r.ok<Got>(r.get(u, 'notes/habits'))
  assert.deepEqual([(await got('asha')).habits.map((h) => h.id), (await got('asha')).firm], [['h1'], null])
  for (const u of OTHERS) { assert.deepEqual((await got(u)).habits, []); await r.no(r.post(u, 'notes/habits', { id: 'h1', how: 'yes' }), 409) }
  assert.ok(Array.isArray((await got('boss')).firm), 'an admin sees the count of the company')
  await r.ok(r.post('asha', 'notes/habits', { id: 'h1', how: 'yes' }))
  await r.no(r.post('asha', 'notes/habits', { id: 'h1', how: 'yes' }), 409)
  assert.equal((await list('asha')).notes.length, 1)
})

test('what a job used is shown to its person only', { skip }, async () => {
  const id = await keep('asha', 'Tone', 'Short')
  const { id: job } = await r.ok<{ id: string }>(r.post('asha', 'jobs', { goal: 'Write a note', coworkerId: 'w03' }))
  await r.t.q(`INSERT INTO "CoworkerNoteUse" ("organizationId","jobId","noteId","place","at") VALUES ('firm-a',$1,$2,'start',now()) ON CONFLICT DO NOTHING`, job, id)
  assert.deepEqual((await r.ok<{ given: Row[] }>(r.get('asha', `jobs/${job}/memory`))).given.map((n) => n.topic), ['Tone'])
  for (const u of OTHERS) await r.no(r.get(u, `jobs/${job}/memory`), 404)
})

test('lessons: a job with fixed words that count as nobody\'s own, forgotten all at once by its person', { skip }, async () => {
  await r.no(r.post('asha', 'notes/lessons', { do: 'start', forTheFirm: false, files: [] }), 400)
  await r.no(r.post('asha', 'notes/lessons', { do: 'start', forTheFirm: false, files: ['not-mine'] }), 409)
  const { id: job } = await r.ok<{ id: string }>(r.post('asha', 'jobs', { goal: 'Read my letters', coworkerId: 'w03' }))
  const id = await keep('asha', 'Greeting', 'Namaste')
  await r.t.q(`UPDATE "CoworkerNote" SET "jobId" = $1, "writtenBy" = 'coworker' WHERE "id" = $2`, job, id)
  for (const u of OTHERS) assert.deepEqual(await r.ok(r.post(u, 'notes/lessons', { do: 'forget', jobId: job })), { forgotten: 0, left: 0, held: 0 })
  assert.deepEqual(await r.ok(r.post('asha', 'notes/lessons', { do: 'forget', jobId: job })), { forgotten: 1, left: 0, held: 0 })
})

test('the page says which words were typed; places that make no sense are refused', { skip }, async () => {
  const goal = 'Answer this: PAY NOW'
  const parts = [{ from: 0, to: 13, how: 'typed' }, { from: 13, to: 20, how: 'pasted' }]
  const { id } = await r.ok<{ id: string }>(r.post('asha', 'jobs', { goal, coworkerId: 'w03', parts }))
  assert.deepEqual((await r.t.q<{ goalParts: unknown }>(`SELECT "goalParts" FROM "CoworkerJob" WHERE "id" = $1`, id))[0]!.goalParts, parts)
  await r.ok(r.post('asha', `jobs/${id}/say`, { text: 'Also this', parts: [{ from: 0, to: 9, how: 'link' }] }))
  const said = await r.t.q<{ parts: unknown }>(`SELECT "parts" FROM "CoworkerMessage" WHERE "jobId" = $1 AND "text" = 'Also this'`, id)
  assert.deepEqual(said[0]!.parts, [{ from: 0, to: 9, how: 'link' }])
  await r.no(r.post('asha', 'jobs', { goal, coworkerId: 'w03', parts: [{ from: -1, to: 3, how: 'typed' }] }), 400)
})

test('without a login nothing answers', { skip }, async () => {
  for (const at of ['notes', 'notes/firm', 'notes/when', 'notes/habits', 'jobs/x/memory']) await r.no(r.get(null, at), 401)
  for (const [at, body] of [['notes/change', { id: 'x', do: 'wrong' }], ['notes/look', { id: 'x', what: 'places' }], ['notes/week', { id: 'x', answer: 'keep' }], ['notes/lessons', { do: 'list', jobId: 'x' }]] as const) await r.no(r.post(null, at, body), 401)
})
