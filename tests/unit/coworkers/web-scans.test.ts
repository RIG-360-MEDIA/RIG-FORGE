// Offices put orders and charters on the web as pictures of paper. They are read, they say that they were, and a long one is read on.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { NO_TEXT, SCANNED } from '../../../lib/coworkers/file-parts'
import type { Office } from '../../../lib/coworkers/office'
import type { PageReader } from '../../../lib/coworkers/scans'
import type { ToolContext } from '../../../lib/coworkers/tools'
import { WebScans } from '../../../lib/coworkers/web-scans'

const ctx = (ms = 30_000): ToolContext => ({ orgId: 'o', userId: 'u', projectId: null, coworkerId: 'w03', jobId: 'j', actionId: 'a1', idempotencyKey: 'k', signal: AbortSignal.timeout(ms) })
const BYTES = Buffer.from('%PDF-1.7 the charter')
const pdf = (pages: number, words: Record<number, string> = {}): string => Array.from({ length: pages }, (_, i) => `[page ${i + 1}]\n${words[i + 1] ?? NO_TEXT}`).join('\n\n')
const office = (log: number[] = [], is = 'picture'): Pick<Office, 'open'> => ({ open: (async (a: { page: number }) => { log.push(a.page); return { ok: true, value: { is, type: 'png', bytes: new Uint8Array([a.page]) } } }) as never })
const reader = (log: number[] = [], why?: string): PageReader => ({ read: async (_c, _k, p) => { log.push(p.bytes[0]!); return why ? { ok: false, why } : { ok: true, text: `Line of page ${p.bytes[0]}: 15 working days` } } })

test('scanned pages of a public PDF are read into their places and say that they come from a scan', async () => {
  const r = await new WebScans({ office: office(), reader: reader() }).read(BYTES, { text: pdf(3, { 2: 'Printed words' }), notes: ['2 of 3 pages hold no text, only pictures.'] }, ctx())
  assert.equal(r.text, `[page 1]\n${SCANNED}\nLine of page 1: 15 working days\n\n[page 2]\nPrinted words\n\n[page 3]\n${SCANNED}\nLine of page 3: 15 working days`)
  assert.equal(r.notes.length, 1)
  assert.match(r.notes[0]!, /1, 3[^]*read from a scan/)
})

test('a long scan is read a part at a time: it says which pages wait, and opening it again reads on without paying twice', async () => {
  const seen: number[] = []
  const scans = new WebScans({ office: office(), reader: reader(seen), most: 4 })
  const page = { text: pdf(10), notes: [] }
  const first = await scans.read(BYTES, page, ctx())
  assert.match(first.notes.at(-1)!, /5[^]*10 not read[^]*Open the same address again[^]*may stand there/)
  const second = await scans.read(BYTES, page, ctx())
  assert.deepEqual(seen.sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8])
  assert.ok([1, 4, 5, 8].every((n) => second.text.includes(`Line of page ${n}: 15`)) && !second.text.includes('Line of page 9:'))
  const third = await scans.read(BYTES, page, ctx())
  assert.ok(!third.text.includes(NO_TEXT) && !third.notes.some((n) => /not read/.test(n)))
  const alone = await scans.read(BYTES, page)
  assert.deepEqual([alone.text === third.text, seen.length], [true, 10], 'a second look without a job asks nobody and sees the same')
})

test('no job, no model, a model that is away, a box that breaks: the page still opens and says what is missing', async () => {
  const page = { text: pdf(2, { 2: 'Printed words' }), notes: [] }
  const none = await new WebScans({ office: office(), reader: { read: async () => assert.fail() } }).read(BYTES, page)
  assert.deepEqual([none.text, /Page 1 not read/.test(none.notes[0]!)], [page.text, true])
  const away = await new WebScans({ office: office(), reader: reader([], 'model-away') }).read(BYTES, page, ctx())
  assert.match(away.notes[0]!, /Page 1 not read: they are scans, and the model that reads pictures is not running now/)
  const broken = await new WebScans({ office: { open: async () => ({ ok: false, why: 'box-busy' }) as never }, reader: reader() }).read(BYTES, page, ctx())
  assert.deepEqual([broken.text, broken.notes.length], [page.text, 1])
  const plain = { text: pdf(1, { 1: 'Printed words' }), notes: ['A note'] }
  assert.equal(await new WebScans({ office: { open: async () => assert.fail() }, reader: reader() }).read(BYTES, plain, ctx()), plain, 'a PDF with words is left alone')
})

test('when the time is over, no new page is begun and what was read stays', async () => {
  let at = 0
  const slow: PageReader = { read: async (_c, _k, p) => { at += 60_000; return { ok: true, text: `Line of page ${p.bytes[0]}` } } }
  const r = await new WebScans({ office: office(), reader: slow, now: () => at }).read(BYTES, { text: pdf(9), notes: [] }, ctx())
  assert.ok(r.text.includes('Line of page 1') && r.text.includes(NO_TEXT))
  assert.match(r.notes.at(-1)!, /not read yet/)
})
