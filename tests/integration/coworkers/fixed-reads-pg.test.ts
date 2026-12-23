// A report by a ready skill stands on fixed reads. What did not come through is written under it by the program.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { z } from 'zod'

import { gapsIn } from '../../../lib/coworkers/fixed-reads'
import { Skills } from '../../../lib/coworkers/skills'
import { BUILT_IN } from '../../../lib/coworkers/skills-list'
import { defineAction, NotDoneError, type ToolDef } from '../../../lib/coworkers/tools'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { say } from '../../../lib/coworkers/chat'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase() })
after(async () => { if (!skip) await t.close() })

const read = (broken: readonly string[], name: string) => defineAction({ risk: 'R', args: z.strictObject({ of: z.string().default('all') }), summary: () => name, run: async (a) => {
  if (broken.includes(name) || broken.includes(`${name}:${a.of}`)) throw new NotDoneError('timeout')
  return { result: { rows: [name] }, label: 'work', outsideText: false }
} })
const forge = (broken: readonly string[]): ToolDef[] => [
  { id: 'projects', name: 'Projects', about: 'projects', actions: { list: read(broken, 'projects.list'), health: read(broken, 'projects.health') } },
  { id: 'tasks', name: 'Tasks', about: 'tasks', actions: { list: read(broken, 'tasks.list') } }, { id: 'tickets', name: 'Tickets', about: 'tickets', actions: { list: read(broken, 'tickets.list') } },
]
const world = (script: Script, broken: readonly string[]) => makeWorld(t, script, { more: () => [...ownTools({ skills: new Skills({ db: t.db }), db: t.db } as never).filter((x) => x.id === 'skills'), ...forge(broken)] })
const K07 = { skill: { id: 'k07', name: 'Weekly project report' } }
const answers = (jobId: string) => t.q<{ text: string }>(`SELECT "text" FROM "CoworkerMessage" WHERE "jobId" = $1 AND "role" = 'coworker' ORDER BY "createdAt", "id"`, jobId)

test('what failed and what was never looked up stand under the report, and the job is only partly done', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['skills.read', K07]] : h.turn === 2 ? [['projects.list', {}], ['projects.health', { of: 'a' }], ['projects.health', { of: 'b' }], ['tickets.list', {}]] : h.turn === 3 ? 'All projects are fine.' : 'All projects are fine.'), ['tickets.list', 'projects.health:b'])
  const { jobId } = await w.job('Make the weekly project report')
  await w.drain()
  const row = await w.row(jobId) as unknown as { status: string; outcome: string; answer: string }
  assert.deepEqual([row.status, row.outcome], ['done', 'partly'])
  assert.match(row.answer, /^All projects are fine\.[^]*\n\nNot available for this report:\n- How the projects stand: 1 of 2 could not be read\n- The tasks: not looked up\n- The open questions \(tickets\): could not be read$/)
  assert.equal((await answers(jobId)).at(-1)!.text, row.answer, 'the talk shows the same')
  assert.equal(await say(t.db, { orgId: 'firm-a', userId: 'asha' }, jobId, 'Thank you', new Date(w.s.clock.ms)).then((r) => r.ok), true)
  await w.drain()
  assert.doesNotMatch((await answers(jobId)).at(-1)!.text, /Not available/, 'said once')
})

test('nothing is added when all came through, also after a second try; nor to a job without such a skill, nor to a helper', { skip }, async () => {
  let broken = ['tasks.list']
  const all: Array<[string, unknown]> = [['projects.list', {}], ['projects.health', {}], ['tasks.list', {}], ['tickets.list', {}]]
  const w = await makeWorld(t, (h) => {
    if (h.goal === 'Look at the tasks') return h.turn === 1 ? [['tasks.list', {}]] : 'Seen.'
    if (h.turn === 1) return [['skills.read', K07]]
    if (h.turn === 2) return all
    if (h.turn === 3) { broken = []; return [['tasks.list', {}]] }
    return 'Report.'
  }, { more: () => [...ownTools({ skills: new Skills({ db: t.db }), db: t.db } as never).filter((x) => x.id === 'skills'), ...['projects', 'tasks', 'tickets'].map((id): ToolDef => {
    const def = forge([]).find((x) => x.id === id)!
    return id !== 'tasks' ? def : { ...def, actions: { list: defineAction({ risk: 'R', args: z.strictObject({}), summary: () => 'tasks', run: async () => { if (broken.length > 0) throw new NotDoneError('timeout'); return { result: { rows: [] }, label: 'work', outsideText: false } } }) } }
  })] })
  const { jobId } = await w.job('Make the weekly project report')
  await w.drain()
  assert.doesNotMatch((await w.row(jobId) as unknown as { answer: string }).answer, /Not available/)
  broken = ['tasks.list']
  const other = await w.job('Look at the tasks')
  await w.drain()
  assert.doesNotMatch((await w.row(other.jobId) as unknown as { answer: string }).answer, /Not available/)
})

test('the same call answered later counts as answered; a part that failed is counted', () => {
  const c = (name: string, status: string, hash: string) => ({ name, status, hash })
  assert.deepEqual(gapsIn(['a.x', 'b.y'], [c('a.x', 'failed', '1'), c('a.x', 'done', '1'), c('b.y', 'done', '1')]), [])
  assert.deepEqual(gapsIn(['a.x'], [c('a.x', 'done', '1'), c('a.x', 'refused', '1'), c('a.x', 'failed', '2')]), [{ read: 'a.x', how: 'some', failed: 1, of: 2 }])
  assert.deepEqual(gapsIn(['a.x'], [c('b.y', 'done', '1')]), [{ read: 'a.x', how: 'none', failed: 0, of: 0 }])
  for (const s of BUILT_IN) for (const r of Object.keys(s.reads ?? {})) assert.ok(s.uses.includes(r), `${s.id}: ${r}`)
  assert.ok(BUILT_IN.find((s) => s.id === 'k07')!.reads)
})
