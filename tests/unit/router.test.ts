// Gap B11: the trained router (char n-gram TF-IDF + logistic regression) with the keyword rule as fallback.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { keywordSourceFor, ragSourceFor } from '../../lib/rag/answer'
import { classifyRoute, ROUTER_THRESHOLD, sourceOfClass } from '../../lib/rag/router'
import { normaliseForRouter, termCounts, vectorise } from '../../lib/rag/router-features'
import model from '../../lib/rag/router-model.json'

const both = { bylaws: true, nas: true }

test('B11: the known misroutes go to the normal chat path (the keyword rule sent them to the bylaws)', () => {
  for (const q of ['open space for team lunch', 'zoning of the site meeting', 'is there any open space near the office for a team lunch', 'what did we decide on zoning at the site meeting']) {
    assert.equal(ragSourceFor(q, both), null, q)
  }
  // The old rule's answer, for the record: this is the bug being fixed.
  assert.equal(keywordSourceFor('open space for team lunch', both), 'bylaws')
  assert.equal(keywordSourceFor('zoning of the site meeting', both), 'bylaws')
})

test('B11: bylaws questions in English, Hindi and Hinglish are routed to the bylaws', () => {
  for (const q of ['setback for 250 sq m plot in Haldwani', 'मसूरी में 300 वर्ग मीटर पर एफ.ए.आर.', 'kitna setback chahiye 200 gaj plot pe noida me', 'parking kitni chahiye mall ke liye', 'FAR for a residential plot']) {
    assert.equal(ragSourceFor(q, both), 'bylaws', q)
  }
})

test('B11: document, file and out-of-scope messages', () => {
  assert.equal(ragSourceFor('what does the agreement say about payment', both), 'nas')
  assert.equal(ragSourceFor('find the contract pdf', both), null)
  assert.equal(classifyRoute('find the contract pdf').label, 'file')
  assert.equal(ragSourceFor('who won the IPL final', both), null)
})

test('B11: actions are never routed and an unavailable index is never chosen', () => {
  assert.equal(ragSourceFor('create a task for setback drawings', both), null)
  assert.equal(ragSourceFor('FAR for a 500 sq m residential plot', { bylaws: false, nas: true }), null)
  assert.equal(ragSourceFor('what are the payment terms in the agreement with ABC', { bylaws: true, nas: false }), null)
})

test('B11: below the threshold the keyword rule decides', () => {
  assert.ok(ROUTER_THRESHOLD > 0 && ROUTER_THRESHOLD < 1)
  const d = classifyRoute('zzzz qqqq')
  assert.equal(d.confident, d.margin >= ROUTER_THRESHOLD)
  // Text the model has never seen a feature of: margin from the bias alone, low.
  assert.equal(ragSourceFor('zzzz qqqq', both), keywordSourceFor('zzzz qqqq', both))
})

test('B11: features: numbers fold to 0, Devanagari keeps its marks, vectors are unit length', () => {
  assert.equal(normaliseForRouter('FAR for 2,000 sq m and 150 sqm'), 'far for 0 sq m and 0 sqm')
  assert.equal(normaliseForRouter('२०० वर्ग'), '0 वर्ग')
  const t = termCounts('सेटबैक कितना')
  assert.ok(t.has('w:सेटबैक') && t.has('b:सेटबैक कितना'))
  const index = new Map(model.vocab.map((v, i) => [v, i]))
  const v = vectorise('FAR for a 200 sq m plot', index, model.idf)
  assert.ok(Math.abs(v.reduce((s, [, x]) => s + x * x, 0) - 1) < 1e-9)
})

test('B11: the shipped model records its held-out accuracy (at least 90% on routes)', () => {
  const held = (model as { metrics?: { heldOut?: Record<string, number> } }).metrics?.heldOut
  assert.ok(held, 'metrics.heldOut missing: retrain with scripts/train-router.ts')
  assert.ok(held.items >= 80, `held-out items ${held.items}`)
  assert.ok(held.routeAccuracyCombined >= 0.9, `held-out route accuracy ${held.routeAccuracyCombined}`)
  assert.equal(sourceOfClass('bylaws'), 'bylaws')
  assert.equal(sourceOfClass('nas_docs'), 'nas')
  assert.equal(sourceOfClass('file'), null)
})
