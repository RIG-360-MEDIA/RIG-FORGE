// Comments and tracked changes of a Word file: listed with who, when, old and new; accepted, refused, answered. The rest of
// the file stays letter by letter.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import mammoth from 'mammoth'

import type { OfficeWork } from '../../../lib/coworkers/office'
import { differing, para, run, tenderForm, unpack, wordFile } from '../../coworkers-lab/office-made'
import { contract, LAST, put, struck, TOP } from '../../coworkers-lab/remarks-made'
import { realOffice } from '../../integration/coworkers/files-lab'

const office = realOffice()
interface Remarks { changes: Array<{ id: string; who: string; when: string; place: string; what: string; was: string; now: string }>; comments: Array<{ id: string; who: string; place: string; on: string; text: string; answers: Array<{ who: string; when: string; text: string }>; done: boolean }>; notes: string[] }
interface Settled { bytes: Uint8Array; changed: Array<{ place: string; was: string; now: string }>; open: number; notes: string[] }
const ok = async (w: OfficeWork): Promise<Record<string, unknown>> => { const a = await office.open(w); assert.ok(a.ok, JSON.stringify(a)); return a.value }
const see = async (bytes: Uint8Array): Promise<Remarks> => await ok({ do: 'remarks', bytes }) as unknown as Remarks
type What = Extract<OfficeWork, { do: 'settle' }>['what']
const NONE: What = { accept: [], refuse: [], answers: [], remove: [], at: '2026-12-24T08:00:00Z' }
const settle = async (bytes: Uint8Array, what: Partial<What>): Promise<Settled> => await ok({ do: 'settle', bytes, what: { ...NONE, ...what } }) as unknown as Settled
const why = async (bytes: Uint8Array, what: Partial<What>): Promise<string> => { const a = await office.open({ do: 'settle', bytes, what: { ...NONE, ...what } }); return a.ok ? 'done' : a.why }
const xml = async (bytes: Uint8Array, name = 'word/document.xml'): Promise<string> => (await unpack(bytes))[name]!.toString('utf8')
/** Another reader than ours. */
const words = async (bytes: Uint8Array): Promise<string> => (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value.replace(/\n+/g, '\n').trim()

test('the list: what belongs together is one change, with who, when, place, old and new words', async () => {
  const r = await see(await contract())
  assert.deepEqual(r.changes.map((c) => [c.id, c.who, c.place, c.what, c.was, c.now]), [
    ['k1', 'Ravi', 'p2', 'replaced', '30', '45'],
    ['k2', 'Meera', 'p3', 'put in', '', 'सुरक्षा राशि 5% होगी।'],
    ['k3', 'Ravi', 'p4', 'taken out', 'The contractor pays all taxes.', ''],
    ['k4', 'Meera', 'p5', 'only the look', '', 'Work starts in January.'],
    ['k5', 'Ravi', 'p6 to p7', 'moved', 'Disputes go to arbitration.', ''],
    ['k6', 'Meera', 't1.r2.c1', 'row put in', '', 'Plaster | 310'],
    ['k7', 'Meera', 'p8', 'put in', '', 'office'],
    ['k8', 'Ravi', 'p8', 'taken out', 'and store', ''],
  ])
  assert.equal(r.changes[0]!.when, '2026-12-20T10:00:00Z')
  assert.deepEqual(r.comments.map((c) => [c.id, c.who, c.place, c.on, c.text, c.answers.map((a) => [a.who, a.text]), c.done]), [
    ['c1', 'Asha', 'p2', '45', 'Is 45 days fine for us?', [['Ravi', 'Client insists.']], false], ['c2', 'Asha', 'p9', '', 'Who signs?', [], false],
  ])
  assert.deepEqual([(await see(await tenderForm())).changes, (await see(await tenderForm())).comments], [[], []])
})

test('accept all and refuse all give the two texts Word would give; no mark is left, and what nobody touched is the same', async () => {
  const f = await contract()
  const yes = await settle(f, { accept: ['all'] })
  assert.equal(await words(yes.bytes), 'Contract for works\nPayment within 45 days.\nसुरक्षा राशि 5% होगी।\nWork starts in January.\n Notices go by email.\nItem\nRate\nPlaster\n310\nLaw of India. Disputes go to arbitration.\nSite office is given.\nSigned in two copies.'.replace('\n Notices', '\n Notices'))
  const no = await settle(f, { refuse: ['all'] })
  assert.equal(await words(no.bytes), 'Contract for works\nPayment within 30 days.\nThe contractor pays all taxes.\nWork starts in January.\nDisputes go to arbitration. Notices go by email.\nItem\nRate\nLaw of India. \nSite is given.\nSigned in two copies.')
  for (const r of [yes, no]) {
    const t = await xml(r.bytes)
    assert.doesNotMatch(t, /<w:(ins|del|moveFrom|moveTo|rPrChange|delText|move\w+Range\w+)\b/)
    assert.ok(t.includes(TOP) && t.includes('Signed in two copies.'))
    assert.deepEqual(await differing(f, r.bytes), ['word/document.xml'])
    assert.equal(r.open, 0)
    assert.equal((await see(r.bytes)).changes.length, 0)
  }
  assert.match(await xml(yes.bytes), /<w:rPr><w:b\/><\/w:rPr><w:t>Work starts/)
  assert.match(await xml(no.bytes), /<w:rPr><w:i\/><\/w:rPr><w:t>Work starts/)
  // Struck words come back with the look they had, and a struck line with its own setting.
  assert.match(await xml(no.bytes), /<w:rPr><w:b\/><\/w:rPr><w:t xml:space="preserve">30<\/w:t>/)
  assert.match(await xml(no.bytes), /<w:spacing w:after="99"\/><\/w:pPr><w:r><w:rPr><w:b\/><\/w:rPr><w:t xml:space="preserve">The contractor pays/)
})

test('one by one: only the named change goes, all others stay as they were, letter by letter', async () => {
  const f = await contract()
  const was = await xml(f)
  const one = await settle(f, { accept: ['k1'], refuse: ['K6'] })
  const now = await xml(one.bytes)
  assert.equal(one.open, 6)
  assert.deepEqual(one.changed, [{ place: 'p2', was: 'open change k1 by Ravi: "30" becomes "45"', now: 'accepted' }, { place: 't1.r2.c1', was: 'open change k6 by Meera: nothing becomes "Plaster | 310"', now: 'refused' }])
  const first = '<w:del w:id="1"'
  assert.ok(now.startsWith(was.slice(0, was.indexOf(first))), 'in front of the change nothing moved')
  const after = was.slice(was.indexOf('<w:commentRangeEnd w:id="0"/>'), was.indexOf('<w:tr>', was.indexOf('Rate')))
  assert.ok(now.includes(after), 'between the two changes nothing moved')
  assert.ok(!now.includes('Plaster'))
  assert.deepEqual((await see(one.bytes)).changes.map((c) => c.now || c.was), ['सुरक्षा राशि 5% होगी।', 'The contractor pays all taxes.', 'Work starts in January.', 'Disputes go to arbitration.', 'office', 'and store'])
  // What Meera put in is taken; what Ravi struck in it stays open, and the other way round.
  assert.match(await xml((await settle(f, { accept: ['k7'] })).bytes), /Site <\/w:t><\/w:r><w:r[^>]*><w:t xml:space="preserve">office <\/w:t><\/w:r><w:del /)
  assert.match(await xml((await settle(f, { refuse: ['k8'] })).bytes), /<w:ins w:id="15"[^>]*><w:r[^>]*><w:t xml:space="preserve">office <\/w:t><\/w:r><w:r><w:t xml:space="preserve">and store <\/w:t><\/w:r><\/w:ins>/)
  assert.equal((await settle(f, { accept: ['all'], refuse: ['k2'] })).changed.find((c) => c.now === 'refused')!.place, 'p3')
})

test('when only the end of a line goes, its words run on into the next line, with the look of the line that stays', async () => {
  const end = '<w:rPr><w:del w:id="5" w:author="A" w:date="2026-12-20T10:00:00Z"/></w:rPr>'
  const f = await wordFile({ body: para(run('First'), `<w:jc w:val="right"/>${end}`) + para(run(' second'), end) + para(run(' third'), '<w:jc w:val="center"/>') + para(run('Rest')) })
  const yes = await settle(f, { accept: ['all'] })
  assert.equal(await words(yes.bytes), 'First second third\nRest')
  assert.match(await xml(yes.bytes), /<w:body><w:p [^>]*><w:pPr><w:jc w:val="center"\/><\/w:pPr><w:r/)
  assert.equal(await words((await settle(f, { refuse: ['all'] })).bytes), 'First\n second\n third\nRest')
  // The last line of a cell cannot run on; a whole new table goes when it is refused.
  const row = (id: number): string => `<w:tr><w:trPr><w:ins w:id="${id}" w:author="A"/></w:trPr><w:tc><w:tcPr/>${para(put('A', id + 50, run('x')))}</w:tc></w:tr>`
  const t = await wordFile({ body: para(run('Before')) + `<w:tbl><w:tblPr/>${row(1)}${row(2)}</w:tbl>` + para(run('After')) })
  assert.doesNotMatch(await xml((await settle(t, { refuse: ['all'] })).bytes), /<w:tbl>/)
  const c = await wordFile({ body: `<w:tbl><w:tblPr/><w:tr><w:tc><w:tcPr/>${para(struck('A', 1, 'gone'), end)}</w:tc></w:tr></w:tbl>${para(run('After'))}` })
  assert.match(await xml((await settle(c, { accept: ['all'] })).bytes), /<w:tcPr\/><w:p [^>]*><\/w:p><\/w:tc>/)
})

test('an answer joins the thread, marks and all; done is done; a comment taken out leaves nothing behind', async () => {
  const f = await contract()
  const r = await settle(f, { answers: [{ comment: 'c1', text: 'Yes, 45 दिन ठीक है।\nWe agree.', close: true }, { comment: 'c2', text: null, close: true }] })
  assert.deepEqual((await differing(f, r.bytes)).sort(), ['word/comments.xml', 'word/commentsExtended.xml', 'word/document.xml'])
  const marks = [...(await unpack(r.bytes))['word/comments.xml']!.toString('utf8').matchAll(/paraId="([^"]*)"/g)].map((m) => m[1]!)
  assert.ok(marks.every((m) => /^[0-9A-F]{8}$/.test(m)), marks.join())
  assert.equal(new Set(marks).size, marks.length, 'every paragraph has a mark of its own')
  const s = await see(r.bytes)
  assert.deepEqual(s.comments[0]!.answers.map((a) => [a.who, a.when, a.text]), [['Ravi', '2026-12-21T09:30:00Z', 'Client insists.'], ['Forge coworker', '2026-12-24T08:00:00Z', 'Yes, 45 दिन ठीक है। We agree.']])
  assert.deepEqual(s.comments.map((c) => c.done), [true, true])
  assert.equal(s.changes.length, 8, 'the changes are still open')
  assert.match(await xml(r.bytes), /<w:commentRangeStart w:id="0"\/><w:commentRangeStart w:id="3"\/>/)
  assert.match(await xml(r.bytes), /<w:commentReference w:id="0"\/><\/w:r><w:commentRangeEnd w:id="3"\/><w:r><w:commentReference w:id="3"\/><\/w:r>/)
  assert.equal((await xml(r.bytes)).replace(/<w:commentRange(?:Start|End) w:id="3"\/>|<w:r><w:commentReference w:id="3"\/><\/w:r>/g, ''), await xml(f))

  // An older file without the part that keeps threads gets one.
  const old = await settle(await contract({ extended: false }), { answers: [{ comment: 'c1', text: 'Fine.', close: false }] })
  assert.deepEqual((await see(old.bytes)).comments.find((c) => c.id === 'c1')!.answers.map((a) => a.text), ['Fine.'])
  assert.match(await xml(old.bytes, '[Content_Types].xml'), /commentsExtended\+xml/)
  assert.match(await xml(old.bytes, 'word/_rels/document.xml.rels'), /2011\/relationships\/commentsExtended/)

  const out = await settle(f, { remove: ['c1'] })
  assert.deepEqual((await see(out.bytes)).comments.map((c) => c.text), ['Who signs?'])
  assert.doesNotMatch(await xml(out.bytes), /w:id="0"/)
  assert.doesNotMatch(await xml(out.bytes, 'word/commentsExtended.xml'), /0A00000[12]/)
  assert.ok((await xml(out.bytes)).includes(LAST.slice(0, 40)))
})

test('names that are not there, both ways at once and nothing to do are refused', async () => {
  const f = await contract()
  assert.equal(await why(f, { accept: ['k99'] }), 'no-such-change: k99')
  assert.equal(await why(f, { accept: ['k1'], refuse: ['k1'] }), 'accepted-and-refused: k1')
  assert.equal(await why(f, { answers: [{ comment: 'c9', text: 'x', close: false }] }), 'no-such-comment: c9')
  assert.equal(await why(f, { answers: [{ comment: 'c1', text: 'x', close: false }], remove: ['c1'] }), 'two-changes-at-one-place: c1')
  assert.equal(await why(await tenderForm(), { accept: ['all'] }), 'no-tracked-changes-in-this-file')
})
