// What a made file tells: where its facts come from (a list the program writes), and whether it is work at all or only the
// file the person gave. Through the tool and the gate.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { KeptPages } from '../../../lib/coworkers/kept'
import { fileTools } from '../../../lib/coworkers/tools-files'
import { letterhead, unpack } from '../../coworkers-lab/office-made'
import { asha, filesLab, type FilesLab } from './files-lab'
import { skip } from './harness'

let l: FilesLab
const NOW = Date.parse('2026-12-24T08:00:00Z')
before(async () => { if (!skip) l = await filesLab((db, office) => fileTools({ db, office, now: () => NOW })) })
after(async () => { if (!skip) await l.t.close() })
interface Made { file: string; holds: string; faults: string[] }
const read = async (job: string, file: string): Promise<string> => (await l.done<{ text: string }>(asha, job, 'files.read', { file, from: 0 })).text
const page = async (job: string, address: string, title: string): Promise<string> => (await new KeptPages({ db: l.t.db, now: () => NOW }).keep({ ...asha, jobId: job }, address, { address, title, text: `${title} says much. `.repeat(20), links: [], notes: [], kind: 'page' }))!.page
const [ONE, TWO] = ['https://example.org/rules/fire', 'https://example.org/steel?month=12']
const doc = (blocks: unknown[]): Record<string, unknown> => ({ name: 'Report', title: 'Report', letterhead: null, blocks })
const text = (t: string): unknown => ({ kind: 'text', text: t })

test('a report with marks carries its sources with address and day, in Word, PDF, Excel, slides and on the letterhead', { skip }, async () => {
  const job = await l.begin(asha, [await l.put(asha, 'Letterhead.docx', await letterhead())])
  assert.deepEqual([await page(job, ONE, 'Fire rules [new] తెలుగు'), await page(job, TWO, 'Steel')], ['P1', 'P2'])
  const words = [text('Doors open outwards [P1]. Steel costs 52,000 a ton [P1, P2].')]
  const w = await l.done<Made>(asha, job, 'docs.word', doc(words))
  assert.deepEqual(w.faults, [])
  assert.match(await read(job, w.file), /## Sources\n+- \[P1\] Fire rules new తెలుగు, read on [^\n]*24[^\n]*: https:\/\/example\.org\/rules\/fire\n+- \[P2\] Steel, read on [^\n]*: https:\/\/example\.org\/steel\?month=12/)
  // Letters that the PDF font does not have must not stop the file.
  const p = await l.done<Made>(asha, job, 'docs.pdf', doc(words))
  const inPdf = (await read(job, p.file)).replace(/\s+/g, '')
  assert.ok(inPdf.includes('Sources') && inPdf.includes(ONE) && inPdf.includes(TWO))
  const x = await l.done<Made>(asha, job, 'docs.excel', { name: 'Prices', sheets: [{ name: 'Sources', rows: [['Item', 'From'], ['Steel', '[P2]']] }] })
  assert.match(await read(job, x.file), /Sources of Forge[^]*P2[^]*month=12/)
  const s = await l.done<Made>(asha, job, 'docs.slides', { name: 'Deck', title: 'Deck', slides: [{ title: 'Doors', points: ['Outwards [P1]'], table: null, notes: '' }] })
  assert.match(await read(job, s.file), /\[slide 3\][^]*Sources[^]*rules\/fire/)
  const c = await l.done<Made>(asha, job, 'docs.letter', { file: 'f1', name: 'Letter', blocks: words, after: null, values: [{ blank: 'date', value: 'today' }, { blank: 'receiver', value: 'you' }] })
  assert.match(await read(job, c.file), /Sources[^]*rules\/fire[^]*month=12/)
  const d = await l.done<Made>(asha, job, 'docs.change', { file: w.file, name: 'Report 2', changes: [{ do: 'words', was: 'a ton', now: 'a ton, up 2% [P2]', place: null, all: false }] })
  assert.match(d.faults.join('\n'), /name \[P2\][^\n]*month=12/)
})

test('a good list of the coworker stays alone; a bad one gets the right one below; a page never read is named', { skip }, async () => {
  const job = await l.begin(asha, [])
  await page(job, ONE, 'Fire rules')
  const good = await l.done<Made>(asha, job, 'docs.word', doc([text('Outwards [P1].'), { kind: 'heading', level: 1, text: '5. References:' }, { kind: 'list', numbered: true, items: [`Fire rules, ${ONE}`] }]))
  assert.equal((await read(job, good.file)).split(ONE).length, 2)
  assert.deepEqual(good.faults, [])
  const bad = await l.done<Made>(asha, job, 'docs.word', doc([text('Outwards [P1], says [P7].'), { kind: 'heading', level: 1, text: 'Sources' }, { kind: 'list', numbered: true, items: ['Fire rules, https://example.org/wrong'] }]))
  assert.ok((await read(job, bad.file)).includes(ONE))
  assert.match(bad.faults.join('\n'), /\[P7\]: no page with this name[^]*Take yours out/)
  // No page was read in this job: then [P1] is a mark of the person's own, such as a plot.
  const other = await l.begin(asha, [])
  const plot = await l.done<Made>(asha, other, 'docs.word', doc([text('Plot [P1] is sold.')]))
  assert.deepEqual(plot.faults, [])
  assert.ok(!(await read(other, plot.file)).includes('Sources'))
})

test('the file that was given, or its words once more, does not count as made; the same words in another kind do', { skip }, async () => {
  const job = await l.begin(asha, [])
  const first = await l.done<Made>(asha, job, 'docs.word', doc([{ kind: 'heading', level: 1, text: 'Offer' }, text('हम यह काम 45 दिन में करेंगे। We build in 45 days.')]))
  const given = await l.bytesOf(job, first.file)
  const next = await l.begin(asha, [await l.put(asha, 'Offer.docx', given), await l.put(asha, 'plain.txt', 'x')])
  await l.done(asha, next, 'files.read', { file: 'f1', from: 0 })
  const same = doc([{ kind: 'heading', level: 1, text: 'Offer' }, text('हम यह काम 45 दिन में करेंगे।  We build in 45 days.')])
  const copy = await l.done<Made>(asha, next, 'docs.word', { ...same, name: 'Better offer' })
  assert.match(copy.faults[0]!, /word for word what f1 says/)
  const check = async (file: string): Promise<{ right: boolean; wrong: string[] }> => l.done(asha, next, 'files.check', { checks: [{ is: 'there', file }] })
  assert.match((await check('Better offer')).wrong.join(), /nothing was made/)
  assert.match((await check('f1')).wrong.join(), /given by the person, not made/)
  const pdf = await l.done<Made>(asha, next, 'docs.pdf', same)
  assert.deepEqual([pdf.faults, (await check(pdf.file)).right], [[], true])
  const [said] = await l.t.q<{ text: string }>(`SELECT "text" FROM "CoworkerFile" WHERE "jobId" = $1 AND "name" = 'Offer.docx'`, next)
  const typed = await l.begin(asha, [await l.put(asha, 'Typed.txt', said!.text)])
  await l.done(asha, typed, 'files.read', { file: 'f1', from: 0 })
  assert.deepEqual((await l.done<Made>(asha, typed, 'docs.word', same)).faults, [], 'typed words made into a Word file is work')
  const better = await l.done<Made>(asha, next, 'docs.word', { ...doc([{ kind: 'heading', level: 1, text: 'Offer' }, text('We build in 40 days.')]), name: 'Better offer' })
  assert.deepEqual([better.faults, (await check('Better offer')).right], [[], true])
  assert.ok((await unpack(await l.bytesOf(next, better.file)))['word/document.xml'])
})
