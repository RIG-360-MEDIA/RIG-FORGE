// A tool call that the model wrote as text: never shown to the person, and never taken for something that was done.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import test from 'node:test'

import { withoutWrittenCalls } from '../../../lib/coworkers/written-calls'
import { done, World } from './engine-world'

const BLOCK = '<function_calls>\n<invoke name="job__finish">\n<parameter name="answer">Short.</parameter>\n</invoke>\n</function_calls>'
const REPORT = '# Fire NOC in Delhi\n\nA tall office needs it, before building and before moving in.'

test('the written call goes, the report stays as it was', () => {
  assert.deepEqual(withoutWrittenCalls(`${REPORT}\n\n---\n\n${BLOCK}`), { text: REPORT, names: ['job__finish'] })
  assert.deepEqual(withoutWrittenCalls(`${REPORT}\n${BLOCK}\nAsk me if a form is missing.`), { text: `${REPORT}\nAsk me if a form is missing.`, names: ['job__finish'] })
  assert.deepEqual(withoutWrittenCalls(`${REPORT}\n<tool_call>\n{"name": "web__read", "arguments": {}}\n</tool_call>`), { text: REPORT, names: ['web__read'] })
  assert.deepEqual(withoutWrittenCalls(`${REPORT}\n<tool_call><function=web__read></function></tool_call>`), { text: REPORT, names: ['web__read'] })
  assert.deepEqual(withoutWrittenCalls(`${REPORT}\n<function_calls>\n<invoke name="job__finish">\ncut off here`).text, REPORT, 'also when it was cut off')
})

test('words about such calls, examples and other pointed brackets stay', () => {
  for (const t of [REPORT, 'The door is < 900 mm and > 780 mm.', 'Write <invoke name="x"> inside a line and it stays.', `So it looks:\n\`\`\`\n${BLOCK}\n\`\`\`\nThat is all.`, '<function_calls>\nno name in here', '| a |\n| --- |\n| <b> |']) assert.deepEqual(withoutWrittenCalls(t), { text: t, names: [] })
})

test('a job that ends this way gives a clean answer, at once', async () => {
  const w = new World((a) => (a.n === 1 ? [['web.read', { id: 'noc' }]] : `${REPORT}\n\n---\n\n${BLOCK}`))
  assert.equal(done(await w.end()), REPORT)
  assert.equal(w.asks.length, 2)
})

test('a written call for work that is still to do is asked for as a real one, once', async () => {
  const written = 'The papers are listed there.\n<tool_call>\n{"name": "web__read", "arguments": {"id": "fee"}}\n</tool_call>'
  const w = new World((a) => (a.n === 1 ? written : a.n === 2 ? [['web.read', { id: 'fee' }]] : REPORT))
  assert.equal(done(await w.end()), REPORT)
  assert.match(w.asks[1]!.last, /wrote a call as text \(web__read\), so nothing was done/)
  assert.equal(w.ran.length, 1)
  // One that cannot do otherwise is not held for ever.
  const stubborn = new World(() => written)
  assert.equal(done(await stubborn.end()), 'The papers are listed there.')
})
