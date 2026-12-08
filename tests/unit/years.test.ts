// Gap B5: plan horizons, bills and measurements are not a document's year.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { yearInName } from '../../lib/rag/years'

test('B5: plan horizons, plot sizes and bills give no year', () => {
  assert.equal(yearInName('mpd2021.pdf'), null)
  assert.equal(yearInName('MPD-2021 Delhi.pdf'), null)
  assert.equal(yearInName('Master Plan 2041 Dehradun.pdf'), null)
  assert.equal(yearInName('Vision 2047.pdf'), null)
  assert.equal(yearInName('plot 2000 sqm layout.pdf'), null)
  assert.equal(yearInName('plot_2000_sqm.pdf'), null)
  assert.equal(yearInName('Building_Bill_2025.pdf'), null)
  assert.equal(yearInName('UP Apartment Bill 2024.pdf'), null)
})

test('B5: real document years still read', () => {
  assert.equal(yearInName('MDDA Building Bye-laws 2011.pdf'), 2011)
  assert.equal(yearInName('Bye Laws 2025 amendment.pdf'), 2025)
  assert.equal(yearInName('GO_8092017.pdf'), 2017)
  assert.equal(yearInName('Billing guidelines 2023.pdf'), 2023)
})
