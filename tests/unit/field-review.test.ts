// Field review queue (plan P2 ST2.03.03, AR2-05): which proposals come
// first, how a typed value is checked, and the value hash that makes a
// re-run of the extractor idempotent.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { FILTER_FIELDS, parseFieldValue, parseQueueFilters, priorityOf, valueHash } from '../../lib/registry/fields'

test('fields used as hard filters come first', () => {
  assert.deepEqual([...FILTER_FIELDS], ['jurisdictionState', 'instrumentKind', 'status'])
  assert.equal(priorityOf('jurisdictionState'), 1)
  assert.equal(priorityOf('instrumentKind'), 1)
  assert.ok(priorityOf('jurisdictionCity') > 1)
  assert.ok(priorityOf('notificationNo') > priorityOf('effectiveFrom'))
})

test('values are checked per field', () => {
  assert.deepEqual(parseFieldValue('jurisdictionState', 'Uttarakhand'), { ok: true, value: 'Uttarakhand' })
  assert.equal(parseFieldValue('jurisdictionState', 'Uttaranchal Pradesh').ok, false)
  assert.deepEqual(parseFieldValue('instrumentKind', 'model'), { ok: true, value: 'model' })
  assert.equal(parseFieldValue('instrumentKind', 'statute').ok, false)
  assert.deepEqual(parseFieldValue('gazetteDate', '2016-03-12'), { ok: true, value: '2016-03-12' })
  assert.equal(parseFieldValue('gazetteDate', '2016-02-30').ok, false)
  assert.deepEqual(parseFieldValue('year', '2016'), { ok: true, value: 2016 })
  assert.equal(parseFieldValue('year', '2000 sqm').ok, false)
  assert.deepEqual(parseFieldValue('validDuring', '[2016-07-01,)'), { ok: true, value: '[2016-07-01,)' })
  assert.equal(parseFieldValue('validDuring', '[2016-07-01,2016-07-01)').ok, false, 'an empty range is refused')
  assert.equal(parseFieldValue('validDuring', '[2017-01-01,2016-01-01)').ok, false)
  assert.equal(parseFieldValue('authoritativeLanguage', 'fr').ok, false)
  assert.equal(parseFieldValue('notArealField', 'x').ok, false)
  assert.deepEqual(parseFieldValue('jurisdictionCity', '  Dehradun '), { ok: true, value: 'Dehradun' })
})

test('value hash: same value, same hash, whatever the key order', () => {
  assert.equal(valueHash('Uttarakhand'), valueHash('Uttarakhand'))
  assert.notEqual(valueHash('Uttarakhand'), valueHash('Uttar Pradesh'))
  assert.equal(valueHash({ a: 1, b: 2 }), valueHash({ b: 2, a: 1 }))
  assert.match(valueHash(2016), /^[0-9a-f]{32}$/)
})

test('queue filters: unknown values dropped', () => {
  const f = parseQueueFilters(new URLSearchParams('status=proposed&field=jurisdictionState&doc=abc&page=2'))
  assert.deepEqual(f, { status: 'proposed', field: 'jurisdictionState', documentId: 'abc', page: 2 })
  assert.deepEqual(parseQueueFilters(new URLSearchParams('status=hacked&field=x;drop')), { status: 'proposed', page: 1 })
})
