// Which questions go to the new chat engine, what is sent along, and when the
// chat goes back to its present search.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { toolCallsForStorage } from '../../../lib/privacy/tool-call-log'
import { askDoor, NOT_WORKING, type ChatDeps, type ChatQuestion } from '../../../lib/rag/forge-door/chat'
import { doorFor } from '../../../lib/rag/forge-door/config'
import { openDoor } from '../../../lib/rag/forge-door/client'
import { answersBack, wantsFiles, type StoredTurn } from '../../../lib/rag/forge-door/talk'
import { previousSearchFrom } from '../../../lib/rag/understand'
import { historyCarriesNas } from '../../../lib/llm/egress'
import { ENV, fakeDoor, QUESTION, reply, source, type FakeDoor } from './fake-door'

const Q: ChatQuestion = { organizationId: 'org-a', user: { id: 'u-1' }, conversationId: 'c-1', question: QUESTION }

/** Turns as the database gives them: newest first, the message being answered on top. */
function deps(door: FakeDoor, earlier: StoredTurn[] = [], env: Record<string, string | undefined> = ENV): ChatDeps & { reads: string[] } {
  const reads: string[] = []
  let t = 0
  return {
    reads,
    access: (org) => doorFor(org, env),
    foldersOf: async () => [],
    open: (access) => openDoor(access, door.fetch),
    recent: async (id) => { reads.push(id); return [{ role: 'USER', content: 'now', toolCalls: null }, ...earlier] },
    clock: { now: () => t, sleep: async (ms) => { t += ms } },
  }
}
const quiet = async <T>(run: () => Promise<T>): Promise<{ value: T; lines: string[] }> => {
  const lines: string[] = []
  const old = console.warn
  console.warn = (...a: unknown[]) => { lines.push(a.map(String).join(' ')) }
  try { return { value: await run(), lines } } finally { console.warn = old }
}
/** The stored form of an answer, through the same cleaning the chat history uses. */
const stored = (calls: unknown): unknown => JSON.parse(JSON.stringify(toolCallsForStorage(calls)))

test('switch off, or an organisation without an entry: no call and nothing read', async () => {
  for (const env of [{ ...ENV, FORGE_DOOR: 'off' }, { ...ENV, FORGE_DOOR: undefined }]) {
    const door = fakeDoor()
    const d = deps(door, [], env)
    assert.equal(await askDoor(Q, d), null)
    assert.deepEqual([door.seen.length, d.reads.length], [0, 0])
  }
  const door = fakeDoor()
  const d = deps(door)
  assert.equal(await askDoor({ ...Q, organizationId: 'org-c' }, d), null)
  assert.deepEqual([door.seen.length, d.reads.length], [0, 0])
})

test('a bylaws question goes to the door and comes back with its page', async () => {
  const door = fakeDoor()
  const got = await askDoor(Q, deps(door))
  assert.ok(got)
  assert.ok(got.text.includes('Leave 3 m open in front.') && got.text.includes('/api/forge-door/page?origin=law&piece=41&page=12'))
  assert.equal(got.outcome, 'answered')
  assert.deepEqual(door.seen[0]!.body, { readers: [{ user: 'u-1', groups: ['staff'], shut: [] }], question: QUESTION, before: [] })
})

test('greetings and requests for an action stay where they are', async () => {
  for (const question of ['hello', 'create a task to check the setback drawing', 'mark my task done']) {
    const door = fakeDoor()
    assert.equal(await askDoor({ ...Q, question }, deps(door)), null)
    assert.equal(door.seen.length, 0, question)
  }
})

test('a question about what the app holds is taken from the door only with app facts', async () => {
  const door = fakeDoor()
  assert.equal(await askDoor({ ...Q, question: 'what are my open tasks?' }, deps(door)), null)
  assert.equal(door.seen[0]!.body.app_only, true)

  const facts = [{ from: 'tasks', title: '2 open tasks of you.', total: 2, rows: [{ text: 'Fix [it](https://evil.example)', link: '/dashboard/projects/p1' }], at: '2026-06-10T05:00:00.000Z' }]
  const got = await askDoor({ ...Q, question: 'what are my open tasks?' }, deps(fakeDoor([{ state: 'done', steps: [], reply: reply({ parts: [], text: 'Here.', note: '', facts }) }])))
  assert.equal(got!.model, 'nas-forge-door') // names of projects: later turns stay on our own model
  assert.equal(got!.toolCalls[0]!.name, 'forge_app_facts')
  assert.match(got!.text, /\*\*In Forge now\*\*[\s\S]*2 open tasks[\s\S]*From Forge tasks, 10 June 2026 at 10:30\./)
  assert.ok(got!.text.includes('\\[it\\]'), 'a link typed into a title stays text')

  // A list of the app never goes back to a model as what was said before.
  const next = fakeDoor()
  await askDoor(Q, deps(next, [
    { role: 'ASSISTANT', content: got!.text, toolCalls: stored(got!.toolCalls) },
    { role: 'USER', content: 'what are my open tasks?', toolCalls: null },
  ]))
  assert.doesNotMatch(JSON.stringify(next.seen[0]!.body.before), /evil|Fix/)
})

test('a follow-up carries the last turns and the place of the answer before', async () => {
  const first = (await askDoor(Q, deps(fakeDoor())))!
  const earlier: StoredTurn[] = [
    { role: 'ASSISTANT', content: first.text, toolCalls: stored(first.toolCalls) },
    { role: 'USER', content: QUESTION, toolCalls: null },
  ]
  const door = fakeDoor()
  assert.ok(await askDoor({ ...Q, question: 'and for commercial?' }, deps(door, earlier)))
  const sent = door.seen[0]!.body
  assert.deepEqual(sent.place, { number: 5, name: 'Dehradun', not_held: '' })
  const before = sent.before as Array<{ question: string; answer: string }>
  assert.equal(before.length, 1)
  assert.equal(before[0]!.question, QUESTION)
  assert.ok(before[0]!.answer.startsWith('Leave 3 m open in front.') && !before[0]!.answer.includes('/api/'))
})

test('at most three turns, oldest first, each short enough for the door', async () => {
  const earlier: StoredTurn[] = [5, 4, 3, 2, 1].flatMap((n) => [
    { role: 'ASSISTANT', content: `answer ${n} ${'क'.repeat(9000)}`, toolCalls: null },
    { role: 'USER', content: `question ${n} ${'क'.repeat(3900)}`, toolCalls: null },
  ])
  const door = fakeDoor()
  await askDoor({ ...Q, question: `${QUESTION} ${'क'.repeat(3900)}` }, deps(door, earlier))
  const before = door.seen[0]!.body.before as Array<{ question: string; answer: string }>
  assert.deepEqual(before.map((b) => b.question.slice(0, 10)), ['question 3', 'question 4', 'question 5'])
  assert.ok(Buffer.byteLength(door.seen[0]!.raw) < 64 * 1024)
})

test('the answer to a question of the door goes to the door, small talk does not', async () => {
  const asked = (await askDoor(Q, deps(fakeDoor([{ state: 'done', steps: [], reply: reply({ status: 'ask', missing: 'the width of the road', text: 'To answer this I need the width of the road in front.', parts: [] }) }]))))!
  assert.equal(asked.outcome, 'clarify')
  const earlier: StoredTurn[] = [{ role: 'ASSISTANT', content: asked.text, toolCalls: stored(asked.toolCalls) }, { role: 'USER', content: QUESTION, toolCalls: null }]
  for (const [question, goes] of [['the front one is 9 metres wide', true], ['a new building', true], ['thanks', false], ['never mind, forget it', false]] as const) {
    const door = fakeDoor()
    await askDoor({ ...Q, question }, deps(door, earlier))
    assert.equal(door.seen.length > 0, goes, question)
  }
  assert.equal(answersBack('x '.repeat(200)), false, 'a long new message is not a short answer')
})

test('a place is not carried over an answer of the present search', async () => {
  const first = (await askDoor(Q, deps(fakeDoor())))!
  const door = fakeDoor()
  await askDoor({ ...Q, question: 'and for commercial?' }, deps(door, [
    { role: 'ASSISTANT', content: 'other place', toolCalls: [{ name: 'bylaws_search', args: { query: 'parking in Lucknow' } }] },
    { role: 'USER', content: 'parking in Lucknow', toolCalls: null },
    { role: 'ASSISTANT', content: first.text, toolCalls: stored(first.toolCalls) },
    { role: 'USER', content: QUESTION, toolCalls: null },
  ]))
  assert.ok(door.seen.length > 0)
  assert.equal('place' in door.seen[0]!.body, false)
})

test('two firms never share a key, a ticket or a place', async () => {
  const door = fakeDoor()
  await askDoor(Q, deps(door))
  await askDoor({ ...Q, organizationId: 'org-b', conversationId: 'c-2' }, deps(door))
  assert.deepEqual([...new Set(door.seen.map((s) => s.firm))], ['firm_one', 'firm_two'])
  const [one, two] = ['firm_one', 'firm_two'].map((f) => door.seen.filter((s) => s.firm === f))
  assert.notEqual(one!.at(-1)!.body.ticket, two!.at(-1)!.body.ticket)
  assert.equal(door.seen.filter((s) => s.path === '/v1/start').some((s) => 'place' in s.body), false, 'the place of one talk is not in the other')
  // The same person and ticket with the other firm's key: not given out.
  const other = openDoor(doorFor('org-b', ENV)!, door.fetch)
  assert.equal((await other.look('u-1', String(one!.at(-1)!.body.ticket))).kind, 'lost')
  assert.ok(!JSON.stringify(door.seen).includes('key-of-firm'), 'a key is never sent')
})

test('every kind of trouble is said to the person, never answered by the old library, and the log says nothing of the question', async () => {
  const bad = (status: number) => fakeDoor(undefined, { '/v1/start': () => new Response('{}', { status }) })
  const said = (body: unknown) => fakeDoor([body])
  const doors: FakeDoor[] = [
    fakeDoor(undefined, { '/v1/start': () => { throw new TypeError('fetch failed') } }),
    bad(401), bad(403), bad(429), bad(500), bad(502), bad(503),
    said({ state: 'failed', steps: [], code: 500, why: 'something went wrong here' }),
    said({ state: 'failed', steps: [], code: 429, why: 'busy' }),
    said({ state: 'done', steps: [], reply: { nonsense: true } }),
    said({ state: 'working', steps: [] }),
    said({ state: 'done', steps: [], reply: reply({ status: 'no_model', text: 'The answer writer is not available.', parts: [] }) }),
  ]
  for (const door of doors) {
    const { value, lines } = await quiet(() => askDoor(Q, deps(door)))
    assert.equal(value?.outcome, 'unavailable')
    assert.match(value!.text, /try again in a few minutes/)
    assert.doesNotMatch(value!.text, /not found/i)
    assert.equal(lines.length, 1)
    assert.ok(!/setback|Dehradun|key-of-firm|u-1|Leave 3/.test(lines[0]!), lines[0])
  }
  const broken = deps(fakeDoor())
  broken.recent = async () => { throw new Error(`database: ${QUESTION}`) }
  const { value, lines } = await quiet(() => askDoor(Q, broken))
  assert.equal(value, null)
  assert.ok(!lines.join().includes('setback'))
})

test('an honest "not found" for a state that is held is shown and does not go back', async () => {
  const text = 'I did not find this in the papers we hold for Dehradun.'
  const got = await askDoor(Q, deps(fakeDoor([{ state: 'done', steps: [], reply: reply({ status: 'not_found', text, parts: [], note: '' }) }])))
  assert.equal(got?.outcome, 'not_found')
  assert.ok(got?.text.includes(text))
})

test('a part of the engine is down: said honestly, never as "not found", and the talk goes on where it was', async () => {
  const broken = { state: 'failed', steps: ['papers of Dehradun'], code: 'broken', why: 'a part was down' }
  const first = (await askDoor(Q, deps(fakeDoor())))!
  const talk: StoredTurn[] = [{ role: 'ASSISTANT', content: first.text, toolCalls: stored(first.toolCalls) }, { role: 'USER', content: QUESTION, toolCalls: null }]
  const { value: got, lines } = await quiet(() => askDoor({ ...Q, question: 'and for commercial?' }, deps(fakeDoor([broken]), talk)))
  assert.equal(got?.text, NOT_WORKING)
  assert.equal(got?.outcome, 'unavailable')
  assert.match(NOT_WORKING, /try again/)
  assert.doesNotMatch(NOT_WORKING, /not f(?:ou|i)nd|no such|papers/i)
  assert.ok(!lines.join().includes('commercial'))

  const after: StoredTurn[] = [{ role: 'ASSISTANT', content: got!.text, toolCalls: stored(got!.toolCalls) }, { role: 'USER', content: 'and for commercial?', toolCalls: null }, ...talk]
  for (const question of ['try again', 'and for commercial?']) {
    const door = fakeDoor()
    assert.ok(await askDoor({ ...Q, question }, deps(door, after)), question)
    assert.deepEqual(door.seen[0]!.body.place, { number: 5, name: 'Dehradun', not_held: '' })
  }
})

test('what is stored lets the present search go on, and marks office text as office text', async () => {
  const law = (await askDoor(Q, deps(fakeDoor())))!
  assert.equal(previousSearchFrom(stored(law.toolCalls))?.source, 'bylaws')
  assert.equal(historyCarriesNas([{ provider: law.provider, model: law.model, toolCalls: stored(law.toolCalls) }]), false)
  const parts = [{ text: 'x', words: 'y', unclear: false, source: source({ origin: 'office' }), based_on: [] }]
  const office = (await askDoor(Q, deps(fakeDoor([{ state: 'done', steps: [], reply: reply({ parts }) }]))))!
  assert.equal(historyCarriesNas([{ provider: office.provider, model: office.model, toolCalls: stored(office.toolCalls) }]), true)
  const fromSum = [{ text: 'x', words: 'y', unclear: false, source: source({ origin: 'sum', piece: 0 }), based_on: [source({ origin: 'project' })] }]
  const sum = (await askDoor(Q, deps(fakeDoor([{ state: 'done', steps: [], reply: reply({ parts: fromSum }) }]))))!
  assert.equal(historyCarriesNas([{ provider: sum.provider, model: sum.model }]), true)
})

test('asking for photos, drawings, models or films of the office goes to the door, and the talk then holds office text', async () => {
  const picture = { picture: 5, name: 'plan.dwg', folder: 'Work / Lake villa', day: '2025-03-02', file: { server: 'DRIVE1', path: '/Work/Lake villa/plan.dwg' } }
  for (const question of ['show me photos of the lake villa', 'Show me electric room layouts from our old projects', 'send the dwg of the pump room', 'lake villa ka naksha dikhao', 'find the walkthrough video of the school', 'लेक विला की फोटो दिखाओ']) {
    assert.ok(wantsFiles(question), question)
    const door = fakeDoor([{ state: 'done', steps: [], reply: reply({ status: 'pictures', text: 'These files fit best.', parts: [], pictures: [picture] }) }])
    const got = await askDoor({ ...Q, question }, deps(door))
    assert.ok(got, question)
    assert.ok(got.text.includes('/api/forge-door/picture?picture=5'))
    assert.deepEqual([got.outcome, got.model], ['answered', 'nas-forge-door'])
  }
  for (const question of ['create a drawing task for the lake villa and show it', 'show my profile picture', 'show my open tasks', 'show the rule for layouts', 'thanks for the photos']) assert.ok(!wantsFiles(question), question)
})

test('a state that is not held yet: said alone, or above what else was found', async () => {
  const none = await askDoor(Q, deps(fakeDoor([{ state: 'done', steps: [], reply: reply({ held: false, status: 'not_found', parts: [] }) }])))
  assert.equal(none?.outcome, 'not_found')
  assert.equal(none?.text, 'The library holds no papers for Dehradun yet, so there is no rule of its own to show.')
  const other = await askDoor(Q, deps(fakeDoor([{ state: 'done', steps: [], reply: reply({ held: false }) }])))
  assert.equal(other?.outcome, 'answered')
  assert.match(other!.text, /Leave 3 m open in front\.[\s\S]*holds no papers for Dehradun yet/)
})
