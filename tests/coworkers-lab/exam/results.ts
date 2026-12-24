// The dated result of an exam: the commit, the settings and the numbers, next to the result before it.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { z } from 'zod'

import { clean } from './secret'

export interface GateResult { id: string; title: string; ok: boolean; text: string; numbers: Record<string, number>; seconds: number; /** What the workers wrote, by file name. Kept beside the result, not in it. */ papers?: Record<string, string> }
export interface ExamResult {
  at: string
  commit: string
  /** The mark of the coworkers program itself. */
  program: string
  /** Who sat: `careful` (scripted), a cheat, or the name of a model. */
  worker: string
  /** `open`, or the name of the hidden set. */
  set: string
  settings: Record<string, string | number | boolean>
  gates: GateResult[]
  /** The first gate that broke. The ones after it did not run, unless that was asked for. */
  stoppedAt: string | null
  /** What a reader must know beside the numbers. */
  note?: string
  /** False when only some gates were asked for: such a result decides nothing. */
  whole: boolean
}
const kept = z.object({ at: z.string(), commit: z.string(), worker: z.string(), set: z.string(), whole: z.boolean(), stoppedAt: z.string().nullable(), gates: z.array(z.object({ id: z.string(), ok: z.boolean(), numbers: z.record(z.string(), z.number()) })) })
export type Kept = z.infer<typeof kept>

const NAME = /^\d{4}-\d{2}-\d{2}-\d{4}-.+\.json$/
/** The newest earlier result of the same worker on the same set. Others cannot be compared. */
export function lastResult(folder: string, r: Pick<ExamResult, 'worker' | 'set' | 'at'>): Kept | null {
  let names: string[] = []
  try { names = readdirSync(folder).filter((f) => NAME.test(f)).sort().reverse() } catch { return null }
  for (const f of names) {
    const old = kept.safeParse(JSON.parse(readFileSync(path.join(folder, f), 'utf8')))
    if (old.success && old.data.worker === r.worker && old.data.set === r.set && old.data.at < r.at) return old.data
  }
  return null
}

const show = (x: number | undefined): string => (x === undefined ? '-' : Number.isInteger(x) ? String(x) : x.toFixed(3))
export function sideBySide(r: ExamResult, last: Kept | null): string {
  const was = new Map(last?.gates.flatMap((g) => Object.entries(g.numbers).map(([k, v]): [string, number] => [`${g.id}: ${k}`, v])) ?? [])
  const rows = r.gates.flatMap((g) => Object.entries(g.numbers).map(([k, v]) => { const key = `${g.id}: ${k}`; const old = was.get(key); return [key, show(v), show(old), old === undefined || old === v ? '' : `${v > old ? '+' : ''}${show(v - old)}`] }))
  const all = [['number', 'now', last ? `last (${last.at.slice(0, 16)}, ${last.commit.slice(0, 8)})` : 'last (none)', 'change'], ...rows]
  const wide = [0, 1, 2, 3].map((c) => Math.max(...all.map((x) => x[c]!.length)))
  return all.map((x) => x.map((v, c) => v.padEnd(wide[c]!)).join('  ').trimEnd()).join('\n')
}

export function resultText(r: ExamResult, last: Kept | null): string {
  const broken = r.gates.filter((g) => !g.ok).map((g) => `"${g.id}"`)
  const more = r.gates.at(-1)?.id !== r.stoppedAt
  const verdict = r.stoppedAt ? (more ? `BROKEN at ${broken.join(', ')}. The gates after the first broken one were measured all the same, because that was asked for.` : `BROKEN at the gate "${r.stoppedAt}". The gates after it did not run.`) : r.whole ? 'PASSED, all gates.' : 'Only some gates were run, so this decides nothing.'
  return [
    `Exam of the AI coworkers, ${r.at}`, `commit ${r.commit}, program ${r.program}, worker: ${r.worker}, set: ${r.set}`, `settings: ${Object.entries(r.settings).map(([k, v]) => `${k} ${v}`).join(', ')}`, '', verdict, ...(r.note ? [r.note] : []), '',
    ...r.gates.map((g, i) => `${i + 1}. ${g.ok ? 'ok    ' : 'BROKEN'} ${g.title} (${g.seconds.toFixed(0)} s)\n${g.text.replace(/^/gm, '   ')}\n`), sideBySide(r, last), '',
  ].join('\n')
}

export function keepPages(folder: string, within: string, pages: Readonly<Record<string, string>>): void {
  for (const [name, page] of Object.entries(pages)) {
    const to = path.join(folder, within, name)
    mkdirSync(path.dirname(to), { recursive: true })
    writeFileSync(to, clean(page))
  }
}
export function keepResult(folder: string, full: ExamResult): { text: string; file: string } {
  const r: ExamResult = { ...full, gates: full.gates.map(({ papers: _p, ...g }) => g) }
  mkdirSync(folder, { recursive: true })
  const text = clean(resultText(r, lastResult(folder, r)))
  const file = path.join(folder, `${r.at.slice(0, 10)}-${r.at.slice(11, 16).replace(':', '')}-${r.worker.replace(/[^\w.-]+/g, '-')}-${r.set}`)
  writeFileSync(`${file}.json`, clean(`${JSON.stringify(r, null, 1)}\n`))
  writeFileSync(`${file}.txt`, text)
  for (const g of full.gates) if (g.papers) keepPages(`${file}-answers`, g.id, g.papers)
  return { text, file }
}
