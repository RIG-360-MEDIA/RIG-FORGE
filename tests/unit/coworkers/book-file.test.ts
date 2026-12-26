// The book of deletions as files on the disk: whole after a crash, in order, and never mistaken for empty.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { fileBook } from '../../../coworkers/worker/book-file'
import type { GoneLine } from '../../../lib/coworkers/book'
import { kindOf, partOf } from '../../../lib/coworkers/faults'
import { NotDoneError } from '../../../lib/coworkers/tools'

const dir = (): string => mkdtempSync(path.join(tmpdir(), 'book-'))
const line = (beat: number, ref: string): GoneLine => ({ beat, no: beat * 10, at: '2026-12-23 04:00:00.123456', org: 'firm-a', kind: 'job', ref })
const at = (iso: string) => () => Date.parse(iso)

test('a folder that is not there is a fault, not an empty book', async () => {
  await assert.rejects(fileBook(path.join(dir(), 'gone')), /not there/)
  await assert.rejects(fileBook('relative/book'), /not there/)
  assert.equal(await (await fileBook(dir())).beat(), null)
})

test('lines come back in their order, also over the end of a month, and from a number on', async () => {
  const d = dir()
  await (await fileBook(d, at('2026-11-30T23:59:00Z'))).add([line(1, 'a'), line(2, 'b')])
  const b = await fileBook(d, at('2026-12-01T00:01:00Z'))
  await b.add([line(3, 'c')]); await b.add([]); await b.setBeat(3)
  assert.deepEqual(readdirSync(d).sort(), ['beat.txt', 'gone-2026-11.jsonl', 'gone-2026-12.jsonl'])
  assert.deepEqual((await b.gone(0)).lines.map((l) => l.ref), ['a', 'b', 'c'])
  assert.deepEqual((await b.gone(2)).lines, [line(2, 'b'), line(3, 'c')])
  assert.equal(await b.beat(), 3)
})

test('a line that a crash cut off is left out, and the next one does not hang on to it', async () => {
  const d = dir()
  const b = await fileBook(d, at('2026-12-01T00:00:00Z'))
  await b.add([line(1, 'whole'), line(2, 'cut')])
  const f = path.join(d, 'gone-2026-12.jsonl')
  truncateSync(f, readFileSync(f).length - 9)
  await b.add([line(2, 'cut'), line(3, 'next')])
  const r = await b.gone(0)
  assert.deepEqual([r.lines.map((l) => l.ref), r.unreadable], [['whole', 'cut', 'next'], 1])
  appendFileSync(f, '{"beat":4,"kind":"everything","org":"firm-a"}\n')
  assert.equal((await b.gone(0)).unreadable, 2)
})

test('when its small number file is damaged or lost, the lines still say how far it was', async () => {
  const d = dir()
  const b = await fileBook(d)
  await b.add([line(41, 'a')]); await b.setBeat(50)
  writeFileSync(path.join(d, 'beat.txt'), '\u0000\u0000')
  assert.equal(await b.beat(), 41)
})

test('heads: the last one of each firm; old months go, this one stays', async () => {
  const d = dir()
  await (await fileBook(d, at('2025-01-05T00:00:00Z'))).add([line(1, 'old')])
  const b = await fileBook(d, at('2026-12-01T00:00:00Z'))
  await b.addHeads([{ org: 'firm-a', seq: 5, hash: 'x', at: 'then' }, { org: 'firm-b', seq: 9, hash: 'y', at: 'then' }]); await b.addHeads([{ org: 'firm-a', seq: 7, hash: 'z', at: 'now' }])
  assert.deepEqual([(await b.head('firm-a'))?.seq, (await b.head('firm-b'))?.seq, await b.head('firm-c')], [7, 9, null])
  await b.clean(new Date('2025-01-31T00:00:00Z')); assert.equal((await b.gone(0)).lines.length, 1)
  await b.clean(new Date('2025-02-02T00:00:00Z')); assert.deepEqual(readdirSync(d), ['heads-2026-12.jsonl'])
})

test('what is counted as a fault names no job, no firm and no words', () => {
  assert.deepEqual(['job 4b1c-77', 'tool mail.send', 'tool added:9f3a.post', 'tool plugin_9.x', 'model own-3 reads 10, the list says 20', 'sweep gate', 'Asha: 9876543210'].map(partOf), ['job', 'tool mail', 'added tool', 'added tool', 'model size', 'sweep gate', 'other'])
  assert.deepEqual([kindOf(new NotDoneError('to asha@firm.example')), kindOf(Object.assign(new Error('secret words'), { code: 'ECONNREFUSED' })), kindOf('words'), kindOf(Object.assign(new Error('x'), { name: 'Asha said', code: 'her words' }))], ['NotDoneError', 'Error ECONNREFUSED', 'unknown', 'unknown'])
})

test('two workers share the folder: neither takes the other one’s half-made number away', async () => {
  const d = dir()
  const [a, b] = [await fileBook(d), await fileBook(d)]
  for (let i = 1; i <= 100; i++) await Promise.all([a.setBeat(i), b.setBeat(i)])
  assert.equal(await a.beat(), 100)
  assert.deepEqual(readdirSync(d), ['beat.txt'])
})
