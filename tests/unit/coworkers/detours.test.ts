// What a person did and at once took back is no part of what they showed. Everything else stays, also a page they only read.
import assert from 'node:assert/strict'
import path from 'node:path'
import { before, test } from 'node:test'
import { pathToFileURL } from 'node:url'

interface Step { how: string; what: string; where: string; address?: string; came?: string; at: number }
const A = 'https://works.example/list', B = 'https://works.example/form', C = 'https://works.example/help'
let clock = 0
let withoutDetours: (s: Step[]) => Step[]
before(async () => { withoutDetours = ((await import(pathToFileURL(path.resolve('coworkers/extension/detours.js')).href)) as { withoutDetours: typeof withoutDetours }).withoutDetours })
const step = (after: number, how: string, what: string, address: string, came?: string): Step => ({ how, what, where: 'x', address, ...(came ? { came } : {}), at: (clock += after) })
const names = (s: Step[]): string[] => withoutDetours(s).map((x) => `${x.how}${x.came ? `:${x.came}` : ''} ${x.what || x.address}`)

test('a wrong press and back at once is left out, also two in a row and one inside another', () => {
  const start = [step(0, 'open', '', A), step(500, 'press', 'Help', A), step(300, 'open', '', C), step(2000, 'open', '', A, 'back')]
  assert.deepEqual(names([...start, step(900, 'press', 'Form', A), step(300, 'open', '', B)]), [`open ${A}`, 'press Form', `open ${B}`])
  assert.deepEqual(names([...start, step(900, 'press', 'News', A), step(300, 'open', '', B), step(1500, 'open', '', A, 'back'), step(900, 'press', 'Form', A)]), [`open ${A}`, 'press Form'])
})

test('who stayed, did something there or said why, meant it', () => {
  const stayed = [step(0, 'open', '', A), step(500, 'press', 'Help', A), step(300, 'open', '', C), step(9000, 'open', '', A, 'back')]
  assert.equal(withoutDetours(stayed).length, 4, 'read for nine seconds')
  const did = [step(0, 'open', '', A), step(500, 'press', 'Form', A), step(300, 'open', '', B), step(900, 'fill', 'Firm', B), step(900, 'open', '', A, 'back')]
  assert.equal(withoutDetours(did).length, 5)
  const said = [step(0, 'open', '', A), step(500, 'press', 'Help', A), step(300, 'open', '', C), step(900, 'said', 'The fee stands here', C), step(900, 'open', '', A, 'back')]
  assert.equal(withoutDetours(said).length, 5)
})

test('a tick set and taken away is nothing; the same tick much later, or of another box, is something', () => {
  assert.deepEqual(names([step(0, 'open', '', B), step(500, 'tick', 'Urgent', B), step(900, 'untick', 'Urgent', B), step(500, 'press', 'Go on', B)]), [`open ${B}`, 'press Go on'])
  assert.equal(withoutDetours([step(0, 'open', '', B), step(500, 'tick', 'Urgent', B), step(900, 'untick', 'By post', B)]).length, 3)
  assert.equal(withoutDetours([step(0, 'open', '', B), step(500, 'tick', 'Urgent', B), step(60_000, 'untick', 'Urgent', B)]).length, 3)
})

test('steps of an older add-on without addresses are left as they are', () => {
  const old = [step(0, 'open', '', A), step(500, 'press', 'Help', A), step(300, 'open', '', C), step(900, 'open', '', A, 'back')].map(({ address: _a, ...s }) => s)
  assert.equal(withoutDetours(old).length, 4)
})
