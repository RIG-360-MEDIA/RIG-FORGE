/**
 * An action whose answer got lost: did it happen? Most double sends come from guessing here, so Forge looks by itself,
 * soon and again later. What is there, happened. What is not there may only be slow, so only the last look says no.
 */
import type { LookContext, LookedBack } from './tools'

/** After the answer got lost: 5 seconds, then one minute, then ten minutes. */
export const LOOK_AFTER_MS = [5_000, 60_000, 600_000] as const

/** Something new should be there now. */
export const appeared = (there: boolean, c: LookContext): LookedBack => ({ happened: there ? 'yes' : c.last ? 'no' : 'unknown' })
/** How many a search gives back at most. A list that was cut off cannot prove that something is missing. */
export const LIST_MAX = { mail: 25, drive: 30, events: 100, posts: 50 } as const
/**
 * Looks for it in a list with the newest first. Saying "it did not happen" too easily is what makes people send twice, so
 * that is only said when the list was not cut off, or goes back to before we began.
 */
export function inList<T>(items: readonly T[], max: number, at: (x: T) => string, is: (x: T) => boolean, c: LookContext): LookedBack {
  if (items.some((x) => is(x) && since(c, at(x)))) return { happened: 'yes' }
  return c.last && (items.length < max || items.some((x) => !since(c, at(x)))) ? { happened: 'no' } : { happened: 'unknown' }
}

/** Several at once: all, none, or some. `is` holds for each what was seen. */
export function several(names: readonly string[], is: readonly boolean[], c: LookContext): LookedBack {
  const missing = names.filter((_, i) => !is[i])
  if (missing.length === 0) return { happened: 'yes' }
  if (missing.length === names.length) return appeared(false, c)
  if (!c.last) return { happened: 'unknown' }
  return { happened: 'part', said: `Done for ${names.length - missing.length} of ${names.length}. Not done: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ` and ${missing.length - 10} more` : ''}` }
}

/** Clocks of two machines differ a little. */
export const CLOCK_SLACK_MS = 15_000
export const since = (c: LookContext, at: string | Date | null | undefined): boolean => { const t = at instanceof Date ? at.getTime() : Date.parse(at ?? ''); return Number.isFinite(t) && t >= c.startedAt.getTime() - CLOCK_SLACK_MS }
export const sameText = (a: string | null | undefined, b: string): boolean => (a ?? '').replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim()

/** What the coworker and the person are told. */
export function newsText(step: string | null, summary: string, happened: 'yes' | 'no' | 'part', said?: string): string {
  const what = `"${summary}"${step ? ` (step ${step})` : ''}`
  if (happened === 'yes') return `Forge looked again: ${what} did happen. Do not do it again.`
  if (happened === 'part') return `Forge looked again: ${what} happened only in part. ${said ?? ''}.`
  return `Forge looked again: ${what} did not happen.`
}
