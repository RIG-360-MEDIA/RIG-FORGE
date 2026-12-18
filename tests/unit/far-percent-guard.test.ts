import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { farPercentFigures, farPercentOk, figureGuard } from '../../lib/rag/answer'

const haryana = [{ text: 'Plot area | Ground coverage | Basement | FAR', matchedRow: 'Above 250 to 350 square metres 60% Single level 130 % 15.0' }]
const guarded = (text: string, farPct: ReadonlySet<number>) => { const g = figureGuard(() => {}, farPct); g.push(text); g.end(); return g }

describe('farPercentOk', () => {
  it('is off unless 1 or true', () => {
    assert.equal(farPercentOk(undefined), false)
    assert.equal(farPercentOk('1'), true)
  })
})

describe('farPercentFigures', () => {
  it('takes the percentages of passages that have a FAR header', () => {
    assert.deepEqual([...farPercentFigures(haryana)].sort(), [130, 60])
    assert.deepEqual([...farPercentFigures([{ text: 'Coverage 60% for any plot' }])], [])
  })
})

describe('figureGuard with a FAR printed as a percentage', () => {
  it('holds back "FAR 130 %" as before when no passage prints it', () => {
    const g = guarded('The maximum FAR is 130 % and the ground coverage is 60 % [1].\n', new Set())
    assert.equal(g.dropped.length > 0, true)
  })
  it('keeps "FAR 130 %" when a shown passage prints 130 % under a FAR header', () => {
    const g = guarded('The maximum FAR is 130 % and the ground coverage is 60 % [1].\n', farPercentFigures(haryana))
    assert.deepEqual(g.dropped, [])
  })
  it('still holds back a ground coverage above 100 % that is not a FAR', () => {
    const g = guarded('The ground coverage is 140 % [1].\n', farPercentFigures(haryana))
    assert.equal(g.dropped.length > 0, true)
  })
  it('still holds back a FAR of 55 that no passage prints as a percentage', () => {
    const g = guarded('The maximum FAR is 55 [1].\n', farPercentFigures(haryana))
    assert.equal(g.dropped.length > 0, true)
  })
  it('still holds back a table cell FAR 130 % that no passage prints', () => {
    const g = guarded('| Plot | FAR |\n|---|---|\n| 300 | 140 % |\n', farPercentFigures(haryana))
    assert.equal(g.dropped.length > 0, true)
  })
  it('keeps a table cell FAR 130 % that a passage prints', () => {
    const g = guarded('| Plot | FAR |\n|---|---|\n| 300 | 130 % |\n', farPercentFigures(haryana))
    assert.deepEqual(g.dropped, [])
  })
})
