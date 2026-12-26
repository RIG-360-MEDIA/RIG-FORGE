// Plan step 54: the area statement adds and compares right, and an answer keeps its links in the file.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { read, utils } from 'xlsx'

import { STATEMENT, statementXlsx, totalsOf } from '../../../lib/rag/forge-door/export/area'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const parse = require('pdf-parse/lib/pdf-parse.js') as (file: Buffer, options: object) => Promise<unknown>
import { answerPdf, linesOf } from '../../../lib/rag/forge-door/export/pdf'

const given = STATEMENT.parse({ plotArea: 200, permittedFar: 1.5, permittedCoverage: 60, groundCovered: 130, floors: [{ name: 'Ground', builtUp: 130, exempt: 10 }, { name: 'First', builtUp: 120 }, { name: 'Second', builtUp: 100 }] })

test('totals, the file and its formulas', () => {
  const t = totalsOf(given)
  assert.deepEqual([t.builtUp, t.counted, t.far, t.coverage, t.farOk, t.coverageOk], [350, 340, 1.7, 65, false, false])
  const sheet = read(statementXlsx(given)).Sheets['Area statement']!
  const rows = utils.sheet_to_json<string[]>(sheet, { header: 1 })
  assert.equal(rows.find((r) => r[0] === 'FAR')![3], 'EXCEEDS')
  assert.equal(sheet.B12!.f, 'SUM(B9:B11)')
  assert.equal(sheet.B12!.v, 350)
  assert.ok(!STATEMENT.safeParse({ ...given, floors: [{ name: 'x', builtUp: 1, exempt: 2 }] }).success)
})

test('the file of an answer is a PDF and keeps whole links', async () => {
  const content = '**Set backs**\n- Front 3.00 m ([page 4](/api/forge-door/page?origin=law&piece=4))\n- [bad](javascript:alert)'
  const lines = linesOf(content, 'https://app.test')
  assert.deepEqual(lines.map((l) => l.kind), ['heading', 'point', 'point'])
  assert.deepEqual(lines[1]!.links, ['https://app.test/api/forge-door/page?origin=law&piece=4'])
  assert.deepEqual(lines[2]!.links, [])
  const file = await answerPdf(`${content}\nमीटर में ₹ 100`, 'checklist', 'https://app.test', '1 June 2026')
  assert.equal(file.subarray(0, 5).toString(), '%PDF-')
})

test('a heading in the PDF stands on a line of its own, above what follows it', async () => {
  const file = await answerPdf('Before.\n**Sources**\n- Villa notes, page 1', 'answer', 'https://app.test', '1 June 2026')
  const heights = new Map<string, number>()
  await parse(file, {
    pagerender: async (page: { getTextContent: () => Promise<{ items: { str: string; transform: number[] }[] }> }) => {
      for (const item of (await page.getTextContent()).items) heights.set(item.str.trim(), item.transform[5]!)
      return ''
    },
  })
  assert.ok(heights.get('Sources')! - heights.get('Villa notes, page 1')! > 10, JSON.stringify([...heights]))
})
