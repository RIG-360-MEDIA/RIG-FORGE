// Plan ST5.08.02 (HARD): an argument not traceable to a slot or a cited cell is rejected 100%; no figure then.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { applyCalcBlocks, runCalcCall, type TraceContext } from '../../../lib/rag/answer-v2/calculator'

const ctx: TraceContext = { slots: [2000], cited: new Map([[1, [60, 1.25, 2.0]], [2, [3, 4.5]]]) }

test('calculator.args-trace: traceable arguments run', () => {
  const r = runCalcCall({ fn: 'builtUpFromFar', args: { plotAreaSqm: 2000, far: 1.25 }, citations: [1] }, ctx)
  assert.ok(r.ok)
  assert.equal(r.ok && r.result.value, 2500)
})

test('calculator.args-trace: every untraceable or malformed call is refused', () => {
  const bad = [
    { fn: 'builtUpFromFar', args: { plotAreaSqm: 2000, far: 1.75 }, citations: [1] }, // 1.75 printed nowhere
    { fn: 'builtUpFromFar', args: { plotAreaSqm: 1000, far: 1.25 }, citations: [1] }, // plot not given
    { fn: 'builtUpFromFar', args: { plotAreaSqm: 2000, far: 4.5 }, citations: [1] }, // 4.5 is in [2], not the cited [1]
    { fn: 'builtUpFromFar', args: { plotAreaSqm: 2000 }, citations: [1] },
    { fn: 'builtUpFromFar', args: { plotAreaSqm: 2000, far: '1.25' }, citations: [1] },
    { fn: 'builtUpFromFar', args: { plotAreaSqm: 2000, far: 1.25, bonus: 2 }, citations: [1] },
    { fn: 'eval', args: {}, citations: [] },
    { fn: 'areaConvert', args: { value: 2000, from: 'bigha', to: 'sqm' }, citations: [] },
  ]
  for (const call of bad) assert.equal(runCalcCall(call as never, ctx).ok, false, JSON.stringify(call))
})

test('calculator.args-trace: calc blocks become computed lines or a plain refusal with no figure', () => {
  const text = [
    'Built-up area:',
    '```calc',
    '{"fn": "builtUpFromFar", "args": {"plotAreaSqm": 2000, "far": 1.25}, "citations": [1]}',
    '```',
    'At max FAR:',
    '```calc',
    '{"fn": "builtUpFromFar", "args": {"plotAreaSqm": 2000, "far": 3.5}, "citations": [1]}',
    '```',
    '```calc',
    'not json',
    '```',
  ].join('\n')
  const out = applyCalcBlocks(text, ctx)
  assert.equal(out.results.length, 1)
  assert.equal(out.refused.length, 2)
  assert.match(out.text, /2,000 sq m × FAR 1.25 = 2,500 sq m \[1\] \(computed by the system\)/)
  assert.doesNotMatch(out.text, /7,000|7000/)
  assert.match(out.text, /could not be done \(argument far = 3.5 is not a figure/)
  assert.doesNotMatch(out.text, /```/)
})
