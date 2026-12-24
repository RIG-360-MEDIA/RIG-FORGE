// A very long job is gone through again from its start after every answer of the person. That must stay quick.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { z } from 'zod'

import { defineAction, type ToolDef } from '../../../lib/coworkers/tools'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld } from './world'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase() })
after(async () => { if (!skip) await t.close() })

const TURNS = 100
const EACH = 6
/** Every sheet says something else, so the job is never taken for one that goes in circles. */
const sheet = (n: number): string => Array.from({ length: 24 }, (_, i) => `Item ${n}-${i}: ${['door', 'window', 'tile', 'lamp', 'pipe', 'beam'][(n * 7 + i) % 6]} of type ${(n * 31 + i * 17) % 997}, Rs ${n * 100 + i} each.`).join('\n')

test('a job of 600 steps with a small model: carried on after a yes, it is where it was within seconds', { skip }, async () => {
  const sheets: ToolDef = { id: 'sheets', name: 'Sheets', actions: { open: defineAction({ risk: 'R', args: z.object({ n: z.number() }).strict(), summary: ({ n }) => `Open sheet ${n}`, run: async ({ n }) => ({ result: { n, text: sheet(n) }, label: 'work' as const, outsideText: false }) }) } }
  let turn = 0
  const w = await makeWorld(t, (h) => {
    if (h.tools?.length === 0) return `Sheets read so far: ${turn * EACH}. Next: go on.`
    if (turn < TURNS) { turn += 1; return Array.from({ length: EACH }, (_, i) => ['sheets.open', { n: (turn - 1) * EACH + i }] as [string, unknown]) }
    return turn++ === TURNS ? [['mail.send', { to: 'ravi@x.example', text: 'All sheets are read.' }]] : 'All sheets are read.'
  }, { more: () => [sheets], contextTokens: 32_000 })
  const { jobId } = await w.job('Read all 600 sheets and tell Ravi')
  await t.q(`UPDATE "CoworkerJob" SET "maxSteps" = 700 WHERE "id" = $1`, jobId)
  let at = Date.now()
  await w.drain()
  const first = Date.now() - at
  assert.deepEqual(w.faults, [])
  assert.equal((await w.row(jobId)).status, 'waiting', JSON.stringify(await w.row(jobId)).slice(0, 600))
  assert.ok((await w.row(jobId)).steps >= TURNS * EACH)
  const asked = w.calls()
  await w.sayYes()
  at = Date.now()
  await w.drain()
  const again = Date.now() - at
  console.log(`# first ${first} ms, again ${again} ms, ${asked} questions to the model, ${w.calls() - asked} after the yes`)
  assert.equal((await w.row(jobId)).status, 'done')
  assert.deepEqual(w.drifted, [])
  assert.ok(w.calls() - asked <= 4, 'nothing is asked of the model a second time')
  assert.ok(again < 20_000, `${again} ms`)
})
