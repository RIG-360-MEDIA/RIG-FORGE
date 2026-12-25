// The real runner, engine, gate and model door around the real web tools and a small website. Only the model is a script.
import assert from 'node:assert/strict'

import { Desk } from '../../../lib/coworkers/desk'
import { Gate, rememberKnown } from '../../../lib/coworkers/gate'
import { KeptPages } from '../../../lib/coworkers/kept'
import { ModelDoor, type ModelAsk, type ModelReply } from '../../../lib/coworkers/model-door'
import { defFor, mayAsk, mayUse, nameOf } from '../../../lib/coworkers/people'
import type { AskReader } from '../../../lib/coworkers/reader'
import { Runner } from '../../../lib/coworkers/runner'
import { teamTool } from '../../../lib/coworkers/team'
import { issueTicket } from '../../../lib/coworkers/ticket'
import { ToolRegistry, type ToolDef } from '../../../lib/coworkers/tools'
import { mathTools } from '../../../lib/coworkers/tools-math'
import { webTools, type Found } from '../../../lib/coworkers/tools-web'
import { keys, oddResult, type TestDb } from './harness'
import type { Site } from './site'

export const reply = (text: string, calls: ReadonlyArray<readonly [string, unknown]> = []): ModelReply => ({ text, finish: calls.length > 0 ? 'tool-calls' : 'stop', tokensIn: 1, tokensOut: 1, toolCalls: calls.map(([name, args], i) => ({ id: `c${i}`, name, args: JSON.stringify(args) })) })
export type Who = { orgId: string; userId: string }

export interface CrewOptions {
  t: TestDb
  site: Site
  now: () => number
  /** What the model says. `system` tells who is asked: a coworker, or the reader without tools. */
  say: (ask: ModelAsk) => ModelReply | Promise<ModelReply>
  found?: (words: string) => Found[]
  more?: (ask: AskReader) => ToolDef[]
  /** The one look at finished work, as in the real program. */
  review?: boolean
  findMs?: number
  copiesUrl?: string
  toolTimeoutMs?: number
  notify?: ConstructorParameters<typeof Runner>[0]['notify']
}

export function crew(o: CrewOptions) {
  const { t, now } = o
  const kept = new KeptPages({ db: t.db, now })
  const ask: AskReader = (ctx, key, question) => door.ask(issueTicket({ orgId: ctx.orgId, userId: ctx.userId, projectId: ctx.projectId, coworkerId: ctx.coworkerId, jobId: ctx.jobId }, 'model-door', keys, now()), key, question, undefined, ctx.signal)
  const registry = new ToolRegistry([
    ...webTools({ search: async (words) => o.found?.(words) ?? [], fetcher: o.site.fetcher, forgeHosts: ['forge.example'], kept, ask, db: t.db, findMs: o.findMs, copiesUrl: o.copiesUrl }),
    ...mathTools(), teamTool(t.db, mayAsk, now, nameOf), ...(o.more?.(ask) ?? []),
  ])
  const gate = new Gate({ oddResult, db: t.db, tools: registry, keys, now, mayUse, stillHere: async () => true, toolTimeoutMs: o.toolTimeoutMs })
  const door = new ModelDoor({ db: t.db, keys, now, call: async (_m, a) => o.say(a as ModelAsk) })
  const runner = new Runner({ db: t.db, gate, door, keys, now, review: o.review, notify: o.notify, coworker: async (_o, id) => defFor(id, registry) })
  const desk = new Desk({ db: t.db, now })
  let n = 0
  const start = async (who: Who, goal: string, coworkerId = 'w03'): Promise<string> => {
    const r = await desk.start(who, { goal, coworkerId, modelId: 'qwen' })
    assert.ok(r.ok, JSON.stringify(r))
    return r.id
  }
  return {
    kept, registry, gate, door, runner, desk, start,
    drain: async () => { for (let i = 0; i < 60 && (await runner.runOne()); i++); },
    /** One action through the gate, as this coworker. */
    act: async (who: Who, jobId: string, what: string, args: unknown, coworkerId = 'w03', requestKey = `k${n++}`) => {
      // As if the person had typed the address: a strange one asks for a yes once outside text was read.
      const { strange, ...given } = args as { address?: string; page?: string; strange?: boolean }
      if (!strange) await t.db.tx((q) => rememberKnown(q, who.orgId, jobId, [given.address, given.page].filter((a) => a !== undefined)))
      await t.q(`UPDATE "CoworkerJob" SET "status" = 'working' WHERE "id" = $1 AND "status" = 'queued'`, jobId)
      const [tool, action] = what.split('.') as [string, string]
      return gate.request({ ticket: issueTicket({ ...who, projectId: null, coworkerId, jobId }, 'gate', keys, now()), requestKey, tool, action, args: given })
    },
  }
}
export async function addModel(t: TestDb): Promise<void> {
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','q','q','http://x',true,1000000,4000,0,0,'{tools}',true)`)
}
