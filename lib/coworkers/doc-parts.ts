/** Pictures and simple charts in made files (B5): what the coworker may ask for, the pictures themselves, and what code can see wrong in them. */
import { z } from 'zod'

import { familyOf } from './file-kinds'
import { type OpenFile, shortName } from './files'
import type { Office } from './office'
import { cellName, Fault, type Sheet, type Value } from './sheet-math'
import { isTotalRow } from './table-check'
import { NotDoneError, type ToolContext } from './tools'

const pictureFile = z.string().min(1).max(60).describe('A picture of this job (png or jpg), such as f2')
const caption = z.string().max(300).describe('What it shows, or empty')
export const PICTURE = z.strictObject({ kind: z.literal('picture'), file: pictureFile, caption, width: z.enum(['full', 'half']) })
export const SLIDE_PICTURE = z.strictObject({ file: pictureFile, caption })

const title = z.string().max(200)
const kind = z.enum(['column', 'bar', 'line', 'pie']).describe('column to compare, line over time, pie for shares of one whole')
export const SLIDE_CHART = z.strictObject({
  kind, title, names: z.array(z.string().max(80)).min(1).max(30).describe('The names under the columns, or of the shares'),
  rows: z.array(z.strictObject({ name: z.string().max(80), values: z.array(z.number()).min(1).max(30) })).min(1).max(8),
}).refine((c) => c.rows.every((r) => r.values.length === c.names.length), 'every row of a chart needs one value for each name').refine((c) => c.kind !== 'pie' || c.rows.length === 1, 'a pie shows one row only')
const range = z.string().trim().regex(/^\$?[A-Za-z]{1,3}\$?\d{1,5}:\$?[A-Za-z]{1,3}\$?\d{1,5}$/, 'a range looks like A2:A9')
export const SHEET_CHARTS = z.array(z.strictObject({ kind, title, names: range.describe('Cells with the names, such as A2:A9'), values: z.array(range).min(1).max(8).describe('Cells with the figures, such as C2:C9, without the total. Each stands under its heading') })).max(6)
export type SheetChart = z.infer<typeof SHEET_CHARTS>[number]

export interface ReadyPicture { type: 'png' | 'jpg'; bytes: Uint8Array; width: number; height: number }
export type Pictures = Readonly<Record<string, ReadyPicture>>
const MOST_PICTURES = 40
/** Sharp enough for print over the whole width of a page. */
const LONG_SIDE = 1800

/** The pictures by the name the coworker gave them, the right way up and not larger than a page needs. */
export async function picturesFor(at: { office: Office; get: (ctx: ToolContext, id: string) => Promise<OpenFile> }, ctx: ToolContext, ids: readonly string[]): Promise<{ pictures: Pictures; from: string[] }> {
  const want = [...new Set(ids)]
  if (want.length > MOST_PICTURES) throw new NotDoneError(`too-many-pictures: at most ${MOST_PICTURES} in one file`)
  const pictures: Record<string, ReadyPicture> = {}
  const from: string[] = []
  for (const id of want) {
    const f = await at.get(ctx, id)
    if (familyOf(f.type) !== 'picture') throw new NotDoneError(`not-a-picture: ${shortName(f)}`)
    if (f.bytes.length === 0) throw new NotDoneError('this-picture-was-deleted')
    const r = await at.office.open({ do: 'picture', bytes: f.bytes, most: LONG_SIDE }, ctx.signal)
    if (!r.ok) throw new NotDoneError(`${r.why}: ${shortName(f)}`)
    pictures[id] = r.value as unknown as ReadyPicture
    from.push(shortName(f))
  }
  return { pictures, from: [...new Set(from)] }
}

/** Small pictures get pale and unsharp when they fill a page. */
export function pictureFaults(pictures: Pictures, full: readonly string[]): string[] {
  return [...new Set(full)].flatMap((id) => { const p = pictures[id]; return p && p.width < 500 ? [`the picture ${id} is only ${p.width} points wide and will look small or unsharp`] : [] })
}

/** A slide has room for one thing beside its points. */
export const oneThing = (s: { table: unknown[] | null; picture?: unknown; chart?: unknown }): boolean => [s.table && s.table.length > 0, s.picture, s.chart].filter(Boolean).length <= 1

const numberOf = (letters: string): number => [...letters.toUpperCase()].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1
interface Line { r: number; c: number }
function cellsOf(at: string): Line[] {
  const [, a, b, c, d] = /^\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)$/i.exec(at.trim())!
  const [c0, c1, r0, r1] = [numberOf(a!), numberOf(c!), Number(b) - 1, Number(d) - 1]
  if (c0 !== c1 && r0 !== r1) throw new NotDoneError(`chart-range-wrong: ${at} is more than one column`)
  if (c1 < c0 || r1 < r0 || r0 < 0) throw new NotDoneError(`chart-range-wrong: ${at}`)
  const out: Line[] = []
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push({ r, c })
  return out
}
export interface ReadyChart { kind: SheetChart['kind']; title: string; names: { at: string; cells: string[] }; rows: Array<{ head: { at: string; text: string } | null; at: string; cells: Array<number | null> }> }

/** The charts of one sheet with their figures, so that also a preview draws them. Ranges that hold something else are refused. */
export function readyCharts(s: Sheet & { charts?: readonly SheetChart[] | null }, values: ReadonlyArray<readonly Value[]>): { charts: ReadyChart[]; faults: string[] } {
  const faults: string[] = []
  const at = ({ r, c }: Line): Value => values[r]?.[c] ?? null
  const sheet = `'${s.name.replaceAll("'", "''")}'!`
  const fixed = (x: Line): string => cellName(x.r, x.c).replace(/^([A-Z]+)(\d+)$/, '$$$1$$$2')
  const span = (cells: readonly Line[]): string => `${sheet}${fixed(cells[0]!)}:${fixed(cells.at(-1)!)}`
  const charts = (s.charts ?? []).map((chart): ReadyChart => {
    const names = cellsOf(chart.names)
    if (names.some((x) => x.r >= s.rows.length)) throw new NotDoneError(`chart-range-wrong: ${chart.names} goes below the last row ${s.rows.length} of "${s.name}"`)
    if (names.every((x) => { const v = at(x); return v === null || v === '' })) throw new NotDoneError(`chart-range-wrong: ${chart.names} is empty`)
    if (chart.kind === 'pie' && chart.values.length > 1) throw new NotDoneError('a-pie-shows-one-row-only')
    const rows = chart.values.map((v) => {
      const cells = cellsOf(v)
      if (cells.length !== names.length) throw new NotDoneError(`chart-range-wrong: ${v} has ${cells.length} cells, the names ${chart.names} have ${names.length}`)
      const figures = cells.map((x) => { const y = at(x); return typeof y === 'number' ? y : null })
      const words = cells.find((x) => { const y = at(x); return typeof y === 'string' && y !== '' || y instanceof Fault && y.code !== 'unknown' })
      if (words) throw new NotDoneError(`chart-range-wrong: ${cellName(words.r, words.c)} in ${v} is no number`)
      const down = cells.length === 1 || cells[0]!.c === cells[1]!.c
      const above: Line = down ? { r: cells[0]!.r - 1, c: cells[0]!.c } : { r: cells[0]!.r, c: cells[0]!.c - 1 }
      const head = above.r >= 0 && above.c >= 0 ? at(above) : null
      if (down && cells.length > 1 && isTotalRow((values[cells.at(-1)!.r] ?? []).map((y) => (y instanceof Fault ? null : y)))) faults.push(`the chart "${chart.title}" also draws the total in row ${cells.at(-1)!.r + 1}, so all other columns look small`)
      return { head: typeof head === 'string' && head !== '' ? { at: `${sheet}${fixed(above)}`, text: head } : null, at: span(cells), cells: figures }
    })
    if (chart.kind === 'pie' && rows[0]!.cells.some((v) => v !== null && v < 0)) faults.push(`the pie "${chart.title}" has a share below zero, which cannot be drawn`)
    return { kind: chart.kind, title: chart.title, names: { at: span(names), cells: names.map((x) => { const v = at(x); return v === null || v instanceof Fault ? '' : String(v) }) }, rows }
  })
  return { charts, faults }
}
