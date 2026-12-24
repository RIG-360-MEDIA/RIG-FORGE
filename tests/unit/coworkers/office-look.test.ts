// A finished file looked at as a person sees it: cut off, unreadable, pulled out of shape, empty pages. Files that are fine
// must stay without a word, or nobody reads the findings.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import PptxGenJS from 'pptxgenjs'
import * as XLSX from 'xlsx'

import { checkDoc, type DocSpec } from '../../../lib/coworkers/file-check'
import { LAKH } from '../../../lib/coworkers/table-book'
import type { OfficeWork } from '../../../lib/coworkers/office'
import { letterhead, para, run, tenderForm, wordFile } from '../../coworkers-lab/office-made'
import { drawn, png } from '../../coworkers-lab/scan-made'
import { realOffice } from '../../integration/coworkers/files-lab'

const office = realOffice()
const ok = async (w: OfficeWork): Promise<Record<string, unknown>> => { const a = await office.open(w); assert.ok(a.ok, JSON.stringify(a)); return a.value }
const look = async (kind: 'word' | 'sheet' | 'slides', bytes: Uint8Array): Promise<string[]> => (await ok({ do: 'look', kind, bytes })).faults as string[]
const BREAK = para('<w:r><w:br w:type="page"/></w:r>')
const word = async (body: string, more: Partial<Parameters<typeof wordFile>[0]> = {}): Promise<string[]> => look('word', await wordFile({ body, ...more }))
const table = (wide: number, set = `<w:tblW w:w="${wide}" w:type="dxa"/>`): string => `<w:tbl><w:tblPr>${set}</w:tblPr><w:tblGrid><w:gridCol w:w="${wide / 2}"/><w:gridCol w:w="${wide / 2}"/></w:tblGrid><w:tr><w:tc><w:tcPr/>${para(run('A'))}</w:tc><w:tc><w:tcPr/>${para(run('B'))}</w:tc></w:tr></w:tbl>`
const image = (cx: number, cy: number): string => `<w:r><w:drawing><wp:inline><a:graphic><a:graphicData uri="x"><pic:pic><pic:blipFill><a:blip r:embed="rId9"/></pic:blipFill><pic:spPr><a:xfrm><a:ext cx="${cx}" cy="${cy}"/></a:xfrm></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
const PICTURE = { rels: [['rId9', 'image', 'media/p.png']] as Array<[string, string, string]>, more: { 'word/media/p.png': png(drawn(200, 100, [])) } }

test('Word files that are fine: nothing is said', async () => {
  for (const f of [await tenderForm(), await letterhead()]) assert.deepEqual(await look('word', f), [])
  assert.deepEqual(await word(para(run('एक')) + BREAK + para(run('दो')) + para(`<w:r><w:br w:type="page"/></w:r>${run('Three')}`) + table(9000)), [])
  assert.deepEqual(await word(para(image(1_800_000, 900_000)), PICTURE), [])
  // Word fits a table without a size of its own to the page; a colour on a ground that comes from a style is not known.
  assert.deepEqual(await word(table(30_000, '<w:tblW w:w="5000" w:type="pct"/>') + para(run('Head', '<w:color w:val="FFFFFF"/>'), '<w:pStyle w:val="berschrift1"/>')), [])
})

test('Word: too wide, empty pages, unreadable words, a picture pulled out of shape', async () => {
  assert.deepEqual(await word(para(run('x')) + table(9000) + table(14_000)), ['table 2 is wider than the page: its right side is cut off'])
  assert.deepEqual(await word(table(14_000, '<w:tblLayout w:type="fixed"/>')), ['table 1 is wider than the page: its right side is cut off'])
  assert.deepEqual(await word(para(run('x')) + BREAK + para('') + BREAK + para(run('y'))), ['there is an empty page in it: two page breaks follow each other'])
  assert.deepEqual(await word(para(run('x')) + BREAK + BREAK + BREAK), ['there are 2 empty pages in it: page breaks follow each other', 'the last page is empty: nothing stands after the last page break'])
  assert.deepEqual(await word(para(`${run('x')}<w:r><w:br w:type="page"/></w:r>`)), ['the last page is empty: nothing stands after the last page break'])
  assert.deepEqual(await word(para(run('दिखता नहीं', '<w:color w:val="FEFEFE"/>')) + para(run('y', '<w:color w:val="1F2937"/><w:shd w:val="clear" w:fill="1E2836"/>'))), ['text in 2 places has nearly the colour of its ground and cannot be read'])
  assert.deepEqual(await word(para(image(1_800_000, 1_800_000)), PICTURE), ['picture 1 in the text is pulled out of shape'])
  assert.deepEqual(await word(para(image(18_000_000, 9_000_000)), PICTURE), ['picture 1 is wider than the page'])
})

async function deck(draw: (s: PptxGenJS.Slide) => void): Promise<string[]> {
  const p = new ((PptxGenJS as unknown as { default?: typeof PptxGenJS }).default ?? PptxGenJS)()
  p.layout = 'LAYOUT_WIDE'
  p.addSlide().addText('Title', { x: 1, y: 1, w: 8, h: 1, fontSize: 30 })
  draw(p.addSlide())
  return look('slides', await p.write({ outputType: 'uint8array' }) as Uint8Array)
}
const LONG = 'The slab is cast in three parts and cured for seven days before the props are taken out. '.repeat(6)

test('slides: off the edge, one over the other, longer than the box, unreadable, out of shape; and a good one', async () => {
  const flat = `data:image/png;base64,${png(drawn(200, 100, [])).toString('base64')}`
  assert.deepEqual(await deck((s) => { s.addText('One', { x: 1, y: 1, w: 5, h: 1, fontSize: 20 }); s.addText('दो', { x: 1, y: 2.1, w: 5, h: 1, fontSize: 20, color: 'FFFFFF', fill: { color: '1F2937' } }); s.addImage({ data: flat, x: 7, y: 1, w: 4, h: 2 }); s.addText(LONG, { x: 1, y: 3.5, w: 11, h: 3, fontSize: 16 }) }), [])
  assert.deepEqual(await deck((s) => s.addText('Far out', { x: 10, y: 1, w: 5, h: 1, fontSize: 20 })), ['something on slide 2 runs off its edge'])
  assert.deepEqual(await deck((s) => { s.addText('One', { x: 1, y: 1, w: 5, h: 1, fontSize: 20 }); s.addText('Two', { x: 1.2, y: 1.2, w: 5, h: 1, fontSize: 20 }) }), ['two texts on slide 2 lie on top of each other'])
  assert.deepEqual(await deck((s) => s.addText(LONG, { x: 1, y: 1, w: 3, h: 1, fontSize: 20 })), ['text on slide 2 is longer than its box'])
  assert.deepEqual(await deck((s) => s.addText('Pale', { x: 1, y: 1, w: 3, h: 1, fontSize: 20, color: 'F7F7F7', fill: { color: 'FFFFFF' } })), ['text on slide 2 has nearly the colour of its box and cannot be read'])
  assert.deepEqual(await deck((s) => s.addImage({ data: flat, x: 1, y: 1, w: 3, h: 3 })), ['picture 1 on slide 2 is pulled out of shape'])
})

function book(wide: number | null, z = '#,##0.00'): Uint8Array {
  const w: XLSX.WorkSheet = { '!ref': 'A1:B3', A1: { t: 's', v: 'राशि' }, A2: { t: 'n', v: 12_500_000, z }, A3: { t: 'n', v: 5, z } }
  if (wide !== null) w['!cols'] = [{ wch: wide }]
  const b = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(b, w, 'Cost')
  return new Uint8Array(XLSX.write(b, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer)
}
test('a column too narrow for its numbers shows ####; one that is wide enough, or holds plain numbers, does not', async () => {
  assert.deepEqual(await look('sheet', book(9)), ['column A of the sheet is too narrow: 1 number shows as ####'])
  assert.deepEqual(await look('sheet', book(null)), ['column A of the sheet is too narrow: 1 number shows as ####'])
  assert.deepEqual(await look('sheet', book(16)), [])
  assert.deepEqual(await look('sheet', book(5, 'General')), [], 'Excel writes a plain number shorter by itself')
  assert.deepEqual([await look('sheet', book(9, LAKH)), await look('sheet', book(13, LAKH))], [['column A of the sheet is too narrow: 1 number shows as ####'], []])
})

test('what our own tools make is looked at too, and is wide enough for long sums', async () => {
  for (const style of ['#,##0.00', LAKH]) {
    const rows = [['Work', 'Cost'], ['Slab', { number: 1_250_000_000, style }], ['Total', { formula: '=SUM(B2:B2)', value: 1_250_000_000, style }]]
    const made = await ok({ do: 'make', type: 'excel', spec: { sheets: [{ name: 'Cost', rows, charts: [] }] } })
    assert.deepEqual(await look('sheet', made.bytes as Uint8Array), [], style)
  }
  const spec: DocSpec = { title: 'Report', letterhead: { top: 'Firm', bottom: 'Road 1' }, blocks: [{ kind: 'text', text: 'First' }, { kind: 'page-break' }, { kind: 'page-break' }, { kind: 'text', text: 'Last' }] }
  const doc = await ok({ do: 'make', type: 'word', spec: { ...spec, pictures: {} } })
  assert.deepEqual(await look('word', doc.bytes as Uint8Array), ['there is an empty page in it: two page breaks follow each other'])
  const pdf = async (s: DocSpec): Promise<string[]> => {
    const { bytes } = await ok({ do: 'make', type: 'pdf', spec: { ...s, pictures: {} } })
    return checkDoc(s, await ok({ do: 'read', type: 'pdf', bytes: bytes as Uint8Array, layout: true }) as unknown as Parameters<typeof checkDoc>[1]).faults
  }
  assert.deepEqual(await pdf(spec), ['page 2 is empty'])
  assert.deepEqual(await pdf({ ...spec, blocks: [spec.blocks[0]!, spec.blocks[1]!, spec.blocks[3]!] }), [])
})
