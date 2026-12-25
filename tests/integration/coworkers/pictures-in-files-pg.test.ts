// Photos and charts in made files, through the tool and the gate: the site report with its photos, the sheet with a chart
// that follows when rows are added, slides with a picture or a chart. Looked at with other readers than ours.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import * as XLSX from 'xlsx'

import { fileTools } from '../../../lib/coworkers/tools-files'
import { letterhead, unpack } from '../../coworkers-lab/office-made'
import { drawn, held, jpeg, paper, png, RED } from '../../coworkers-lab/scan-made'
import { asha, filesLab, type FilesLab } from './files-lab'
import { skip } from './harness'

let l: FilesLab
before(async () => { if (!skip) l = await filesLab((db, office) => fileTools({ db, office })) })
after(async () => { if (!skip) await l.t.close() })
interface Made { file: string; holds: string; faults: string[] }
const text = (p: Record<string, Buffer>, name: string): string => p[name]!.toString('utf8')
const photo = async (): Promise<Buffer> => jpeg(paper(800, 600))

test('a site report with photos in Word and PDF: the photo as it is, one held sideways put upright, captions, sizes that keep their shape', { skip }, async () => {
  const [one, two] = [await photo(), png(drawn(900, 300, [[0, 0, 450, 300, RED]]))]
  const job = await l.begin(asha, [await l.put(asha, 'north wall.jpg', one), await l.put(asha, 'plan.png', two), await l.put(asha, 'side.jpg', held(await jpeg(paper(600, 900)), 6)), await l.put(asha, 'notes.txt', 'x')])
  const blocks = [
    { kind: 'heading', level: 1, text: 'North wall' }, { kind: 'picture', file: 'f1', caption: 'उत्तर दीवार, north wall', width: 'full' },
    { kind: 'text', text: 'Plaster is done.' }, { kind: 'picture', file: 'f2', caption: '', width: 'half' }, { kind: 'picture', file: 'f3', caption: 'Side', width: 'half' }, { kind: 'picture', file: 'f1', caption: 'again', width: 'half' },
  ]
  const w = await l.done<Made>(asha, job, 'docs.word', { name: 'Site report', title: 'Site report', letterhead: null, blocks })
  assert.match(w.holds, /4 pictures/)
  assert.deepEqual(w.faults, [])
  const p = await unpack(await l.bytesOf(job, w.file))
  const media = Object.entries(p).filter(([n]) => n.startsWith('word/media/'))
  assert.ok(media.some(([, b]) => b.equals(one)), 'a photo that is upright and small enough is not touched')
  assert.ok(media.some(([, b]) => b.equals(two)))
  const doc = text(p, 'word/document.xml')
  const sizes = [...doc.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"/g)].map((m) => [Number(m[1]), Number(m[2])] as const)
  ;[4 / 3, 3, 3 / 2, 4 / 3].forEach((want, i) => assert.ok(Math.abs(sizes[i]![0] / sizes[i]![1] - want) < 0.02, `picture ${i + 1}; the third was held sideways`))
  assert.ok(sizes[0]![0] <= 620 * 9525 && sizes[1]![0] <= 310 * 9525)
  assert.match(doc, /उत्तर दीवार, north wall/)

  const f = await l.done<Made>(asha, job, 'docs.pdf', { name: 'Site report', title: '', letterhead: null, blocks })
  assert.match(f.holds, /page/)
  assert.deepEqual(f.faults, [])
  const bytes = await l.bytesOf(job, f.file)
  assert.ok((bytes.toString('latin1').match(/\/Subtype \/Image/g) ?? []).length >= 3)

  assert.match(await l.failed(asha, job, 'docs.word', { name: 'x', title: '', letterhead: null, blocks: [{ kind: 'picture', file: 'f4', caption: '', width: 'full' }] }), /not-a-picture: f4/)
  assert.match(await l.failed(asha, job, 'docs.word', { name: 'x', title: '', letterhead: null, blocks: [{ kind: 'picture', file: 'f99', caption: '', width: 'full' }] }), /no-such-file/)
})

test('a photo in a letter on the firm’s letterhead; a very small one is told', { skip }, async () => {
  const job = await l.begin(asha, [await l.put(asha, 'Letterhead.docx', await letterhead()), await l.put(asha, 'tiny.png', png(drawn(120, 90, [[0, 0, 60, 90, RED]])))])
  const r = await l.done<Made>(asha, job, 'docs.letter', { file: 'f1', name: 'Letter', blocks: [{ kind: 'text', text: 'See the photo.' }, { kind: 'picture', file: 'f2', caption: 'Crack', width: 'full' }], after: null, values: [{ blank: 'date', value: '24 December 2026' }, { blank: 'receiver', value: 'the client' }] })
  const p = await unpack(await l.bytesOf(job, r.file))
  assert.ok(p['word/media/forge1.png'] && p['word/media/logo.png'])
  const w = await l.done<Made>(asha, job, 'docs.word', { name: 'Small', title: '', letterhead: null, blocks: [{ kind: 'picture', file: 'f2', caption: '', width: 'full' }] })
  assert.match(w.faults.join(), /only 120 points wide/)
})

const rows = [['Trade', 'Budget', 'Spent'], ['Civil', 100, 80], ['Steel & rods', 60, 70], ['बिजली', 40, 10], ['Total', { formula: 'SUM(B2:B4)' }, { formula: 'SUM(C2:C4)' }]]
const chart = { kind: 'column', title: 'Budget & spent', names: 'A2:A4', values: ['B2:B4', 'C2:C4'] }
test('Excel: a real chart of the cells, with names and figures in it; rows added later are drawn too', { skip }, async () => {
  const job = await l.begin(asha, [])
  const x = await l.done<Made>(asha, job, 'docs.excel', { name: 'Costs', sheets: [{ name: 'Notes', rows: [['a'], ['b']] }, { name: "Site's costs", rows, charts: [chart, { kind: 'pie', title: '', names: 'A2:A4', values: ['C2:C4'] }] }] })
  assert.match(x.holds, /; 2 charts$/)
  assert.deepEqual(x.faults, [])
  const bytes = await l.bytesOf(job, x.file)
  const p = await unpack(bytes)
  const c = text(p, 'xl/charts/chart1.xml')
  assert.match(c, /<c:f>'Site''s costs'!\$A\$2:\$A\$4<\/c:f>/)
  assert.match(c, /<c:v>Steel &amp; rods<\/c:v>.*<c:v>बिजली<\/c:v>/)
  assert.match(c, /<c:f>'Site''s costs'!\$C\$1<\/c:f><c:strCache><c:ptCount val="1"\/><c:pt idx="0"><c:v>Spent</)
  assert.match(text(p, 'xl/worksheets/sheet2.xml'), /<drawing [^>]*r:id="rId1"\/><\/worksheet>$/)
  assert.ok(!text(p, 'xl/worksheets/sheet1.xml').includes('<drawing'))
  assert.match(text(p, 'xl/charts/chart2.xml'), /<c:pieChart>/)
  assert.equal(XLSX.read(bytes).Sheets["Site's costs"]!.B5!.v, 200)

  const more = await l.done<Made>(asha, job, 'docs.change', { file: x.file, name: 'Costs 2', changes: [{ do: 'add-rows', table: "Site's costs", after: 4, rows: [['Paint', 30, 5]] }] })
  const after_ = text(await unpack(await l.bytesOf(job, more.file)), 'xl/charts/chart1.xml')
  assert.match(after_, /\$B\$2:\$B\$5/)
  assert.match(after_, /<c:v>Paint<\/c:v>/)

  const total = await l.done<Made>(asha, job, 'docs.excel', { name: 'T', sheets: [{ name: 'S', rows, charts: [{ ...chart, names: 'A2:A5', values: ['B2:B5'] }] }] })
  assert.match(total.faults.join(), /also draws the total in row 5/)
  for (const [bad, why] of [[{ ...chart, values: ['B2:B3'] }, /has 2 cells/], [{ ...chart, values: ['A2:A4'] }, /is no number/], [{ ...chart, names: 'A2:B4' }, /more than one column/], [{ ...chart, names: 'A2:A9', values: ['B2:B9'] }, /below the last row/], [{ ...chart, kind: 'pie' }, /a-pie-shows-one-row-only/]] as const) {
    assert.match(await l.failed(asha, job, 'docs.excel', { name: 'x', sheets: [{ name: 'S', rows, charts: [bad] }] }), why)
  }
})

test('slides: a picture or a chart beside the points, or alone; two things on one slide are refused', { skip }, async () => {
  const job = await l.begin(asha, [await l.put(asha, 'house.jpg', await photo())])
  const s = { title: 'S', points: ['One point'], table: null, notes: '' }
  const spent = { kind: 'bar', title: 'Spent in lakh', names: ['Civil', 'Steel & rods'], rows: [{ name: 'Spent', values: [80, 70.5] }] }
  const r = await l.done<Made>(asha, job, 'docs.slides', { name: 'Deck', title: 'Deck', slides: [{ ...s, picture: { file: 'f1', caption: 'घर, the house' } }, { ...s, title: 'C', chart: spent }, { ...s, title: 'P', points: [], chart: { ...spent, kind: 'pie' } }] })
  assert.match(r.holds, /1 picture, 2 charts/)
  assert.deepEqual(r.faults, [])
  const p = await unpack(await l.bytesOf(job, r.file))
  assert.ok(Object.entries(p).some(([n]) => /^ppt\/media\/.*\.jpe?g$/.test(n)))
  const [x, y] = /<p:pic>[^]*?<a:ext cx="(\d+)" cy="(\d+)"/.exec(text(p, 'ppt/slides/slide2.xml'))!.slice(1).map(Number)
  assert.equal((x! / y!).toFixed(2), '1.33')
  const charts = Object.keys(p).filter((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n)).map((n) => text(p, n))
  assert.ok(charts.some((c) => c.includes('<c:barDir val="bar"/>') && c.includes('70.5')) && charts.some((c) => c.includes('pieChart')))
  const table = [['a', 'b'], ['c', 'd']]
  assert.match(await l.failed(asha, job, 'docs.slides', { name: 'x', title: 'x', slides: [{ ...s, table, chart: spent }] }), /one table, one picture or one chart/)
  assert.match(await l.failed(asha, job, 'docs.slides', { name: 'x', title: 'x', slides: [{ ...s, chart: { ...spent, names: ['a'] } }] }), /one value for each name/)
})
