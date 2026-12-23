import assert from 'node:assert/strict'
import { test } from 'node:test'

import { partEnd } from '@/lib/coworkers/words'
import { asksAll, Coverage, saysAll, type Thing } from '@/lib/coworkers/coverage'

const file = (n: number): Thing => ({ id: `f${n}`, name: `file ${n}.pdf` })
const files = (n: number): Thing[] => Array.from({ length: n }, (_, i) => file(i + 1))

test('who asks for everything to be read', () => {
  for (const s of ['Read all the files in this folder', 'Please check every drawing.', 'Summarise each of these emails', 'Compare both documents', 'go through the whole tender', 'सभी फ़ाइलें पढ़ो', 'पूरा टेंडर पढ़कर बताओ', 'saari files padh kar batao', 'Take the dates from all PDFs, note them in a table']) assert.ok(asksAll([s]), s)
  for (const s of ['Send this to all of them', 'What is the deadline?', 'Read the first page', 'Find all emails from Rao', 'Write a letter. Thank you for everything', 'सबको भेज दो']) assert.ok(!asksAll([s]), s)
})

test('who says that everything was read', () => {
  for (const s of ['I read all 40 files.', 'I have gone through every drawing.', 'Based on all the documents, the fee is 5.', 'मैंने सभी फ़ाइलें पढ़ ली हैं।', 'Maine saari files padh li hain']) assert.ok(saysAll(s), s)
  for (const s of ['I could not read all files.', 'I read only three of them.', 'All dates are in the table.', 'I did not open every file.']) assert.ok(!saysAll(s), s)
})

test('40 files listed, 12 opened, one of them in part: the count is exact', () => {
  const c = new Coverage()
  c.take({ listed: files(40) }, 't1c0')
  for (let i = 1; i <= 11; i++) c.take({ opened: [{ ...file(i), span: { from: 0, to: 900, of: 900 } }] }, `t${i + 1}c0`)
  c.take({ opened: [{ ...file(12), span: { from: 0, to: 11_000, of: 90_000 } }] }, 't20c0')
  assert.match(c.line(true)!, /^Forge's count: read 11 of 40 files in full\. Only in part: file 12\.pdf\. Not opened: file 13\.pdf, .*file 20\.pdf and 20 more\.$/)
  assert.equal(c.line(false), null, 'nobody asked for all of them')
  for (let i = 12; i <= 40; i++) c.take({ opened: [{ ...file(i), span: { from: 0, to: 90_000, of: 90_000 } }] }, 'x')
  assert.equal(c.line(true), "Forge's count: read all 40 files.")
})

test('read in parts: only without a hole it counts as whole', () => {
  const part = (from: number, to: number) => ({ opened: [{ ...file(1), span: { from, to, of: 30_000 } }] })
  const c = new Coverage()
  c.give([file(1)])
  assert.match(c.line(false)!, /Not opened: file 1\.pdf/)
  c.take(part(0, 10_000), 't1c0')
  c.take(part(20_000, 30_000), 't2c0')
  assert.match(c.line(false)!, /read 0 of 1 file in full\. Only in part: file 1\.pdf/)
  c.take(part(10_000, 20_000), 't3c0')
  assert.equal(c.line(false), null)
})

test('what the model was not shown does not count, until it reads on in that step', () => {
  const c = new Coverage()
  c.give([file(1)])
  // 15,000 characters came back, the last 3,100 were cut off.
  c.take({ opened: [{ ...file(1), span: { from: 0, to: 15_000, of: 15_000 } }] }, 't1c0', { size: 15_100, to: 12_000 })
  assert.match(c.line(false)!, /Only in part/)
  c.readOn('t1c0', 12_000, 15_100, 15_100)
  assert.equal(c.line(false), null)
})

test('used without being read is fine; a file from the PC is one file under both names; more than listed is said', () => {
  const c = new Coverage()
  c.give([{ id: 'f1', name: 'letterhead.docx' }, { id: 'f2', name: 'logo.png' }])
  c.use({ letterhead: 'f1', blocks: [{ picture: 'F2' }] })
  assert.equal(c.line(false), null)
  const pc = new Coverage()
  pc.take({ listed: [{ id: 'C:\\Work\\a.pdf', name: 'a.pdf' }, { id: 'C:\\Work\\b.pdf', name: 'b.pdf' }], more: true }, 't1c0')
  pc.take({ same: [['C:\\Work\\a.pdf', 'f1']] }, 't2c0')
  pc.take({ opened: [{ id: 'f1', name: 'a.pdf', span: { from: 0, to: 10, of: 10 } }] }, 't3c0')
  assert.equal(pc.line(true), "Forge's count: read 1 of 2 files in full. Not opened: b.pdf. There are more than the list showed.")
  // The other way round: opened under its number before the place on the PC was known.
  const late = new Coverage()
  late.take({ opened: [{ id: 'f1', name: 'a.pdf' }] }, 't1c0')
  late.take({ listed: [{ id: 'C:\\Work\\a.pdf', name: 'a.pdf' }], same: [['C:\\Work\\a.pdf', 'f1']] }, 't2c0')
  assert.equal(late.gap(true).whole, 1)
})

test('addresses are the same page with or without the last stroke; what a helper opened is handed on with how far', () => {
  const c = new Coverage()
  c.give([{ id: 'https://a.example/x/', name: 'https://a.example/x/', kind: 'page' }])
  c.take({ opened: [{ id: 'http://A.example/x', name: 'X', kind: 'page', span: { from: 0, to: 500, of: 9000 } }] }, 't1c0')
  assert.match(c.line(false)!, /read 0 of 1 page in full\. Only in part/)
  assert.deepEqual(c.opened(), [{ id: 'https://a.example/x/', name: 'https://a.example/x/', kind: 'page', span: { from: 0, to: 500, of: 9000 } }])
  const head = new Coverage()
  head.give([file(1), file(2)])
  const helper = new Coverage()
  helper.take({ opened: [{ ...file(1), span: { from: 0, to: 9, of: 9 } }, { ...file(2), span: { from: 0, to: 900, of: 9000 } }] }, 't1c0')
  head.take({ opened: helper.opened() }, 't1h0')
  assert.equal(head.line(false), "Forge's count: read 1 of 2 files in full. Only in part: file 2.pdf.")
  head.give([file(3)])
  const user = new Coverage()
  user.give([file(3)])
  user.use({ letterhead: 'f3' })
  head.take({ opened: user.opened(), used: user.usedOnly() }, 't2h0')
  assert.doesNotMatch(head.line(false)!, /file 3/)
  const page = new Coverage()
  page.give([{ id: 'https://a.example/x', name: 'x', kind: 'page' }])
  page.use({ text: 'Please see https://a.example/x for this.' })
  assert.equal(page.line(false), null, 'it was sent on, as asked')
})

test('a part of a long text ends after a line, else after a word, never inside one', () => {
  const t = 'setback 30 m '.repeat(100)
  let from = 0
  const parts: string[] = []
  while (from < t.length) { const to = partEnd(t, from, 100); assert.ok(to > from && to - from <= 100); parts.push(t.slice(from, to)); from = to }
  assert.equal(parts.join(''), t)
  for (const p of parts.slice(0, -1)) assert.match(p, /\s$/)
  assert.equal(partEnd('a\nbb cc dd', 0, 8), 8, 'a line that ends far too early is not used')
  assert.equal(partEnd('aaa bb\ncc dd ee', 0, 12), 10)
  assert.equal(partEnd('x'.repeat(50), 0, 20), 20, 'one long word is cut all the same')
  assert.equal(partEnd('short', 0, 20), 5)
})
