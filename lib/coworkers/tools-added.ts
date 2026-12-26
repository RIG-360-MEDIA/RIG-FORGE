/** The one door to all added tools (T35). Coworkers search for what they need, so 200 added tools cost no more room than one. */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { callPlugin, type Offered, type PluginFetcher } from './plugin-client'
import type { Given } from './mcp'
import { argsOf, changedActions, type Plugin, type PluginAction, type Plugins } from './plugins'
import { all, ANY, list, T } from './gives'
import type { WithKey } from './sign-in-run'
import { proofOf } from './proof-of'
import { closedFor } from './rights'
import { openedFor } from './to-open'
import type { Shelf } from './tool-shelf'
import { defineAction, NotDoneError, ToolSaid, type ActionDef, type Risk, type ToolContext, type ToolDef } from './tools'
import { saysItChanges } from './writes'

const VERB: Record<'R' | 'C' | 'S' | 'X', string> = { R: 'read', C: 'change', S: 'send', X: 'remove' }
const verbOf = (r: Risk): string => VERB[r === 'D' ? 'C' : r]
const words = z.string().max(300).describe('What you need to do')
const args = z.strictObject({ tool: z.strictObject({ id: z.string().max(60), name: z.string().max(60) }), action: z.string().max(80), details: z.record(z.string().max(100), z.unknown()).describe('What the action asks for, as shown by find'), answers: z.record(z.string().max(100), z.record(z.string().max(100), z.unknown())).optional().describe('Only when the tool stopped to ask something: the answers, under the name it gave each question') })
type Use = z.infer<typeof args>

const leaves = (v: unknown): string[] => (typeof v === 'string' ? [v] : typeof v === 'number' ? [String(v)] : v !== null && typeof v === 'object' ? Object.values(v).flatMap(leaves) : [])

const askedShape = z.object({ asks: z.record(z.string(), z.object({ message: z.string(), schema: z.record(z.string(), z.unknown()), url: z.string().optional() })), state: z.string().nullable() })
/** The answers must fit the forms the server sent, and nothing else may go along. `opened`: what the person themselves said to an address. */
function answersFor(kept: unknown, answers: Record<string, Record<string, unknown>>, opened: ReadonlyMap<string, 'opened' | 'no'>): Given {
  const asked = askedShape.safeParse(kept)
  if (!asked.success) throw new NotDoneError('nothing-asked')
  for (const [k, v] of Object.entries(answers)) {
    const form = asked.data.asks[k]
    if (!form) throw new NotDoneError(`wrong answers: it did not ask "${k.slice(0, 60)}"`)
    if (form.url) continue
    const checked = (argsOf(form.schema) ?? z.never()).safeParse(v)
    const extra = Object.keys(v).find((x) => !(x in ((form.schema.properties ?? {}) as object)))
    if (!checked.success || extra) throw new NotDoneError(`wrong answers for ${k.slice(0, 60)}: ${extra ? `${extra.slice(0, 60)} was not asked` : checked.error!.issues.slice(0, 3).map((i) => `${i.path.join('.') || 'all'}: ${i.message}`).join('; ')}`.slice(0, 300))
  }
  // Whether an address was opened is the person's to say, never the coworker's.
  const places = Object.entries(asked.data.asks).filter(([, x]) => x.url).map(([k]) => k)
  if (places.some((k) => !opened.has(k))) throw new ToolSaid('no', 'The person has not said yet that they opened the address. Forge shows it to them. Ask them first, then call the same again.')
  const forms = Object.entries(answers).filter(([k]) => !places.includes(k))
  return { asked: asked.data, answers: Object.fromEntries([...forms, ...places.filter((k) => opened.get(k) === 'opened').map((k): [string, Record<string, unknown>] => [k, {}])]) }
}

/** A good answer is written down, and so is a refused key: the admin who can repair it is not the person who meets it. */
async function telling<R>(plugins: Plugins, p: Plugin, call: () => Promise<R>): Promise<R> {
  let r: R
  try {
    r = await call()
  } catch (e) {
    if (e instanceof NotDoneError && KEY_FAULTS.includes(e.message)) await plugins.went(p, e.message)
    throw e
  }
  // The call was made: a fault while writing this down must not turn a sent thing into "failed".
  await plugins.went(p, null).catch(() => undefined)
  return r
}
const KEY_FAULTS: readonly string[] = ['key-refused', 'key-cannot-be-opened', 'account-needs-connecting-again']

export function addedTools(o: { db: CoworkerDb; plugins: Plugins; fetcher: PluginFetcher; withKey?: WithKey }): ToolDef[] {
  const withKey: WithKey = o.withKey ?? ((p, call) => call(p))
  /** Without the ones an admin closed for this person. */
  const usable = async (c: ToolContext): Promise<Plugin[]> => {
    const closed = await o.db.tx((q) => closedFor(q, c))
    return (await o.plugins.usable(c.orgId)).filter((p) => p.kind !== 'social' && !closed.includes(`added:${p.id}`))
      // Accepted before this was refused: such a tool asks first from now on.
      .map((p) => ({ ...p, actions: p.actions.map((a) => (a.risk === 'R' && saysItChanges(a) ? { ...a, risk: 'S' as const } : a)) }))
  }
  const pick = async (a: Use, c: ToolContext, risk: 'R' | 'C' | 'S' | 'X'): Promise<{ p: Plugin; action: PluginAction }> => {
    const p = (await usable(c)).find((x) => x.id === a.tool.id)
    if (!p) throw new NotDoneError('no-such-tool')
    if (p.name !== a.tool.name) throw new NotDoneError('name-does-not-match')
    const action = p.actions.find((x) => x.name === a.action && x.on)
    if (!action) throw new NotDoneError('no-such-action')
    if (verbOf(action.risk) !== VERB[risk]) throw new NotDoneError(`use: added.${verbOf(action.risk)}`)
    return { p, action }
  }
  const use = (risk: 'R' | 'C' | 'S' | 'X', describe: string): ActionDef<never> => defineAction<Use>({
    risk, describe, args, returns: all({ answer: T }), summary: (a) => `${a.tool.name}: ${a.action}`,
    outsideFirm: () => true, outgoing: (a) => leaves([a.details, a.answers ?? {}]).map((value) => ({ kind: 'message', value })),
    ...(risk === 'R' ? {} : { cannotCheck: 'An added tool has no common way to ask what became of a request.' }),
    recheck: async (a, c) => pick(a, c, risk).then(() => 'same' as const, () => 'changed' as const),
    run: async (a, c) => {
      const { p, action } = await pick(a, c, risk)
      const checked = argsOf(action.schema)!.safeParse(a.details)
      if (!checked.success) throw new NotDoneError(`wrong details: ${checked.error.issues.slice(0, 3).map((i) => `${i.path.join('.') || 'all'}: ${i.message}`).join('; ')}`.slice(0, 300))
      const before = a.answers ? await o.plugins.askedBefore(c.orgId, c.jobId, { tool: a.tool, action: a.action, details: a.details }) : null
      const given = a.answers ? answersFor(before?.keep, a.answers, before ? await openedFor(o.db, c, before.id) : new Map()) : undefined
      const text = await withKey(p, (now) => telling(o.plugins, now, () => callPlugin(now, action, a.details, {
        given, fetcher: o.fetcher, signal: c.signal, idempotencyKey: c.idempotencyKey,
        check: async (now) => {
          const changed = changedActions(p.actions, now.actions)
          if (changed.length === 0) return
          await o.plugins.looked(p, now.actions, `changed: ${changed.join(', ')}`.slice(0, 300), 'changed', now.notes)
          throw new NotDoneError('tool-changed')
        },
      })))
      return { result: { answer: text }, label: 'private', outsideText: true, ...(risk === 'R' ? {} : { proof: proofOf(p.name, text) }) }
    },
  })
  return [{
    id: 'added', name: 'Added tools', about: 'tools the company connected itself',
    actions: {
      find: defineAction({
        returns: all({ tools: list({ tool: all({ id: T, name: T }), action: T, does: T, use: T, details: ANY }), note: T.optional() }),
        risk: 'R', describe: 'Look for a tool your company added, when none of your own tools fits.', args: z.strictObject({ words }), summary: () => 'Look for an added tool',
        run: async (a, c) => {
          const want = [...new Set(a.words.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length > 2))]
          const all = (await usable(c)).flatMap((p) => p.actions.filter((x) => x.on).map((x) => ({ p, x, text: `${p.name} ${x.name.replace(/[_./-]/g, ' ')} ${x.describe}`.toLowerCase() })))
          // A word that few tools have says more than one they all have.
          const weight = new Map(want.map((w) => [w, Math.log(1 + all.length / (1 + all.filter((t) => t.text.includes(w)).length))]))
          const best = all.map((t) => ({ ...t, n: want.reduce((n, w) => n + (t.text.includes(w) ? weight.get(w)! : 0), 0) })).filter((t) => want.length === 0 || t.n > 0).sort((m, n) => n.n - m.n).slice(0, 8)
          const gone = (await takenAway(o.db, c, await usable(c))).filter((g) => g.here || best.length === 0 || want.some((w) => g.name.toLowerCase().includes(w)))
          return { result: { ...(gone.length > 0 ? { note: `${goneWords(gone)} It can no longer be used: an admin took it away, switched it off or closed it. Do not look for it in other places and do not ask a coworker to. Finish with what you have, and say what you could not do without it and how old its last answer is. That is a whole answer: finish the job as done, not as stuck.` } : {}), tools: best.map(({ p, x }) => ({ tool: { id: p.id, name: p.name }, action: x.name, does: x.describe, use: `added.${verbOf(x.risk)}`, details: x.schema, ...(x.gives ? { gives: x.gives } : {}) })) }, label: 'work', outsideText: false }
        },
      }),
      read: use('R', 'Get something with an added tool. Find it first.'),
      change: use('C', 'Change something with an added tool. Find it first.'),
      send: use('S', 'Send or publish something with an added tool. Find it first.'),
      remove: use('X', 'Delete something with an added tool. Find it first.'),
    },
  }]
}

interface Gone { name: string; /** Used in this very job. */ here: boolean }
const goneWords = (gone: readonly Gone[]): string => {
  const names = (g: readonly Gone[]): string => g.map((x) => `"${x.name}"`).join(' and ')
  const [here, before] = [gone.filter((g) => g.here), gone.filter((g) => !g.here)]
  return [...(here.length > 0 ? [`This job used ${names(here)} before.`] : []), ...(before.length > 0 ? [`${names(before)} was used in an earlier job.`] : [])].join(' ')
}
const GONE_DAYS = 90
/**
 * Added tools this person's jobs got an answer from, and that are not there any more. Only their own: what else is closed is
 * nobody's business here. Asked again in a new job, a coworker that hears nothing looks everywhere for it.
 */
async function takenAway(db: CoworkerDb, c: ToolContext, now: readonly Plugin[]): Promise<Gone[]> {
  const used = await db.tx((q) => q<{ id: string; name: string; here: boolean }>(
    `SELECT a."args"->'tool'->>'id' AS id, a."args"->'tool'->>'name' AS name, bool_or(a."jobId" = $2) AS here FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId"
     WHERE a."organizationId" = $1 AND a."tool" = 'added' AND a."action" <> 'find' AND a."status" = 'done'
       AND (a."jobId" = $2 OR (j."userId" = $3 AND ($4::text IS NULL OR j."projectId" = $4) AND a."createdAt" > (SELECT x."createdAt" FROM "CoworkerJob" x WHERE x."organizationId" = $1 AND x."id" = $2) - make_interval(days => $5::int)))
     GROUP BY 1, 2 ORDER BY 2`, c.orgId, c.jobId, c.userId, c.projectId, GONE_DAYS))
  const names = new Map<string, boolean>()
  for (const u of used) if (u.id && u.name && !now.some((p) => p.id === u.id || p.name === u.name)) names.set(u.name, (names.get(u.name) ?? false) || u.here)
  return [...names].map(([name, here]) => ({ name, here }))
}

/** So many are named; the rest is only counted. */
const NAMED = 10
/** The connected tools this person may use, by the names an admin gave them. Never their own descriptions: those come from outside. */
export async function addedNames(db: CoworkerDb, plugins: Plugins, who: { orgId: string; userId: string }): Promise<string[]> {
  const closed = await db.tx((q) => closedFor(q, who))
  return (await plugins.usable(who.orgId)).filter((p) => p.kind !== 'social' && !closed.includes(`added:${p.id}`) && p.actions.some((a) => a.on)).map((p) => p.name)
}
/** Asked for "the tool Stock list", a coworker that sees only "tools the company connected" looks everywhere else first. */
export function withAdded<D extends { shelf?: Shelf; tools: ReadonlyArray<{ gateName: string }> }>(def: D, names: readonly string[]): D {
  const about = def.shelf?.about.added
  if (!about || names.length === 0 || !def.tools.some((t) => t.gateName.startsWith('added.'))) return def
  const line = `${about.about}: ${names.slice(0, NAMED).map((n) => `"${n}"`).join(', ')}${names.length > NAMED ? ` and ${names.length - NAMED} more` : ''}`
  return { ...def, shelf: { ...def.shelf!, about: { ...def.shelf!.about, added: { ...about, about: line } } } }
}

/** Looks at newly added tool servers, so the admin can read what they offer. True when there was one. */
export async function lookAtNew(plugins: Plugins, describe: (p: Plugin) => Promise<Offered>): Promise<boolean> {
  const all = await plugins.waiting()
  for (const p of all) {
    try {
      const { actions: found, notes } = await describe(p)
      await plugins.looked(p, found.length > 0 ? found : null, found.length > 0 ? null : 'nothing-to-use', 'review', notes)
    } catch (e) {
      // Turned away without a key: it may want somebody to sign in.
      const why = e instanceof NotDoneError ? e.message.slice(0, 100) : 'tool-not-answering'
      await plugins.looked(p, null, why === 'key-refused' && p.secret === null ? 'sign-in-needed' : why, 'review')
    }
  }
  return all.length > 0
}
