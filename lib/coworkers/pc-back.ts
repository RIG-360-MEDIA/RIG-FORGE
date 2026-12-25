/**
 * What would put a change on the PC back, worked out from what the step itself said. Each part names the exact version of
 * the file it is for, so a file somebody worked on since is left alone. No database, no PC: only the rules.
 */
import { z } from 'zod'

export interface Back { how: 'move' | 'bin' | 'old-version' | 'folder'; path: string; to: string | null; copy: string | null; seen: string }
/** `before`: how the file at `path` looks once this is done. */
export interface BackStep extends Back { before: string }
export interface Cannot { what: string; why: string }

const files = z.object({ files: z.array(z.object({ from: z.string().optional(), to: z.string().optional(), path: z.string().optional(), seen: z.string() })) })
const many = z.object({ notDone: z.array(z.object({ number: z.number() })) })
const saved = z.object({ saved: z.string(), seen: z.string() })
const replaced = z.object({ replaced: z.string(), copy: z.string(), seen: z.string() })
const made = z.object({ made: z.string() })
const FOLDER = 'folder'

/** Newest first, so a chain of moves comes apart in the right order. */
export function backOf(action: string, args: unknown, result: unknown): { steps: BackStep[]; cannot: Cannot[]; whole: boolean } {
  const none = { steps: [], cannot: [], whole: false }
  if (action === 'save') {
    const r = saved.safeParse(result)
    const place = z.object({ path: z.string() }).safeParse(args)
    if (r.success) return { steps: [{ how: 'bin', path: r.data.saved, to: null, copy: null, seen: r.data.seen, before: '' }], cannot: [], whole: true }
    return place.success ? { ...none, cannot: [{ what: place.data.path, why: 'The helper on this PC did not say which version it saved.' }] } : none
  }
  if (action === 'replace') {
    const r = replaced.safeParse(result)
    const a = z.object({ seen: z.string() }).safeParse(args)
    return r.success && a.success ? { steps: [{ how: 'old-version', path: r.data.replaced, to: null, copy: r.data.copy, seen: r.data.seen, before: a.data.seen }], cannot: [], whole: true } : none
  }
  if (action === 'folder') {
    const r = made.safeParse(result)
    return r.success ? { steps: [{ how: 'folder', path: r.data.made, to: null, copy: null, seen: FOLDER, before: '' }], cannot: [], whole: true } : none
  }
  const [a, r] = [files.safeParse(args), many.safeParse(result)]
  if (!a.success || !r.success) return none
  const not = new Set(r.data.notDone.map((n) => n.number))
  const did = a.data.files.filter((_, i) => !not.has(i + 1)).reverse()
  const whole = not.size === 0
  if (action === 'move') return { steps: did.flatMap((f) => (f.from && f.to ? [{ how: 'move' as const, path: f.to, to: f.from, copy: null, seen: f.seen, before: '' }] : [])), cannot: [], whole }
  if (action === 'copy') return { steps: did.flatMap((f) => (f.to ? [{ how: 'bin' as const, path: f.to, to: null, copy: null, seen: f.seen, before: '' }] : [])), cannot: [], whole }
  if (action === 'bin') return { steps: [], cannot: did.flatMap((f) => (f.path ? [{ what: f.path, why: 'It is in the Windows bin. The person can put it back from there.' }] : [])), whole: false }
  return none
}

export const plain = ({ how, path, to, copy, seen }: Back): Back => ({ how, path, to, copy, seen })
/** For the "Undo" of one step: the whole of it or nothing, with the tool that already does this where there is one. */
export function undoOf(action: string, args: unknown, result: unknown): { tool: string; action: string; args: unknown; still: Place[] } | undefined {
  const b = backOf(action, args, result)
  if (!b.whole || b.steps.length === 0) return undefined
  const still = leftAs(b.steps)
  if (b.steps.every((s) => s.how === 'move')) return { still, tool: 'pc', action: 'move', args: { files: b.steps.map((s) => ({ from: s.path, to: s.to, seen: s.seen })) } }
  if (b.steps.every((s) => s.how === 'bin')) return { still, tool: 'pc', action: 'bin', args: { files: b.steps.map((s) => ({ path: s.path, seen: s.seen })) } }
  return { still, tool: 'undo', action: 'back', args: { files: b.steps.map(plain) } }
}

/** A place on the PC and what stands there: the seen value, `folder`, or nothing at all. */
export interface Place { path: string; seen: string }
/** How the change left every place it touched. `steps` is newest first, so the last word on a place is the first one here. */
function leftAs(steps: readonly BackStep[]): Place[] {
  const out = new Map<string, Place>()
  const put = (path: string, seen: string): void => { if (!out.has(path.toLowerCase())) out.set(path.toLowerCase(), { path, seen }) }
  for (const s of steps) { put(s.path, s.seen); if (s.to !== null) put(s.to, '') }
  return [...out.values()]
}
/** What is different now, for the person, or null. An undo may never touch what somebody did since. */
export function sinceLeft(left: readonly Place[], now: ReadonlyMap<string, string>): string | null {
  const is = new Map([...now].map(([p, s]) => [p.toLowerCase(), s]))
  const odd = left.flatMap((l) => { const s = is.get(l.path.toLowerCase()) ?? ''; return s === l.seen ? [] : [s === '' ? `${l.path} is no longer there` : l.seen === '' ? `something else stands at ${l.path} now` : `${l.path} was changed`] })
  return odd.length === 0 ? null : `${odd.slice(0, 5).join('; ')}${odd.length > 5 ? `; and ${odd.length - 5} more` : ''}.`
}

/**
 * Goes through the steps, newest first, against how the PC stands now. Each one that fits is taken as done before the next
 * is looked at. `now`: '' = nothing is there. What is back already is left out without a word.
 */
export function fitting(steps: readonly BackStep[], now: ReadonlyMap<string, string>, copies: ReadonlySet<string>): { back: Back[]; cannot: Cannot[] } {
  const is = new Map([...now].map(([p, s]) => [p.toLowerCase(), s]))
  const at = (p: string): string => is.get(p.toLowerCase()) ?? ''
  const back: Back[] = []
  const cannot: Cannot[] = []
  for (const [i, s] of steps.entries()) {
    const here = at(s.path)
    // Further back already than this step would bring it.
    if (here !== s.seen && s.how !== 'folder' && steps.slice(i + 1).some((o) => o.path.toLowerCase() === s.path.toLowerCase() && o.before === here)) continue
    const no = (why: string): void => { cannot.push({ what: s.path, why }) }
    if (s.how === 'folder') { if (here === FOLDER) { back.push(plain(s)); is.set(s.path.toLowerCase(), '') } continue }
    if (s.how === 'move' && s.to !== null) {
      if (here === '' && at(s.to) === s.seen) continue
      if (here === '') { no('It is no longer there.'); continue }
      if (here !== s.seen) { no('Somebody changed it since.'); continue }
      if (at(s.to) !== '') { no('Another file stands in its old place now.'); continue }
      is.set(s.to.toLowerCase(), s.seen)
    } else {
      if (here === s.before) continue
      if (here === '') { no('It is no longer there.'); continue }
      if (here !== s.seen) { no('Somebody changed it since.'); continue }
      if (s.how === 'old-version' && !copies.has(s.copy ?? '')) { no('The old version is no longer kept.'); continue }
    }
    is.set(s.path.toLowerCase(), s.before)
    back.push(plain(s))
  }
  return { back, cannot }
}
