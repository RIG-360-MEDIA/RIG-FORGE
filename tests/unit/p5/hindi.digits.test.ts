// Plan ST5.10.01: Devanagari digit and unit normalisation (zero risk, used in parsing and verification).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { figuresWithUnits, normaliseHindi } from '../../../lib/rag/answer-v2/hindi'

test('hindi.digits: digits, grouping and unit words', () => {
  assert.equal(normaliseHindi('१,५०,००० वर्ग फुट'), '150000 sq ft')
  assert.equal(normaliseHindi('२०० वर्ग मीटर पर एफ.ए.आर. १.७५'), '200 sq m पर एफ.ए.आर. 1.75')
  assert.equal(normaliseHindi('भू-आच्छादन ६० प्रतिशत'), 'भू-आच्छादन 60 %')
  assert.equal(normaliseHindi('सामने ६ मीटर'), 'सामने 6 m')
  assert.equal(normaliseHindi('२०० वर्ग गज'), '200 sq yd')
})

test('hindi.digits: figures with their units, citations skipped', () => {
  assert.deepEqual(figuresWithUnits('एफ.ए.आर. १.७५ [1], भू-आच्छादन ६०% [2], सामने ३.० मीटर'), [
    { value: 1.75, unit: '' }, { value: 60, unit: '%' }, { value: 3, unit: 'm' },
  ])
})
