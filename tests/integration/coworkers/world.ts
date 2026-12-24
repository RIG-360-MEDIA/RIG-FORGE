// One job world for the engine tests: the real runner, engine, gate and model door on a real Postgres, with a scripted model.
import assert from 'node:assert/strict'
import { z } from 'zod'

import { Gate } from '../../../lib/coworkers/gate'
import { ModelDoor, type ModelAsk, type ModelCaller, type ModelReply } from '../../../lib/coworkers/model-door'
import { ModelSizes } from '../../../lib/coworkers/model-size'
import { Runner, type CoworkerDef } from '../../../lib/coworkers/runner'
import { PLANTED_RULES } from '../../../lib/coworkers/planted-check'
import { LOOK_RULES } from '../../../lib/coworkers/second-look'
import { teamTool } from '../../../lib/coworkers/team'
import { issueTicket, type TicketClaims, type TicketSubject } from '../../../lib/coworkers/ticket'
import { defineAction, ToolRegistry, toolsForModel, type ToolDef } from '../../../lib/coworkers/tools'
import { oddResult, fakeTools, keys, setup, type TestDb } from './harness'

/** `goal` is the first part of `brief`: what was asked, without what Forge adds. */
export interface Heard { goal: string; brief: string; coworker: string; turn: number; last: string; all: string; /** What is repeated after a result: the request, the limits, the plan. */ note: string; tools?: string[]; /** Its standing instructions. */ rules?: string }
const isNote = (t: string): boolean => t.startsWith('Keep in mind.') && !t.includes('Your plan now')
export const FROM_LEAD_TASK = 'This task comes from the coworker who leads this job, not from the person.\n\n'
type Calls = Array<[string, unknown]>
/** Words, calls, or both in one message. */
export type Say = string | Calls | { text: string; calls: Calls }
export type Script = (h: Heard) => Say | Promise<Say>

const TOOLS = ['web.open', 'web.search', 'mail.read', 'mail.send', 'files.move', 'files.list', 'files.scan', 'team.ask', 'team.again', 'team.tell', 'team.question', 'team.stop', 'odd.order', 'odd.look']

export interface WorldOptions {
  /** When the gate looks again after a lost answer. The first wait is real time. */
  lookAfterMs?: readonly number[]
  leaseMs?: number; perUser?: number; mayUse?: (c: string, t: string) => boolean
  /** More tools than the usual ones. */
  more?: (now: () => number) => ToolDef[]
  /** Pretend tools that are left out, because `more` brings the real one of that name. */
  without?: readonly string[]
  /** Instead of the script: what the model service itself does. */
  service?: (n: number, signal: AbortSignal) => Promise<void>
  contextTokens?: number; watchMs?: number
  /** The firm's reader is at work: a job waits for it when something must be right. */
  checks?: boolean
  /** Which model was asked what, also with a picture. */
  saw?: (model: string, ask: ModelAsk) => void
  /** What the bell of the person rings for. */
  notify?: (what: string) => void
  /** The separate look before a card is made: only a warning, or it also sends the action back. The script hears it as coworker `look`. */
  secondLook?: 'warn' | 'strict'
  /** Lines that may speak to an AI program are shown to the model. The script hears that as coworker `lines`. */
  readsLines?: boolean
  /** What the model's machine says it reads at once. */
  reads?: () => number | null
  /** Shows only these at the start; the rest is opened. The script gets what it sees as `tools`. */
  first?: readonly string[]
  hasMore?: (to: string, from: string) => boolean
  /** Where the coworker's text comes from, when it can change between two runs. */
  textOf?: (id: string, who: { orgId: string; userId: string }, jobId: string) => Promise<string>
  /** Instead of the script: a real client, with a pretend service behind it. */
  call?: ModelCaller
  /** Changes the words of a tool, as an update of Forge would. */
  words?: () => string
  /** Takes a tool away from everyone, as an admin or an update would. */
  has?: (gateName: string) => boolean
}

export async function makeWorld(t: TestDb, script: Script, o: WorldOptions = {}) {
  await t.q(`DELETE FROM "CoworkerJob" WHERE "parentJobId" IS NOT NULL`)
  await t.q(`DELETE FROM "CoworkerJob"`)
  const s = await setup(t)
  const now = () => s.clock.ms
  let calls = 0
  const heard: Heard[] = []
  let n = 0
  const say = async (h: Heard): Promise<ModelReply> => {
    const said = await script(h)
    const [out, beside] = typeof said === 'object' && !Array.isArray(said) ? [said.calls, said.text] : [said, '']
    const base = { tokensIn: 1, tokensOut: 1 }
    if (typeof out === 'string') return { ...base, text: out, toolCalls: [], finish: 'stop' }
    return { ...base, text: beside, finish: 'tool-calls', toolCalls: out.map(([name, a]) => [name, name === 'team.ask' && typeof a === 'object' && a !== null && !('why' in a) ? { why: 'much-reading', ...a } : a] as const).map(([name, args]) => ({ id: `x${n++}`, name: name.replace('.', '__'), args: typeof args === 'string' ? args : JSON.stringify(args) })) }
  }
  let looks = 0
  const odd = { id: 'odd', name: 'Odd', actions: { order: defineAction({ risk: 'R', args: z.object({}).strict(), summary: () => 'odd', run: async () => ({ result: { zebra: 1, a: { y: 1, bb: 2, c: [{ q: 1, b: 2 }] } }, label: 'public', outsideText: false }) }),
    look: defineAction({ risk: 'R', args: z.object({}).strict(), summary: () => 'look', run: async () => ({ result: { files: looks++ }, label: 'public', outsideText: false }) }) } }
  const more = o.more?.(now) ?? []
  const registry = new ToolRegistry([...fakeTools(s.world).filter((x) => !o.without?.includes(x.id)), odd, teamTool(t.db, (_f, to) => to !== 'forbidden', now, undefined, o.hasMore), ...more])
  const drifted: string[] = []
  /** What went wrong inside a run. The job is tried again, so without this a fault only shows as a job that never ends. */
  const faults: string[] = []
  const secondLook = o.secondLook && { strict: o.secondLook === 'strict', ask: (who: TicketClaims, key: string, ask: ModelAsk, signal?: AbortSignal) => door.ask(issueTicket(who, 'model-door', keys, now()), key, ask, 'coworker', signal) }
  const readsLines = o.readsLines ? (who: TicketSubject, key: string, ask: ModelAsk, signal?: AbortSignal) => door.ask(issueTicket(who, 'model-door', keys, now()), key, ask, 'coworker', signal) : undefined
  const gate: Gate = new Gate({ secondLook, readsLines, oddResult, db: t.db, tools: registry, keys, now, lookAfterMs: o.lookAfterMs, mayUse: o.mayUse, stillHere: async (_q, _o, u) => !s.world.left.has(u) })
  const door = new ModelDoor({
    ...(o.reads ? { sizes: new ModelSizes({ now, read: async () => o.reads!() }) } : {}),
    db: t.db, keys, now, onDrift: (_job, key) => { drifted.push(key) },
    call: o.call ?? (async (m, ask, signal) => {
      calls += 1
      o.saw?.(m.id, ask)
      await o.service?.(calls, signal)
      const texts = ask.messages.map((m) => m.text)
      const h: Heard = { coworker: /I am (\S+)/.exec(texts[0]!)?.[1] ?? (texts[0] === LOOK_RULES ? 'look' : texts[0] === PLANTED_RULES ? 'lines' : 'aside'), goal: texts[1]!.replace(FROM_LEAD_TASK, '').split('\n\n')[0]!, brief: texts[1]!, note: texts.filter(isNote).at(-1) ?? '', turn: ask.messages.filter((m) => m.role === 'assistant').length + 1, last: texts.filter((x) => !isNote(x)).at(-1)!, all: texts.slice(2).join('\n') }
      h.tools = (ask.tools ?? []).map((x) => x.name)
      h.rules = texts[0]
      heard.push(h)
      return say(h)
    }),
  })
  await t.q(`DELETE FROM "CoworkerModel" WHERE "id" = 'qwen'`)
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled")
             VALUES ('*','qwen','q','q','http://x',true,$1::int,4000,0,0,'{tools}',true)`, o.contextTokens ?? 1_000_000)
  const extra = more.flatMap((d) => Object.keys(d.actions).map((a) => `${d.id}.${a}`))
  const real = toolsForModel(registry, [...TOOLS.filter((x) => !o.without?.includes(x.split('.')[0]!)), ...extra])
  const coworker = async (orgId: string, id: string, userId: string, jobId: string): Promise<CoworkerDef | null> => (id === 'ghost' ? null : { id, instructions: `I am ${id}${o.words?.() ?? ''}${o.textOf ? ` ${await o.textOf(id, { orgId, userId }, jobId)}` : ''}`, tools: real.filter((x) => o.has?.(x.gateName) ?? true), ...(o.first ? { shelf: { first: o.first, about: {} } } : {}) })
  const runner = (name = 'r1', g = gate) => new Runner({ db: t.db, gate: g, door, keys, coworker, now, leaseMs: o.leaseMs ?? 60_000, watchMs: o.watchMs ?? 50, perUser: o.perUser, checks: o.checks, name, onError: (_job, e) => { faults.push(String((e as Error)?.stack ?? e)) }, notify: async (_q, j, what) => { o.notify?.(`${j.id} ${what}`) } })
  const main = runner()
  const job = async (goal = 'do it', over: Parameters<typeof s.job>[0] = {}) => {
    const j = await s.job({ status: 'queued', ...over })
    await t.q(`UPDATE "CoworkerJob" SET "goal" = $2, "modelId" = 'qwen' WHERE "id" = $1`, j.jobId, goal)
    s.clock.ms += 1
    return j
  }
  const row = async (id: string) => (await t.q<{ status: string; statusReason: string | null; answer: string | null; runs: number; label: number; sawOutsideText: boolean; steps: number }>(`SELECT * FROM "CoworkerJob" WHERE "id" = $1`, id))[0]!
  const drain = async (r = main) => { for (let i = 0; i < 100 && (await r.runOne()); i++) s.clock.ms += 1 }
  const waiting = () => t.q<{ id: string; jobId: string; organizationId: string }>(`SELECT * FROM "CoworkerAction" WHERE "status" = 'waiting' AND "jobId" IN (SELECT "id" FROM "CoworkerJob")`)
  const sayYes = async () => {
    for (const a of await waiting()) {
      assert.equal((await s.yes(a.organizationId, 'asha', [a.id])).ok, true)
      await gate.executeApproved(a.organizationId, a.id)
      await main.wakeAfterAnswer(a.organizationId, a.id)
    }
  }
  return { t, s, main, drifted, faults, approvals: s.approvals, runner, gate, door, registry, job, row, drain, heard, waiting, sayYes, calls: () => calls }
}
