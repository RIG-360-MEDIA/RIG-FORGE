// What a person showed becomes the same ready steps as a coworker's own work, or none at all.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { recipeFrom, stepWords } from '../../../lib/coworkers/browser-steps'
import { doneFromShown } from '../../../lib/coworkers/shown-steps'
import type { ShownStep } from '../../../lib/coworkers/step-words'

const A = 'https://works.example/list', B = 'https://works.example/form', C = 'https://mail.example/inbox'
const step = (how: ShownStep['how'], what: string, address?: string, came?: ShownStep['came']): ShownStep => ({ how, what, where: 'x', ...(address ? { address } : {}), ...(came ? { came } : {}) })
const steps = (s: ShownStep[], changing = {}): string[] | string => { const r = recipeFrom(doneFromShown(s), changing); return r.ok ? stepWords(r.steps) : r.why }

test('fields one after another are one step; a page a press led to is no step of its own; the reason is left out', () => {
  assert.deepEqual(steps([step('open', '', A), step('press', 'Road repair 1', A), step('open', '', B), step('said', 'Because it closes first'), step('fill', 'Firm', B), step('choose', 'Zone', B), step('tick', 'I agree', B), step('press', 'Go on', B)], { Work: 'Road repair 1' }),
    [`Open ${A}`, 'Press "{{Work}}"', 'Fill in: Firm, Zone, I agree', 'Press "Go on"'])
})

test('a search is one step only when the site was asked for an answer', () => {
  assert.deepEqual(steps([step('open', '', A), step('fill', 'Words', A), step('press', 'Find', A), step('open', '', B, 'asked')]), [`Open ${A}`, 'Search with: Words'])
  assert.deepEqual(steps([step('open', '', A), step('fill', 'Words', A), step('press', 'Find', A), step('open', '', B)]), [`Open ${A}`, 'Fill in: Words', 'Press "Find"'])
})

test('it begins where the person last went by themselves, or where the last website began', () => {
  assert.deepEqual(steps([step('open', '', B), step('press', 'Old', B), step('open', '', A, 'typed'), step('press', 'New', A)]), [`Open ${A}`, 'Press "New"'])
  assert.deepEqual(steps([step('open', '', C), step('press', 'Mail of today', C), step('open', '', A), step('fill', 'Firm', A), step('press', 'Go on', A)]), [`Open ${A}`, 'Fill in: Firm', 'Press "Go on"'])
})

test('going back takes the press with it; what cannot be repeated one way becomes no ready steps', () => {
  assert.deepEqual(steps([step('open', '', A), step('press', 'Wrong one', A), step('open', '', B), step('open', '', A, 'back'), step('press', 'Right one', A)]), [`Open ${A}`, 'Press "Right one"'])
  assert.equal(steps([step('open', '', A), step('press', 'One', A), step('open', '', A, 'tab'), step('press', 'Two', A)]), 'not-one-way')
  assert.equal(steps([step('open', '', A), step('fill', 'a box', A), step('press', 'Go on', A)]), 'nothing-done-on-a-site')
  // From an older add-on, or from a Windows program.
  assert.equal(steps([step('open', ''), step('press', 'Go on')]), 'nothing-done-on-a-site')
  assert.equal(steps([step('open', '', A), step('press', 'One', A), step('press', 'Somewhere'), step('press', 'Two', A)]), 'nothing-done-on-a-site', 'one step without its place, and none is guessed')
  assert.equal(steps([]), 'nothing-done-on-a-site')
})
