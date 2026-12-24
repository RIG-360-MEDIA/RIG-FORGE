/**
 * The steps of a ready recipe, written down by the program from what a job really did, not by the model. What was typed
 * is never part of it: each field becomes something to give when the recipe is used.
 */
import { z } from 'zod'

const name = z.string().min(1).max(250)
/** The kind of page the step was done on. */
const at = z.string().max(400)
export const recipeStep = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('open'), address: z.string().max(2000) }),
  z.strictObject({ do: z.literal('press'), name, at }),
  z.strictObject({ do: z.literal('next'), at }),
  z.strictObject({ do: z.literal('type'), fields: z.array(name).min(1).max(100), at }),
  z.strictObject({ do: z.literal('search'), fields: z.array(name).min(1).max(20), name, at }),
])
export type RecipeStep = z.infer<typeof recipeStep>
/** One finished step of the job, as it is stored. */
export interface DoneStep { action: string; args: Record<string, unknown>; result: Record<string, unknown> }

const MOST_STEPS = 20
export const NOTHING_CHANGED = 'Nothing on the page changed.'
export const STOPPED = 'Stopped: '

/** The site, the first part of the way, and how long the way is. Numbers may differ. */
export function placeOf(address: string): string {
  const u = new URL(address)
  const [first = '', ...rest] = u.pathname.split('/').filter(Boolean)
  return `${u.host}/${first.replace(/\d+/g, '#')}${'/…'.repeat(rest.length)}`
}
export const siteOf = (address: unknown): string => (typeof address === 'string' && URL.canParse(address) ? new URL(address).host : '')
const text = (v: unknown): string => (typeof v === 'string' ? v : '')
const fieldsOf = (args: Record<string, unknown>): string[] => Object.keys((args.values ?? {}) as object)

/** Puts the given words in the places of a name such as "{{Tender}}". */
export const put = (words: string, values: Readonly<Record<string, string>>): string => words.replace(/\{\{([^{}]{1,120})\}\}/g, (all, k: string) => (Object.hasOwn(values, k) ? values[k]! : all))

/** `changing`: a name for each word pressed that is different every time, such as { "Tender": "Road repair 1" }. */
export function recipeFrom(rows: readonly DoneStep[], changing: Readonly<Record<string, string>>): { ok: true; site: string; steps: RecipeStep[]; inputs: string[] } | { ok: false; why: string } {
  const site = siteOf(rows.filter((r) => r.result.address).at(-1)?.result.address)
  const start = rows.map((r) => r.action === 'open' && siteOf(r.result.address) === site).lastIndexOf(true)
  if (!site || start < 0) return { ok: false, why: 'nothing-done-on-a-site' }
  let here = ''
  let steps: RecipeStep[] = []
  for (const r of rows.slice(start)) {
    const notes = Array.isArray(r.result.notes) ? r.result.notes.map(text) : []
    const went = text(r.result.address) || here
    if (r.action === 'send' || r.action === 'attach') break
    if (r.action === 'open') steps = [{ do: 'open', address: text(r.args.address).split('#')[0]! }]
    else if (r.action === 'type') steps = [...steps, { do: 'type', fields: Array.isArray(r.result.typed) ? r.result.typed.map(text) : fieldsOf(r.args), at: placeOf(here) }]
    // Ready steps cannot choose in lists that hang on each other yet: better none than wrong ones.
    else if (r.action === 'pressat' || r.action === 'choose' || r.action === 'escape' || r.action === 'here') return { ok: false, why: 'not-one-way' }
    else if (r.action === 'back') {
      const last = steps.map((s) => ['press', 'next', 'search'].includes(s.do)).lastIndexOf(true)
      if (last < 0) return { ok: false, why: 'not-one-way' }
      steps = steps.slice(0, last)
    } else if (r.action === 'press' && !notes.includes(NOTHING_CHANGED) && !notes.some((n) => n.startsWith(STOPPED))) steps = [...steps, { do: 'press', name: text(r.args.name), at: placeOf(here) }]
    else if (r.action === 'search') steps = [...steps, { do: 'search', fields: fieldsOf(r.args), name: text(r.args.name), at: placeOf(here) }]
    else if (r.action === 'next' && r.result.last !== true) steps = [...steps, { do: 'next', at: placeOf(here) }]
    // The person went somewhere else with their own hands: that way is not in the steps.
    else if (r.action === 'look' && went !== here) return { ok: false, why: 'not-one-way' }
    here = went
  }
  if (steps.length < 2) return { ok: false, why: 'too-few-steps' }
  if (steps.length > MOST_STEPS) return { ok: false, why: 'too-many-steps' }
  for (const [input, words] of Object.entries(changing)) {
    if (words.trim() === '' || !steps.some((s) => s.do === 'press' && s.name.includes(words))) return { ok: false, why: `not-pressed: ${words}` }
    steps = steps.map((s) => (s.do === 'press' ? { ...s, name: s.name.replaceAll(words, `{{${input}}}`) } : s))
  }
  const typed = steps.flatMap((s) => (s.do === 'type' || s.do === 'search' ? s.fields : []))
  return { ok: true, site, steps, inputs: [...new Set([...typed, ...Object.keys(changing)])] }
}

/** For the person who decides, and for the list. */
export function stepWords(steps: readonly RecipeStep[]): string[] {
  return steps.map((s) => {
    if (s.do === 'open') return `Open ${s.address}`
    if (s.do === 'press') return `Press "${s.name}"`
    if (s.do === 'next') return 'Go to the next page'
    return `${s.do === 'type' ? 'Fill in' : 'Search with'}: ${s.fields.join(', ')}`
  })
}
