// Gap E4: chunk cuts never split a surrogate pair or a Devanagari cluster.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { boundaryAtOrBefore, chunkText } from '../../lib/rag/chunk'

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
const STARTS_WITH_MARK = /^\p{M}/u

test('E4: no chunk holds half a surrogate pair', () => {
  const text = 'Thermal value 𝑥 = 𝑦 + 𝑧 for the wall section. '.repeat(80)
  for (const target of [97, 101, 150, 333]) {
    for (const c of chunkText(text, target, 23)) assert.ok(!LONE_SURROGATE.test(c.text), `target ${target}: ${JSON.stringify(c.text.slice(0, 12))}`)
  }
})

test('E4: no chunk starts with a Devanagari vowel sign or virama', () => {
  const text = 'आवासीय भवनों के लिए न्यूनतम सेटबैक क्षेत्रफल प्रस्तावित भू-आच्छादन। '.repeat(60)
  for (const target of [77, 91, 120, 250]) {
    for (const c of chunkText(text, target, 19)) assert.ok(!STARTS_WITH_MARK.test(c.text), `target ${target}: ${c.text.slice(0, 6)}`)
  }
})

test('E4: text is NFC normalised; nothing is lost on plain text', () => {
  const decomposed = 'ज़मीन'.normalize('NFD')
  const [c] = chunkText(`${decomposed} का क्षेत्रफल`)
  assert.equal(c!.text, `${decomposed} का क्षेत्रफल`.normalize('NFC'))
  const plain = 'a'.repeat(5000)
  const all = chunkText(plain, 100, 0).map((x) => x.text.replace(/\s/g, '')).join('')
  assert.equal(all.length, 5000)
})

test('E4: boundaryAtOrBefore moves back from inside a cluster', () => {
  const s = 'क्षेत्र'
  for (let i = 0; i <= s.length; i++) {
    const b = boundaryAtOrBefore(s, i)
    assert.ok(b <= i)
    assert.ok(!STARTS_WITH_MARK.test(s.slice(b)) || b === 0)
  }
})
