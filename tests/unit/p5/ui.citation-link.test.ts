// S5.11: page link only when a page exists; else the passage view.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { citationTarget } from '../../../lib/ui/p5/citation-link'

const pdf = '/api/nas/download?server=s&path=p&inline=1'
const passage = '/dashboard/source?s=s&p=p&k=q'

test('page -> #page=N', () => {
  assert.deepEqual(citationTarget(pdf, 12, passage), { href: `${pdf}#page=12`, kind: 'pdf_page' })
})
test('an existing fragment is replaced, not doubled', () => {
  assert.equal(citationTarget(`${pdf}#page=3`, 5, passage).href, `${pdf}#page=5`)
})
test('no page (null, 0, NaN, fraction, negative) -> passage view', () => {
  for (const p of [null, undefined, 0, NaN, 1.5, -2]) assert.deepEqual(citationTarget(pdf, p, passage), { href: passage, kind: 'passage' })
})
test('no pdf url -> passage view', () => {
  assert.equal(citationTarget(null, 4, passage).kind, 'passage')
})
