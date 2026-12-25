// Whatever goes wrong with Autodesk is said in words of its own: to the coworker, in the record and on the page.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

import { explain } from '../../../components/coworkers/api'
import { fileAddress, plainProject } from '../../../lib/coworkers/autodesk'
import { WHY_KNOWN } from '../../../lib/coworkers/record-words'
import { nextMove } from '../../../lib/coworkers/words'

const source = ['autodesk.ts', 'autodesk-keys.ts', 'tools-autodesk.ts'].map((f) => readFileSync(path.resolve('lib/coworkers', f), 'utf8')).join('\n')

test('every reason of the Autodesk tools has words for the coworker and in the record', () => {
  const whys = [...new Set([...source.matchAll(/'(autodesk-[a-z-]+)'/g)].map((m) => m[1]!))].filter((w) => !['autodesk-keys', 'autodesk-sign-in'].includes(w))
  assert.ok(whys.length >= 15, String(whys.length))
  const unknown = nextMove('something nobody knows')
  for (const w of whys) {
    assert.ok(WHY_KNOWN.includes(w), `${w} has no words in the record`)
    assert.notEqual(nextMove(w), unknown, `${w} has no words for the coworker`)
    assert.doesNotMatch(nextMove(w), /Google/, w)
  }
})

test('what the page can be told after a sign-in is explained there', () => {
  const unknown = explain('autodesk-nobody-knows-this')
  for (const w of ['refused', 'wrong-answer', 'too-late', 'cut-off', 'signed-out', 'not-set-up', 'off']) assert.notEqual(explain(`autodesk-${w}`), unknown, w)
})

test('a file comes only from the store Autodesk names, however the address is dressed up', () => {
  for (const good of ['https://bucket-1.s3.amazonaws.com/a?x=1', 'https://b.s3.us-east-1.amazonaws.com/a', 'https://b.s3-eu-west-1.amazonaws.com/a']) assert.equal(fileAddress(good), true, good)
  for (const bad of ['http://b.s3.amazonaws.com/a', 'https://b.s3.amazonaws.com.evil.example/a', 'https://evil.example/b.s3.amazonaws.com', 'https://b.s3.amazonaws.com@evil.example/', 'https://me:x@b.s3.amazonaws.com/', 'https://b.s3.amazonaws.com:8443/', 'https://ec2-1-2-3-4.compute-1.amazonaws.com/', 'https://169.254.169.254/', '']) assert.equal(fileAddress(bad), false, bad)
  assert.deepEqual([plainProject('b.abc'), plainProject('abc'), plainProject('b.b.x')], ['abc', 'abc', 'b.x'])
})
