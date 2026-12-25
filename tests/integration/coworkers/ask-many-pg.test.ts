// A question with several choices, answered on the page's route, and heard by the coworker as the person meant it.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { personTool } from '../../../lib/coworkers/tools-person'
import { skip } from './harness'
import { routeWorld, type Routes } from './route-world'
import { makeWorld } from './world'

let r: Routes
before(async () => { if (!skip) r = await routeWorld() })
after(async () => { if (!skip) await r.close() })

test('the person ticks two of three: stored once, told to the coworker, refused for anybody else', { skip }, async () => {
  const heard: string[] = []
  const w = await makeWorld(r.t, (h) => { if (h.coworker === 'aside') return 'Papers'; heard.push(h.all); return heard.length === 1 ? [['person.ask', { questions: [{ question: 'Which papers?', choices: ['Plan', 'Bill', 'फोटो'], many: true }, { question: 'Which day?', choices: ['Monday', 'Friday'] }] }]] : 'Sent with both.' }, { more: () => [personTool()] })
  const { jobId } = await w.job('Send the papers')
  await w.drain()
  const [a] = await r.t.q<{ id: string; hash: string }>(`SELECT "id", "hash" FROM "CoworkerAction" WHERE "jobId" = $1 AND "status" = 'waiting'`, jobId)
  const { id, hash } = a!
  for (const u of ['ravi', 'boss', 'zoya'] as const) assert.notEqual((await r.post(u, 'answer', { id, hash, answers: [['Plan'], 'Monday'] })).status, 200, u)
  for (const bad of [[[], 'Monday'], [[1], 'Monday'], [Array.from({ length: 11 }, (_, i) => `${i}`), 'Monday'], [{ a: 1 }, 'Monday']]) await r.no(r.post('asha', 'answer', { id, hash, answers: bad }), 400)
  for (const bad of [[['Plan', 'plan'], 'Monday'], [['Plan'], ['Monday', 'Friday']]]) assert.equal((await r.post('asha', 'answer', { id, hash, answers: bad })).status, 409)
  assert.equal((await r.post('asha', 'answer', { id, hash: 'another question', answers: [['Plan'], 'Monday'] })).status, 409, 'the question on the screen is not the one that stands there now')
  await r.ok(r.post('asha', 'answer', { id, hash, answers: [['Plan', 'फोटो'], 'Monday'] }))
  assert.equal((await r.post('asha', 'answer', { id, hash, answers: [['Bill'], 'Friday'] })).status, 409, 'once')
  await w.drain()
  const [row] = await r.t.q<{ status: string; result: unknown }>(`SELECT "status","result" FROM "CoworkerAction" WHERE "id" = $1`, id)
  assert.deepEqual([row!.status, row!.result], ['done', { answers: [{ question: 'Which papers?', answer: 'Plan; फोटो', chosen: ['Plan', 'फोटो'] }, { question: 'Which day?', answer: 'Monday' }] }])
  assert.match(heard[1]!, /Plan; फोटो|"फोटो"/)
  assert.equal((await w.row(jobId)).status, 'done')
})

test('one choice only is a suggestion: the question stands at once, and own words answer it', { skip }, async () => {
  const heard: string[] = []
  const w = await makeWorld(r.t, (h) => { if (h.coworker === 'aside') return 'Engineer'; heard.push(h.all); return heard.length === 1 ? [['person.ask', { questions: [{ question: 'Who is the site engineer?', choices: [{ choice: 'The same as last time', best: true }] }] }]] : 'Noted.' }, { more: () => [personTool()] })
  const { jobId } = await w.job('Hand in the registration')
  await w.drain()
  const [a] = await r.t.q<{ id: string; hash: string }>(`SELECT "id", "hash" FROM "CoworkerAction" WHERE "jobId" = $1 AND "status" = 'waiting'`, jobId)
  assert.ok(a, 'it was not turned down')
  assert.equal(heard.length, 1)
  await r.ok(r.post('asha', 'answer', { id: a.id, hash: a.hash, answers: ['Farhan Shaikh'] }))
  await w.drain()
  assert.match(heard[1]!, /Farhan Shaikh/)
  assert.equal((await w.row(jobId)).status, 'done')
})
