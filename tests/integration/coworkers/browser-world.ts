// One coworker's job with everything real: the gate, a yes, the database, the browser program and Chromium. The pretend portal is the judge.
import assert from 'node:assert/strict'

import type { BrowserDoor } from '../../../lib/coworkers/browser-door'
import { BrowserHands } from '../../../lib/coworkers/browser-hands'
import { Recipes } from '../../../lib/coworkers/browser-recipes'
import { SiteSignIns } from '../../../lib/coworkers/browser-signins'
import { Gate, type GateAnswer } from '../../../lib/coworkers/gate'
import type { TicketSubject } from '../../../lib/coworkers/ticket'
import { personTool } from '../../../lib/coworkers/tools-person'
import type { CommandSender } from '../../../lib/coworkers/link'
import { browserTools } from '../../../lib/coworkers/tools-browser'
import { recipeTools } from '../../../lib/coworkers/tools-recipes'
import { siteTools } from '../../../lib/coworkers/tools-site'
import { ToolRegistry } from '../../../lib/coworkers/tools'
import { FORGE, type Kit } from '../../coworkers-lab/browser-kit'
import type { Portal } from '../../coworkers-lab/browser-portal'
import { keys, oddResult, setup, type Setup, type TestDb } from './harness'

const noChrome = { send: async () => { throw new Error('the person’s Chrome was used') } } as never
/** Made up here, for these tests only. */
export const SECRET = 'a-made-up-secret-for-tests-only'
export const signInsFor = (t: TestDb, secret = SECRET, now?: () => Date): SiteSignIns => new SiteSignIns({ db: t.db, secret, now })
export const closers: Array<() => Promise<unknown>> = []
export async function closeAll(): Promise<void> { for (const c of closers.splice(0)) await c().catch(() => {}) }
export const FORM = '<p>Signed in as: Asha Rao</p><form method=post action="/save?via=form"><label>Firm <input name=firm></label><label>Paper <input type=file name=p></label><button>Hand in</button></form>'
export interface Shown { sameAs?: string; newSince?: { step: string; lines: string[] }; readySteps?: Array<{ recipe: string; name: string; needs: string[] }>; steps?: { done: number; of: number }; page: string; text: string; title: string; kind: string; notes: string[]; files?: Array<{ file?: string; name: string; bytes?: number; notKept?: string }>; sent?: boolean; wrong?: string[]; last?: boolean }

/** One coworker's job. It finds its numbers in the text, as a model does. */
export async function worker(t: TestDb, kit: Kit, portal: Portal, o: { s?: Setup; over?: Partial<TicketSubject>; door?: BrowserDoor | null; lookAfterMs?: number[]; /** The person's Chrome, pretended: then the coworker has the tools for it too. */ chrome?: CommandSender } = {}) {
  const at = (path: string): string => `http://tender.localhost:${portal.port}${path}`
  const s = o.s ?? (await setup(t))
  s.clock.ms = Date.now()
  const job = await s.job({ coworkerId: 'w02', ...o.over })
  const recipes = new Recipes({ db: t.db })
  const toolsWith = (hands: BrowserHands) => [...siteTools({ hands, db: t.db, forgeHosts: [FORGE] }), ...recipeTools({ hands, db: t.db, recipes, forgeHosts: [FORGE] }), ...(o.chrome ? browserTools(o.chrome, [FORGE], t.db) : []), personTool()]
  const gateWith = (door: BrowserDoor | null): Gate => new Gate({ db: t.db, keys, oddResult, stillHere: async (_q, _o, u) => !s.world.left.has(u), lookAfterMs: o.lookAfterMs ?? [10, 10], tools: new ToolRegistry(toolsWith(new BrowserHands(door, noChrome, signInsFor(t), t.db))) })
  let gate = gateWith(o.door === undefined ? kit.door : o.door)
  // The whole browser: who was signed in or took over in one test must not colour the next.
  closers.push(() => kit.door.json(job, 'end', {}))
  let step = 0
  let now: Shown | null = null
  const texts = new Map<string, string>()
  const ask = async (action: string, args: unknown, key = `t${++step}c0`, tool = 'site'): Promise<GateAnswer> => {
    const a = await gate.request({ ticket: s.ticket(job), tool, action, args, requestKey: key })
    if (a.status === 'done' && (a.result as Shown).page) {
      const r = a.result as Shown
      // "Same as in step …": a coworker goes on with the text of that step.
      const text = r.sameAs ? texts.get(r.sameAs)! : r.text ?? now?.text
      texts.set(key, text)
      now = { ...(now ?? {}), ...r, text }
    }
    return a
  }
  const n = (name: string): number => { const m = new RegExp(`\\[(\\d+)(?: button)?\\] ${name}(?= ?(?:$|\\n|\\||\\[|\\())`).exec(now!.text); if (!m) throw new Error(`"${name}" is not on the page: ${now!.text.slice(0, 600)}`); return Number(m[1]) }
  const good = async (action: string, args: unknown, tool = 'site'): Promise<Shown> => { const a = await ask(action, args, `t${++step}c0`, tool); assert.equal(a.status, 'done', JSON.stringify(a)); return (a as { result: Shown }).result }
  return {
    s, job, ask, n, good, now: () => now!, step: () => `t${step}c0`, gate: () => gate, restart: (door: BrowserDoor | null = kit.door) => { gate = gateWith(door) },
    open: (path: string) => good('open', { address: at(path) }),
    press: (name: string) => good('press', { page: now!.page, n: n(name), name }),
    type: (values: Record<string, string>) => good('type', { page: now!.page, values }),
    send: (name: string) => ask('send', { page: now!.page, n: n(name), name }),
    yes: async (a: GateAnswer) => { assert.equal(a.status, 'waiting', JSON.stringify(a)); const id = (a as { actionId: string }).actionId; assert.equal((await s.yes(job.orgId, job.userId, [id])).ok, true); return gate.executeApproved(job.orgId, id) },
    /** The person says they did what they were asked to do. */
    help: async (): Promise<void> => { const a = await ask('help', { what: 'Please sign in' }, `t${++step}c0`, 'person'); assert.equal(a.status, 'waiting', JSON.stringify(a)); assert.equal((await s.approvals.answer(job.orgId, job.userId, (a as { actionId: string }).actionId, ['done'])).ok, true) },
    row: async (id: string) => (await t.q<{ args: { card?: { values: Record<string, string>; account: string; site: string } }; summary: string; status: string }>(`SELECT "args","summary","status" FROM "CoworkerAction" WHERE "id" = $1`, id))[0]!,
  }
}
export const whyOf = (a: GateAnswer): string => ('why' in a ? a.why : a.status)
