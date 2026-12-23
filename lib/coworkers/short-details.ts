/**
 * What a coworker wrote in an old call, made short: a letter or document it made stays whole as the details of the call
 * that made it, long after it is done. The shape stays, so the call still reads as a call. The real details are kept with
 * the step. A shortened one must never be sent on as if it were the text, so the mark can be recognised.
 */
const LONG_CALL = 1000
const LONG_WORDS = 160
const KEEP_WORDS = 120
const KEEP_ITEMS = 2
const MOST_FIGURES = 8

export const CUT_NOTE = (n: number): string => `[… ${n} more, sent in full at that time]`
const MARK = /\[… \d+ more, sent in full at that time/

/** The details of an old call. Unreadable ones and ones that were already shortened stay as they are. */
export function shortDetails(args: string): string {
  if (args.length <= LONG_CALL || MARK.test(args)) return args
  let v: unknown
  try { v = JSON.parse(args) } catch { return args }
  return JSON.stringify(shorter(v))
}

/** Does something a model wrote hold our mark? Then it copied a shortened call and not the text itself. */
export const holdsCutNote = (v: unknown): boolean =>
  typeof v === 'string' ? MARK.test(v) : typeof v === 'object' && v !== null && Object.values(v).some(holdsCutNote)

function shorter(v: unknown): unknown {
  if (typeof v === 'string') return v.length > LONG_WORDS ? `${v.slice(0, KEEP_WORDS)}${withFigures(v.slice(KEEP_WORDS))}` : v
  if (Array.isArray(v)) return v.length > KEEP_ITEMS + 1 ? [...v.slice(0, KEEP_ITEMS).map(shorter), CUT_NOTE(v.length - KEEP_ITEMS)] : v.map(shorter)
  if (typeof v === 'object' && v !== null) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shorter(x)]))
  return v
}

/** Amounts and dates in the part that goes are named, because those are what is asked about later. */
function withFigures(gone: string): string {
  const figures = [...new Set([...gone.matchAll(/\d(?:[\d,./-]*\d)?%?/g)].map((m) => m[0]).filter((f) => f.length > 2))].slice(0, MOST_FIGURES)
  return `${CUT_NOTE(gone.length)}${figures.length > 0 ? ` Figures in it: ${figures.join('; ')}` : ''}`
}
