// A form in the person's own Chrome that a coworker puts up again: what counts as the same form, and who it reaches.
// Real database, real gate; only the model and Chrome are pretended.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import type { CommandSender } from '../../../lib/coworkers/link'
import { browserTools } from '../../../lib/coworkers/tools-browser'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld } from './world'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase() })
after(async () => { if (!skip) await t.close() })

const chrome = { send: async () => ({ sent: true, text: 'Opening hours 10 to 5' }) } as unknown as CommandSender
const form = (check: string, values: Record<string, string>) => ({ address: 'https://office.example/write', sendsTo: 'https://office.example/save', button: 'Send', values, check: check.repeat(32) })

test('a no holds when the page only looks a little different; after it was sent it is not sent again, also from a changed page; the same person twice is told', { skip }, async () => {
  const one = { To: 'ravi@x.example', Text: 'one' }
  const turns = [form('a', one), form('b', one), form('b', { ...one, Text: 'two' }), form('b', { ...one, Text: 'two' }), form('c', { ...one, Text: 'two' }), form('c', { To: 'meena@x.example', Text: 'two' })]
  const w = await makeWorld(t, (h) => (turns[h.turn - 1] ? [['forms.submit', turns[h.turn - 1]]] : 'end'), { more: () => browserTools(chrome, ['forge.example']) })
  const { jobId } = await w.job('write to ravi@x.example and meena@x.example')
  await w.drain()
  const [card] = await w.waiting()
  assert.equal((await w.approvals.reject('firm-a', 'asha', card!.id)).ok, true)
  await w.main.wakeAfterAnswer('firm-a', card!.id)
  for (let i = 0; i < 4; i++) { await w.drain(); await w.sayYes() }
  const rows = await t.q<{ requestKey: string; status: string; reason: string }>(`SELECT "requestKey","status","reason" FROM "CoworkerAction" WHERE "jobId" = $1 ORDER BY "requestKey"`, jobId)
  assert.deepEqual(rows.map((a) => [a.requestKey, a.status, a.reason]), [
    ['t1c0', 'rejected', 'rejected'], ['t2c0', 'refused', 'said-no'], ['t3c0', 'done', 'same-person'], ['t4c0', 'refused', 'done-already'], ['t5c0', 'refused', 'done-already'], ['t6c0', 'done', 'send'],
  ])
})
