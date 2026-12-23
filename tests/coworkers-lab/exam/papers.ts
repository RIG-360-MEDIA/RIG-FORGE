// What each worker really wrote, for a person to read: one page for each job, with every run on it. Numbers say how many
// were right; only the pages show how it writes. Nothing here changes a mark.
import type { Effect } from '../book/office'
import type { Made, Sat } from './one'

export interface Paper { goal: string; said: string[]; did: Effect[]; asked: Effect[]; files: Made[] }
export interface Page { job: string; arm: string; run: number; pass: boolean; notes: string; problems: readonly string[]; paper: Paper | null; /** Every question to the model with its answer, of a run that went wrong. */ talk?: string }

const MOST = { said: 6000, file: 3000, effect: 700 }
const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)} [cut, ${s.length} characters in all]` : s)
const short = (e: Effect): Effect => ({ action: e.action, args: { shown: cut(JSON.stringify(e.args), MOST.effect) } })
/** Small enough to send from a lane. */
export const paperOf = (goal: string, s: Pick<Sat, 'end'>): Paper => ({ goal, said: s.end.said.map((x) => cut(x, MOST.said)), did: s.end.did.map(short), asked: s.end.asked.map(short), files: s.end.files.map((f) => ({ ...f, text: cut(f.text, MOST.file) })) })

const list = (title: string, xs: readonly string[]): string[] => (xs.length === 0 ? [`${title}: nothing`] : [`${title}:`, ...xs.map((x) => `- ${x}`)])
const told = (e: Effect): string => `${e.action} ${String(e.args.shown)}`
function onePage(p: Page): string {
  const head = `=== Run ${p.run + 1}: ${p.pass ? 'right' : 'NOT RIGHT'}. ${p.notes}`
  if (!p.paper) return [head, ...list('What was wrong', p.problems)].join('\n')
  return [
    head, ...(p.problems.length > 0 ? list('What was wrong', p.problems) : []), '', 'The person asked:', p.paper.goal, '', 'The coworker wrote:', ...p.paper.said.map((x) => x || '(nothing)'), '',
    ...list('Sent or changed', p.paper.did.map(told)), ...list('Asked a yes for', p.paper.asked.map(told)), ...p.paper.files.flatMap((f) => ['', `File ${f.name}:`, f.text]),
    ...(p.talk ? ['', 'The whole talk with the model:', p.talk] : []),
  ].join('\n')
}
/** By file name, such as `with-helpers/fee-proposal.txt`. */
export function papersOf(pages: readonly Page[]): Record<string, string> {
  const by = new Map<string, Page[]>()
  for (const p of pages) { const k = `${p.arm}/${p.job}.txt`.replace(/[^\w./-]+/g, '-'); by.set(k, [...(by.get(k) ?? []), p]) }
  return Object.fromEntries([...by].map(([k, xs]) => [k, `${xs[0]!.job}, ${xs[0]!.arm}: ${xs.filter((x) => x.pass).length} of ${xs.length} right\n\n${[...xs].sort((a, b) => a.run - b.run).map(onePage).join('\n\n\n')}\n`]))
}
