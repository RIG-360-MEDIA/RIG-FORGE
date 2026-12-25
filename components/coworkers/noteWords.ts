import type { Note } from './api'

/** A day as people here write it. */
export const dayOf = (d: string): string => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
export const spanOf = (from: string | null, until: string | null): string => (from && until ? `True from ${dayOf(from)} until ${dayOf(until)}` : until ? `True until ${dayOf(until)}` : from ? `True from ${dayOf(from)}` : 'No days known')
const BY: Record<Note['writtenBy'], string> = { person: 'Written by', coworker: 'A coworker noted this for', learned: 'Learned from a talk with' }

/** What is known about one note, line by line, for the opened part. */
export function noteFacts(n: Pick<Note, 'writtenBy' | 'by' | 'scope' | 'quote' | 'saidAt' | 'trueFrom' | 'trueUntil' | 'used' | 'usedAt' | 'said' | 'phrases' | 'source'>): string[] {
  const own = n.scope === 'me'
  return [
    own ? { person: 'You wrote this', coworker: 'A coworker noted this', learned: 'Learned from a talk' }[n.writtenBy] : `${BY[n.writtenBy]} ${n.by}`,
    ...(n.quote ? [`${own ? 'You said' : 'It was said'} on ${dayOf(n.saidAt)}: "${n.quote}"`] : []),
    ...(n.source ? [`From ${n.source}`] : []),
    ...(n.said > 1 ? [`${own ? 'You said this' : 'This was said'} ${n.said} times`] : []),
    ...(n.trueFrom || n.trueUntil ? [spanOf(n.trueFrom, n.trueUntil)] : []),
    n.used === 0 || !n.usedAt ? 'Not used in a job yet' : `Used in ${n.used === 1 ? 'one job' : `${n.used} jobs`}, last on ${dayOf(n.usedAt)}`,
    ...(n.phrases.length > 0 ? [`Comes up at: ${n.phrases.join(', ')}`] : []),
  ]
}
