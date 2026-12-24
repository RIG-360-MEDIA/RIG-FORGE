/**
 * A mail with "Dear [Name]" or "₹ ____" still in it must not reach a client. Code looks at every text that is about to go
 * out. A place that only a template has stops it before the person gets a card. Words an honest message may hold too, such
 * as "to be confirmed", are only pointed at on the card. What the person typed that way themselves is theirs.
 */
import { textsIn } from './asks-first'
import { openPlaces } from './file-check'
import type { Noted } from './tools'

/** Nobody writes these on purpose. */
const ONLY_IN_TEMPLATES = /^(?:\[|\{\{|<|lorem ipsum|₹|Rs|#|\uFFFD)/iu
const MOST = 4

const named = (all: readonly string[]): string => all.slice(0, MOST).map((p) => `"${p.replace(/\s+/g, ' ').slice(0, 50)}"`).join(', ')

export function leftOpen(args: unknown, typed: readonly string[]): Noted {
  const found = [...new Set(textsIn(args).flatMap(openPlaces))]
  const theirs = typed.map((t) => t.toLowerCase())
  const own = (p: string): boolean => theirs.some((t) => t.includes(p.toLowerCase()))
  const stops = found.filter((p) => ONLY_IN_TEMPLATES.test(p) && !own(p))
  if (stops.length > 0) return { stop: `left-open: ${named(stops)}`, notes: [] }
  return found.length > 0 ? { notes: [{ kind: 'warn', text: `Something may still be open in the text: ${named(found)}.` }] } : { notes: [] }
}

export const mayHaveOpen = (args: unknown): boolean => textsIn(args).some((t) => openPlaces(t).length > 0)
