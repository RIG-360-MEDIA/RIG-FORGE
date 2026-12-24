// The add-on and Forge must call the same fields secret. The add-on cannot import Forge's code, so this compares the two.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { fieldKind } from '../../../lib/coworkers/refusals'

const source = (file: string): string => readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const forge = source('lib/coworkers/refusals.ts')
const addOn = source('coworkers/extension/secret.js')
/** The quoted words between two marks, as they are written. */
const quoted = (src: string, from: string, to: string): string[] => {
  const start = src.indexOf(from)
  assert.ok(start >= 0, `${from} is gone`)
  const part = src.slice(start + from.length, src.indexOf(to, start + from.length))
  return [...part.matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]!)
}
/** What a string in the source stands for: `\\s` is written with two strokes there. */
const plain = (s: string): string => s.replace(/\\\\/g, '\\')

test('the lists are the same, word for word', () => {
  const mine = quoted(forge, 'const SECRET_WORDS = new RegExp(', '].join(')
  assert.ok(mine.length >= 18, `${mine.length} words`)
  assert.deepEqual(quoted(addOn, 'export const SECRET_WORDS = [', '].join('), mine)
  const written = (name: string): string => new RegExp(`const ${name} = /(.+)/[a-z]*\\n`).exec(forge)![1]!
  assert.equal(plain(quoted(addOn, 'export const POSTAL =', '\n')[0]!), written('POSTAL'))
  assert.equal(plain(quoted(addOn, 'export const SECRET_AUTOCOMPLETE =', '\n')[0]!), written('SECRET_AUTOCOMPLETE'))
})

test('the words named by the owner are secret, and the everyday look-alikes are not', () => {
  for (const label of ['OTP', 'PIN', 'CVV', 'पासवर्ड', 'ओटीपी', 'mPIN', 'One time code', 'userPassword', 'card_no', '2FA']) assert.equal(fieldKind({ label, type: 'text' }), 'secret', label)
  for (const label of ['PIN code', 'पिन कोड', 'Zip code', 'Opinion', 'Passport office', 'Spinning mill', 'Town']) assert.equal(fieldKind({ label, type: 'text' }), 'ordinary', label)
})
