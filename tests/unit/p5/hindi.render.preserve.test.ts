// Plan ST5.10.01: every figure and unit of the English draft appears in the Hindi render; failure -> English draft with a note.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { chooseHindiRender, renderPreserves } from '../../../lib/rag/answer-v2/hindi'

const en = 'For a 200 sq m residential plot the FAR is 1.75 [1] and ground coverage 60% [1]; front setback 3.0 m [1].'

test('hindi.render.preserve: a faithful render passes', () => {
  const hi = '200 वर्ग मीटर के आवासीय प्लॉट पर एफ.ए.आर. 1.75 [1] और भू-आच्छादन 60 प्रतिशत [1]; सामने का सेटबैक ३.० मीटर [1]।'
  assert.deepEqual(renderPreserves(en, hi), { ok: true, missing: [] })
  assert.deepEqual(chooseHindiRender(en, hi), { text: hi, usedFallback: false, missing: [] })
})

test('hindi.render.preserve: a changed or dropped figure fails and the English draft is shown with a note', () => {
  const changed = '200 वर्ग मीटर के आवासीय प्लॉट पर एफ.ए.आर. 1.5 [1] और भू-आच्छादन 60 प्रतिशत [1]।'
  const r = chooseHindiRender(en, changed)
  assert.equal(r.usedFallback, true)
  assert.ok(r.text.startsWith(en))
  assert.match(r.text, /English answer is shown/)
  assert.deepEqual(r.missing.sort(), ['1.75', '3 m'])
})

test('hindi.render.preserve: a unit changed (sq m to sq ft) fails', () => {
  assert.equal(renderPreserves('plot 200 sq m', 'प्लॉट 200 वर्ग फुट').ok, false)
})

test('hindi.render.preserve: no render at all falls back too', () => {
  assert.equal(chooseHindiRender(en, null).usedFallback, true)
  assert.equal(chooseHindiRender(en, '  ').usedFallback, true)
})
