import assert from 'node:assert/strict'
import { test } from 'node:test'

import { siteShown, stepsShown } from '../../../components/coworkers/siteCard'
import { stillOf } from '../../../lib/coworkers/desk-view'

const card = { site: 'tenders.example', address: 'https://tenders.example/form', account: null, button: 'Submit', nth: 0, of: 1, method: 'POST', to: 'https://tenders.example/form', values: { Price: '42,000', Note: '' }, files: [{ field: 'Offer', name: 'offer.pdf', bytes: 12 }] }

test('the card of a website shows where, as whom, every value and every file, and nothing that is only for the program', () => {
  const s = siteShown({ page: 'p-7', n: 4, name: 'Submit', card, hidden: 'abc' })!
  assert.deepEqual(Object.keys(s), ['Website', 'Signed in as', 'Button', 'What is sent', 'files', 'Page address'])
  assert.equal(s['Signed in as'], 'We could not see which account is signed in')
  assert.deepEqual([s['What is sent'], s.files], [card.values, ['offer.pdf, for "Offer"']])
  assert.ok(!JSON.stringify(s).includes('p-7') && !JSON.stringify(s).includes('abc'))
})
test('a form that goes to another address says so, and one of many equal buttons says which', () => {
  const s = siteShown({ card: { ...card, account: 'asha@example.com', nth: 2, to: 'https://other.example/take' } })!
  const one = siteShown({ card: { ...card, button: 'Withdraw (4)', of: 10, row: 'T-104 | Water tank' } })!
  assert.deepEqual([one.Button, one['Beside it'], Object.keys(one).slice(2, 4)], ['Withdraw (4) (one of 10 with this name)', 'T-104 | Water tank', ['Button', 'Beside it']])
  assert.equal(siteShown({ card: { ...card, of: 3 } })!['Beside it'], 'We could not read which row this is')
  assert.deepEqual([s['Goes to'], s.Button, s['Signed in as']], ['https://other.example/take', 'Submit (number 3 with this name)', 'asha@example.com'])
})
test('a choice in a list that the site wants to be told at once is not called a button', () => {
  const s = siteShown({ card: { ...card, button: 'State', list: true } })!
  assert.deepEqual([s['Your choice in the list'], 'Button' in s], ['State', false])
})
test('ready steps are shown by their name and website, never by a number', () => {
  const s = stepsShown({ recipe: 'r-319c89f5', steps: 'Open a tender', site: 'tenders.example', values: { Tender: 'Water tank 1' } })!
  assert.deepEqual(s, { 'Ready steps': 'Open a tender', Website: 'tenders.example', 'What is filled in': { Tender: 'Water tank 1' } })
  assert.equal(stepsShown({ recipe: 'r-319c89f5' }), null, 'without a name all of it is shown raw')
})
test('what cannot be read as such a card is not hidden: the page shows all of it', () => {
  for (const d of [null, {}, { card: null }, { card: { site: 'x' } }]) assert.equal(siteShown(d), null)
})
test('a job whose work is being read once more says so, and does not look as if it waited for the person', () => {
  const at = new Date()
  const still = stillOf({ job: { status: 'waiting', statusReason: 'being-checked', notBefore: null, updatedAt: at, coworkerId: 'w01' }, mine: [], other: null, helpers: [], running: null, thinking: null, before: 0, now: at })
  assert.deepEqual([still?.kind, still?.text], ['doing', 'Written. Somebody else is reading it once more'])
})
