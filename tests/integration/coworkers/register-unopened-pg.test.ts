// A coworker with its real tools calls one of the lists' tools without opening them first: the program runs it, and the
// card for a new list of a project reaches the person.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { Gate } from '../../../lib/coworkers/gate'
import { Mates } from '../../../lib/coworkers/mates'
import { ModelDoor, type ModelReply } from '../../../lib/coworkers/model-door'
import { bell } from '../../../lib/coworkers/notify'
import { defOf, mayUse } from '../../../lib/coworkers/people'
import { Runner } from '../../../lib/coworkers/runner'
import { staffOf } from '../../../lib/coworkers/staff'
import { startJob } from '../../../lib/coworkers/start'
import { ToolRegistry } from '../../../lib/coworkers/tools'
import { personTool } from '../../../lib/coworkers/tools-person'
import { registerTools } from '../../../lib/coworkers/tools-registers'
import { Worker } from '../../../lib/coworkers/worker'
import { freshDatabase, keys, oddResult, skip, type TestDb } from './harness'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase({ withForge: true }) })
after(async () => { if (!skip) await t.close() })

test('a list tool that was never opened: the call counts, and the person sees the card', { skip }, async () => {
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','Firm A','firm-a',now())`)
  await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","updatedAt") VALUES ('asha','firm-a','Asha','asha@forge.test','x','EMPLOYEE'::"Role",now())`)
  await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ('lake','firm-a','Lake House','ACTIVE','MEDIUM','asha',now())`)
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','Qwen','q','http://x',true,60000,4000,0,0,'{tools}',true)`)
  const told: string[] = []
  const faults: string[] = []
  const registry = new ToolRegistry([...registerTools({ db: t.db, office: null as never }), personTool()])
  const door = new ModelDoor({ db: t.db, keys, call: async (_m, ask): Promise<ModelReply> => {
    const base = { tokensIn: 1, tokensOut: 1 }
    if (!/You make documents/.test(ask.messages[0]!.text)) return { ...base, text: '', toolCalls: [], finish: 'stop' }
    told.push(ask.messages.at(-1)!.text)
    if (ask.messages.some((m) => m.role === 'assistant')) return { ...base, text: 'The list is there.', toolCalls: [], finish: 'stop' }
    const args = { name: 'Drawings of the lake', columns: [{ name: 'Drawing', kind: 'text', key: true }, { name: 'Fee', kind: 'money', key: false }], for: 'project', project: 'lake' }
    return { ...base, text: '', finish: 'tool-calls', toolCalls: [{ id: 'c0', name: 'registers__share', args: JSON.stringify(args) }] }
  } })
  const gate = new Gate({ oddResult, db: t.db, tools: registry, keys, mayUse, stillHere: staffOf(['firm-a']) })
  const runner = new Runner({ db: t.db, gate, door, keys, notify: bell, coworker: async (orgId, id, userId, jobId) => { const c = await new Mates({ db: t.db }).inJob({ orgId, userId }, id, jobId); return c && defOf(c, registry) }, onError: (_id, e) => faults.push(String(e)) })
  const worker = new Worker({ db: t.db, gate, door, runner, onError: (_part, e) => faults.push(String(e)) })
  const made = await t.db.tx((q) => startJob(q, { orgId: 'firm-a', userId: 'asha' }, { goal: 'Begin a list of drawings for Lake House', coworkerId: 'w05' }, new Date()))
  assert.ok(made.ok)
  for (let i = 0; i < 6; i++) await worker.tick()
  const rows = await t.q<{ tool: string; status: string; reason: string | null }>(`SELECT "tool","action","status","reason" FROM "CoworkerAction"`)
  const refused = await t.q(`SELECT "tool","action","why","message" FROM "CoworkerRefused"`)
  assert.deepEqual(rows.map((r) => [r.tool, r.status]), [['registers', 'waiting']], JSON.stringify({ rows, refused, told: told.slice(1), faults }))
})
