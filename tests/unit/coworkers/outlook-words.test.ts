import assert from 'node:assert/strict'
import { test } from 'node:test'

import { searchValue, toOutlook } from '../../../lib/coworkers/outlook-words'

const NOW = Date.parse('2027-01-12T03:30:00Z')
const kql = (words: string): string | null => toOutlook(words, NOW).kql

test('the search words of Gmail become those of Outlook', () => {
  for (const [said, is] of [
    ['slab rates', 'slab AND rates'], ['from:ravi@build.example', 'from:ravi@build.example'], ['"slab rates" -beam', '"slab rates" AND NOT beam'],
    ['subject:(slab rates)', '(subject:slab AND subject:rates)'], ['a (b OR c)', 'a AND (b OR c)'], ['has:attachment newer_than:7d', 'hasAttachments:true AND received>=2027-01-05'],
    ['after:2027/1/5 before:2027-01-09', 'received>=2027-01-05 AND received<2027-01-09'], ['in:anywhere is:unread', null],
  ] as const) assert.equal(kql(said), is, said)
})

test('a folder and a mark are not searched for; they are where and what is looked at', () => {
  const s = toOutlook('in:sent is:unread -is:starred label:"Site Baner" slab', NOW)
  assert.deepEqual(s, { kql: 'slab', folder: 'sentitems', has: ['UNREAD', 'cat:site baner'], hasNot: ['STARRED'] })
  assert.deepEqual([toOutlook('in:sent (to:a@b.example OR cc:a@b.example)', NOW).folder, kql('in:sent (to:a@b.example OR cc:a@b.example)')], ['sentitems', '(to:a@b.example OR cc:a@b.example)'])
})

test('what Outlook cannot search is said plainly, and never searched as something else', () => {
  for (const said of ['larger:5M', '{a b}', 'is:unread OR slab', '(is:unread slab)', 'a OR', '(a', 'after:soon', 'in:spam slab in:inbox']) {
    assert.throws(() => toOutlook(said, NOW), /^NotDoneError: outlook-search-words|outlook-search-words/, said)
  }
})

test('nothing in a search word can end the search and begin something else', () => {
  assert.equal(searchValue('a "b" \\'), String.raw`"a \"b\" \\"`)
  const s = kql('from:"x) OR body:secret"')
  assert.equal(s, 'from:"x OR body:secret"')
})
