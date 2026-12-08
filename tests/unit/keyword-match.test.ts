// Gaps B9, B10: whole-word matching for keywords and table labels.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { tokenMatches } from '../../lib/rag/qdrant'

test('B10: "far" does not match farm or farther; whole words still match', () => {
  assert.equal(tokenMatches('far', 'Farm house plots and farther areas'), false)
  assert.equal(tokenMatches('far', 'Maximum FAR 1.75 for plots'), true)
  assert.equal(tokenMatches('setback', 'Minimum setbacks shall be'), true)
  assert.equal(tokenMatches('shop', 'workshop area'), false)
  assert.equal(tokenMatches('भवन', 'आवासीय भवनों के लिए'), true)
})

test('an area that is the unit of a rate is not the plot area', async () => {
  const { analyzeQuery } = await import('../../lib/rag/query-match')
  assert.equal(analyzeQuery('How many ECS per 100 sq m of covered area are required for a nursing home / hospital in Dehradun (MDDA)?').area, null)
  assert.equal(analyzeQuery('parking 1 ECS / 100 sqm for offices').area, null)
  assert.equal(analyzeQuery('अस्पताल हेतु प्रति 100 वर्गमीटर आच्छादित क्षेत्र पर कितने ECS?').area, null)
  // A plot area elsewhere in the question is still read.
  assert.equal(analyzeQuery('ECS per 100 sq m for a hospital on a 2000 sq m plot').area, 2000)
  assert.equal(analyzeQuery('FAR for a 200 sq m plot').area, 200)
  assert.equal(analyzeQuery('setback for each plot of 300 sq yd').area !== null, true)
})
