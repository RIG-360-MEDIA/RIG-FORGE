// Only words a person typed themselves let a search go out without a card. A mail they pasted is somebody else's.
import '../../coworkers-lab/plain-ok'

import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { Part } from '../../../lib/coworkers/memory-typed'
import { knownFrom } from '../../../lib/coworkers/typed-known'

const words = (text: string, parts: Part[] | null = null): string[] => knownFrom(text, parts).filter((w) => w.startsWith('typed-word:')).map((w) => w.slice(11))
const MAIL = 'From: ravi@build.example\nSubject: Kingfisher tower\nThe secret budget is with Meera'

test('what the page calls typed counts, what it calls pasted or from a link does not', () => {
  const text = `Find tiles\n${MAIL}\nin Pune`
  const at = text.indexOf('From')
  const parts: Part[] = [{ from: 0, to: at, how: 'typed' }, { from: at, to: at + MAIL.length, how: 'pasted' }, { from: at + MAIL.length, to: text.length, how: 'typed' }]
  assert.deepEqual(words(text, parts), ['find', 'tiles', 'pune'])
  assert.deepEqual(words('Find tiles', [{ from: 0, to: 10, how: 'link' }]), [])
  assert.deepEqual(words('Find tiles and secret', [{ from: 0, to: 10, how: 'typed' }]), ['find', 'tiles'], 'what no part names is not typed')
})

test('without the page’s word a long text, or one that looks like a mail, counts as pasted', () => {
  assert.deepEqual(words('Find tiles in Pune'), ['find', 'tiles', 'pune'])
  assert.deepEqual(words(MAIL), [])
  assert.deepEqual(words(`Do this:\n-----Original Message-----\nkingfisher`), [])
  assert.deepEqual(words('kingfisher '.repeat(60)), [])
  assert.deepEqual(words(''), [])
})

test('a whole web address counts either way', () => {
  assert.deepEqual(knownFrom('https://tiles.example/a', [{ from: 0, to: 23, how: 'pasted' }]), ['https://tiles.example/a'])
})
