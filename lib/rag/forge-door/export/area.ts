/**
 * The area statement of a building as an Excel file with live formulas
 * (xlsx, Apache-2.0). The permitted figures are the ones the architect takes
 * from the rules; the program only adds, divides and compares.
 */
import { utils, write, type CellObject, type WorkSheet } from 'xlsx'
import { z } from 'zod'

const area = z.number().finite().nonnegative().max(10_000_000)

export const STATEMENT = z.object({
  project: z.string().max(200).default(''),
  plotArea: z.number().finite().positive().max(10_000_000),
  permittedFar: z.number().finite().positive().max(100),
  permittedCoverage: z.number().finite().positive().max(100), // percent of the plot
  source: z.string().max(500).default(''),
  groundCovered: area,
  floors: z.array(z.object({ name: z.string().min(1).max(60), builtUp: area, exempt: area.default(0) }).refine((f) => f.exempt <= f.builtUp, 'More is exempt than is built')).min(1).max(60),
}).strict()
export type Statement = z.infer<typeof STATEMENT>

const round = (n: number): number => Math.round(n * 100) / 100

export function totalsOf(s: Statement) {
  const builtUp = s.floors.reduce((sum, f) => sum + f.builtUp, 0)
  const counted = s.floors.reduce((sum, f) => sum + f.builtUp - f.exempt, 0)
  const far = counted / s.plotArea
  const coverage = (s.groundCovered / s.plotArea) * 100
  return {
    builtUp: round(builtUp), counted: round(counted), far: round(far), coverage: round(coverage),
    farAllowedArea: round(s.permittedFar * s.plotArea), coverageAllowedArea: round((s.permittedCoverage / 100) * s.plotArea),
    farOk: counted <= s.permittedFar * s.plotArea + 1e-9, coverageOk: s.groundCovered <= (s.permittedCoverage / 100) * s.plotArea + 1e-9,
  }
}

const text = (v: string): CellObject => ({ t: 's', v })
const number = (v: number, f?: string): CellObject => (f ? { t: 'n', v, f } : { t: 'n', v })
const verdict = (ok: boolean, f: string): CellObject => ({ t: 's', v: ok ? 'Within' : 'EXCEEDS', f })

export function statementXlsx(s: Statement): Buffer {
  const t = totalsOf(s)
  const rows: CellObject[][] = [
    [text('Area statement'), text(s.project)],
    [text('Plot area (sq m)'), number(s.plotArea)],
    [text('Permitted FAR'), number(s.permittedFar)],
    [text('Permitted ground coverage (%)'), number(s.permittedCoverage)],
    [text('Permitted figures taken from'), text(s.source || 'not stated')],
    [text('Ground covered area (sq m)'), number(s.groundCovered)],
    [],
    [text('Floor'), text('Built-up (sq m)'), text('Not counted in FAR (sq m)'), text('Counted in FAR (sq m)')],
  ]
  const first = rows.length + 1
  s.floors.forEach((floor, i) => {
    const r = first + i
    rows.push([text(floor.name), number(floor.builtUp), number(floor.exempt), number(round(floor.builtUp - floor.exempt), `B${r}-C${r}`)])
  })
  const last = first + s.floors.length - 1
  const total = last + 1
  rows.push([text('Total'), number(t.builtUp, `SUM(B${first}:B${last})`), number(round(t.builtUp - t.counted), `SUM(C${first}:C${last})`), number(t.counted, `SUM(D${first}:D${last})`)])
  rows.push([])
  rows.push([text(''), text('Proposed'), text('Permitted'), text('Result')])
  const farRow = total + 3
  rows.push([text('FAR'), number(t.far, `ROUND(D${total}/B2,2)`), number(s.permittedFar, 'B3'), verdict(t.farOk, `IF(D${total}<=B3*B2,"Within","EXCEEDS")`)])
  rows.push([text('FAR area (sq m)'), number(t.counted, `D${total}`), number(t.farAllowedArea, 'B3*B2'), verdict(t.farOk, `D${farRow}`)])
  rows.push([text('Ground coverage (%)'), number(t.coverage, 'ROUND(B6/B2*100,2)'), number(s.permittedCoverage, 'B4'), verdict(t.coverageOk, 'IF(B6<=B4/100*B2,"Within","EXCEEDS")')])
  rows.push([])
  rows.push([text('Permitted figures were typed by the person, not checked by the program. Verify them on the page of the rule.')])

  const sheet: WorkSheet = {}
  rows.forEach((row, r) => row.forEach((cell, c) => { sheet[utils.encode_cell({ r, c })] = cell }))
  sheet['!ref'] = utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: 3 } })
  sheet['!cols'] = [{ wch: 32 }, { wch: 22 }, { wch: 26 }, { wch: 22 }]
  const book = utils.book_new()
  utils.book_append_sheet(book, sheet, 'Area statement')
  return write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}
