// The answer in separate fields, for a screen that lays it out itself.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseReply } from '../../../lib/rag/forge-door/reply'
import { keptView, viewFrom, viewOf } from '../../../lib/rag/forge-door/view'
import { reply, source } from './fake-door'

const read = (more: Record<string, unknown> = {}) => parseReply(reply(more))!

test('text, warnings, note and place come apart, and each page once with its words and its link', () => {
  const same = { text: 'And 2 m at the side.', words: 'side 2.00 m', unclear: false, source: source(), based_on: [] }
  const view = viewOf(read({ warnings: ['A later change exists.'], parts: [...(reply().parts as unknown[]), same] }))
  assert.equal(view.status, 'answered')
  assert.equal(view.text, 'Leave 3 m open in front.')
  assert.deepEqual(view.warnings, ['A later change exists.'])
  assert.equal(view.note, 'Open the page before you rely on a figure.')
  assert.deepEqual(view.place, { number: 5, name: 'Dehradun' })
  assert.deepEqual(view.sources, [{
    number: 1, origin: 'law', paper: 'Building Rules', dated: '2021-05-01', page: 12, clause: '4.2',
    words: ['front set back 3.00 m', 'side 2.00 m'], link: '/api/forge-door/page?origin=law&piece=41&page=12',
  }])
})

test('a worked-out figure shows the pages its numbers come from, not itself', () => {
  const sum = { text: '6 m', words: '3 + 3', unclear: false, source: source({ origin: 'sum', piece: null }), based_on: [source(), source({ piece: 42, page: 13 })] }
  assert.deepEqual(viewOf(read({ parts: [sum] })).sources.map((s) => s.page), [12, 13])
})

test('pictures carry their small picture and the file; files found by their words carry a link', () => {
  const pictures = [{ picture: 9, name: 'IMG_0042.jpg', folder: 'A / Site visit', day: '2024-01-02', file: { server: 'nas', path: '/A/IMG (1).jpg' } }]
  const view = viewOf(read({ status: 'pictures', parts: [], pictures, closest: [source({ origin: 'office', piece: 77, paper: 'Report.pdf' }), source({ origin: 'office', piece: 78, paper: 'Report.pdf' })] }))
  assert.deepEqual(view.pictures, [{ title: 'A / Site visit (2024-01-02)', name: 'IMG_0042.jpg', day: '2024-01-02', picture: '/api/forge-door/picture?picture=9', file: '/api/nas/download?server=nas&path=%2FA%2FIMG%20%281%29.jpg&inline=1' }])
  assert.deepEqual(view.files.map((f) => f.name), ['Report.pdf'])
})

test('when nothing is proven, the nearest pages go along to be looked at; with an answer they do not', () => {
  const closest = [source({ paper: 'Building Rules', piece: 50, page: 46 }), source({ origin: 'sum', piece: null })]
  assert.deepEqual(viewOf(read({ status: 'not_found', parts: [], closest })).closest.map((s) => [s.page, s.link]), [[46, '/api/forge-door/page?origin=law&piece=50&page=46']])
  assert.deepEqual(viewOf(read({ closest })).closest, [])
  const old = JSON.parse(JSON.stringify(viewOf(read()))) as { closest?: unknown }
  delete old.closest // an answer that was stored before the field existed
  assert.deepEqual(viewFrom([{ result: { view: old } }])!.closest, [])
})

test("somebody's own mail and calendar lines are not kept, their number is", () => {
  const facts = [
    { from: 'mail', title: 'Mail', total: 2, rows: [{ text: 'a private line', link: '/dashboard/mail' }], at: '2026-12-26T10:00:00Z' },
    { from: 'tasks', title: 'Tasks', total: 1, rows: [{ text: 'Draw the plan', link: '/dashboard/tasks' }], at: '2026-12-26T10:00:00Z' },
  ]
  const view = viewOf(read({ facts }))
  assert.equal(view.facts[0]!.rows.length, 1)
  const kept = keptView(view)
  assert.deepEqual(kept.facts.map((f) => [f.from, f.total, f.rows.length, f.kept]), [['mail', 2, 0, false], ['tasks', 1, 1, true]])
  assert.ok(!JSON.stringify(kept).includes('a private line'))
  assert.equal(view.facts[0]!.rows.length, 1, 'the one that is shown is not changed')
})

test('a stored view comes back; anything else gives nothing', () => {
  const view = keptView(viewOf(read()))
  assert.deepEqual(viewFrom([{ name: 'x', result: { passages: 1, view: JSON.parse(JSON.stringify(view)) } }]), view)
  for (const bad of [null, undefined, 'x', [], [null], [{ result: null }], [{ result: { view: { text: 5 } } }], [{ result: { passages: 1 } }]]) assert.equal(viewFrom(bad), null)
})

test('a link that is not a page of this app is never handed on from the store', () => {
  const view = JSON.parse(JSON.stringify(viewOf(read()))) as { sources: Array<{ link: string }> }
  view.sources[0]!.link = 'https://elsewhere.example/x'
  assert.equal(viewFrom([{ result: { view } }]), null)
})
