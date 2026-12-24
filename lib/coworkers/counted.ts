/**
 * "It is right when ..." of a part that was handed over, counted by the program before the helper may be finished. The
 * points came with the task as fixed checks (right-when.ts); here it is only decided what follows from the count.
 */
import type { GateAnswer } from './gate'
import { isRecord } from './words'

export const COUNT = { tool: 'files', action: 'check' }
/** So often a helper is told what is still wrong. After that the coworker that asked hears it. */
export const MOST_COUNTS = 2

/** What is still wrong. A count that could not be made is no proof that all is right. */
export function countFaults(got: GateAnswer): { wrong: string[]; counted: boolean } {
  if (got.status !== 'done' || !isRecord(got.result) || !Array.isArray(got.result.wrong)) return { wrong: [], counted: false }
  return { wrong: got.result.wrong.filter((w): w is string => typeof w === 'string').slice(0, 20), counted: true }
}

export const countNote = (wrong: readonly string[]): string => `The program counted what was asked for, in the files you made. This is not right yet:
${wrong.map((w) => `- ${w}`).join('\n')}
Put it right in the files and finish again. If a point cannot be met, say so in \`notDone\` and why.`

/** For the coworker that asked. Null: all is right. */
export const countLine = (c: { wrong: readonly string[]; counted: boolean } | null): string | null =>
  c === null || (c.counted && c.wrong.length === 0) ? null
    : c.counted ? `Counted by the program, and still not right: ${c.wrong.join('; ')}.` : 'The program could not count what was asked for in the files. Check it yourself.'
