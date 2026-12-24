// What a walk through the page gave, in words and to keep.
import type { WalkResult } from './walker'

export function walkText(r: WalkResult): string {
  const of = (s: string): number => r.lines.filter((l) => l.state === s).length
  const waits = r.lines.filter((l) => l.state === 'waits')
  return [
    `${of('ok')} of ${r.lines.length - waits.length} things a person can do work; ${of('failed')} failed, ${of('not reached')} not reached; ${waits.length} wait for a part this branch does not have`,
    ...r.lines.filter((l) => l.state === 'failed').map((l) => `  ${l.n} FAILED. ${l.way}: ${l.act}. Expected: ${l.must}. ${l.why}`),
    ...r.lines.filter((l) => l.state === 'not reached').map((l) => `  ${l.n} not reached (${l.why})`),
    ...r.unused.map((u) => `  NO NUMBER uses this: ${u}`),
    ...r.untried.map((u) => `  Seen but never pressed: ${u}`),
    ...r.troubles.map((t) => `  trouble: ${t}`),
    ...(waits.length > 0 ? [`  waiting: ${[...new Set(waits.map((l) => l.why))].map((w) => `${w} (${waits.filter((l) => l.why === w).map((l) => l.n).join(', ')})`).join('; ')}`] : []),
  ].join('\n')
}

/** The numbered list with what became of each line. */
export const listWithStates = (r: WalkResult): string => {
  const MARK = { ok: 'works', failed: 'FAILED', 'not reached': 'not reached', waits: 'waits' } as const
  return [...new Set(r.lines.map((l) => l.scene))].map((s) => [s, ...r.lines.filter((l) => l.scene === s).map((l) => `  ${l.n.padEnd(4)}${MARK[l.state].padEnd(13)}${l.way}: ${l.act}. → ${l.must}.${l.why && l.state !== 'waits' ? ` [${l.why}]` : l.state === 'waits' ? ` [needs ${l.why}]` : ''}`)].join('\n')).join('\n\n')
}
