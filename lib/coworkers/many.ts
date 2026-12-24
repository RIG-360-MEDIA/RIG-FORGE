/**
 * One reading step for many things, asked for in one call: "the GST number from each of these 40 sheets". Without it a
 * small model does a few, forgets the rest and says "all done". The engine unfolds the call: each item is its own request
 * at the gate, with its own step id, so limits, labels, the record and a restart work as for any other step. What did not
 * work stands at the end by name, so it cannot be overlooked.
 */
import { asData, isRecord, partEnd, readable } from './words'

export const MANY_TOOL = 'many__read'
export const MOST_ITEMS = 50
/** With fewer things in reach there is nothing to do in bulk, and one tool less to choose from. */
export const MANY_FROM = 6
/** Step ids have room for this many calls in one turn. */
export const MOST_CALLS = 100
const LEAST_SHOWN = 160

export const MANY = {
  name: MANY_TOOL,
  description: `Does one reading step for many things at once, up to ${MOST_ITEMS}: for example the same question to 40 files. Name a tool of yours that only reads. Everything that did not work is listed at the end.`,
  parameters: {
    type: 'object', additionalProperties: false, required: ['tool', 'each'],
    properties: {
      tool: { type: 'string', maxLength: 100, description: 'Such as files__read' },
      same: { type: 'object', description: 'Details that are the same for every call, such as the question' },
      keep: { type: 'array', maxItems: 12, items: { type: 'string' }, description: 'Names of the fields you need from every result, so more of them fit. Leave it out for all' },
      each: { type: 'array', minItems: 1, maxItems: MOST_ITEMS, items: { type: 'object' }, description: 'The details that differ, one object per thing' },
    },
  },
}

export interface ManyAsk { tool: string; each: Array<Record<string, unknown>>; same: Record<string, unknown>; keep: string[] }

/** Reads the call, or says in plain words what is wrong with it. */
export function readManyAsk(args: unknown): ManyAsk | { wrong: string } {
  if (!isRecord(args) || typeof args.tool !== 'string' || !Array.isArray(args.each)) return { wrong: 'It needs `tool`, the name of a tool that only reads, and `each`, a list with the details for every thing.' }
  if (args.same !== undefined && !isRecord(args.same)) return { wrong: '`same` must be one object with the details that are the same for all.' }
  if (args.each.length === 0) return { wrong: '`each` is empty. Give the details for every thing, one object each.' }
  if (args.each.length > MOST_ITEMS) return { wrong: `That is ${args.each.length} things. At most ${MOST_ITEMS} at once: do the first ${MOST_ITEMS} now and the others after that.` }
  if (!args.each.every(isRecord)) return { wrong: 'Every entry of `each` must be an object with the details for one thing.' }
  return { tool: args.tool, each: args.each as ManyAsk['each'], same: (args.same as Record<string, unknown> | undefined) ?? {}, keep: Array.isArray(args.keep) ? args.keep.filter((k): k is string => typeof k === 'string') : [] }
}

/** Only the named fields, wherever they stand. When none of them is there it stays whole: a wrong name must not look like an empty answer. */
export function onlyFields(v: unknown, keep: readonly string[]): unknown {
  if (keep.length === 0) return v
  const want = new Set(keep.map((k) => k.toLowerCase()))
  const pick = (x: unknown): unknown => {
    if (Array.isArray(x)) { const out = x.map(pick).filter((y) => y !== undefined); return out.length > 0 ? out : undefined }
    if (!isRecord(x)) return undefined
    const out = Object.entries(x).flatMap(([k, y]) => { const z = want.has(k.toLowerCase()) ? y : pick(y); return z === undefined ? [] : [[k, z] as const] })
    return out.length > 0 ? Object.fromEntries(out) : undefined
  }
  return pick(v) ?? v
}

export interface ManyGot { id: string; about: string; result: unknown | null; fault: string | null }

/** How much of each result is shown, so that all of them together stay inside the room for one turn. */
export const shareOf = (room: number, items: number, most: number): number => Math.max(LEAST_SHOWN, Math.min(most, Math.floor(room / items)))

export function manyResult(got: readonly ManyGot[], share: number, canRead: boolean): string {
  const good = got.filter((g) => g.fault === null)
  const bad = got.filter((g) => g.fault !== null)
  let cut = false
  const parts = good.map((g) => {
    const raw = readable(g.result).trim()
    const to = partEnd(raw, 0, share)
    cut ||= to < raw.length
    return `[${g.id}] ${g.about}\n${raw.slice(0, to)}${to < raw.length ? ` … (${raw.length - to} more characters)` : ''}`
  })
  return [
    bad.length === 0 ? `Done for all ${got.length}.` : `Done for ${good.length} of ${got.length}. ${bad.length} did not work: they are listed at the end.`,
    ...(good.length > 0 ? [asData(parts.join('\n\n'), { shown: Number.MAX_SAFE_INTEGER })] : []),
    ...(cut && canRead ? ['Read one whole with results__read and the step in brackets.'] : []),
    ...(bad.length > 0 ? [`Did not work:\n${asData(bad.map((g) => `[${g.id}] ${g.about}: ${g.fault}`).join('\n'), { shown: Number.MAX_SAFE_INTEGER })}\nTry these once more in another way, or name them in your answer as not read.`] : []),
  ].join('\n')
}
