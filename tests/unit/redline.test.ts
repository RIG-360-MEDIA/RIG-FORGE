import { test } from 'node:test'
import assert from 'node:assert/strict'

import { compactSame, joinPassages, matchByContent, paraKey, paragraphs, redline, tokens, wordParts } from '../../lib/redline/diff'

test('joinPassages drops the overlap between adjacent passages', () => {
  const full = 'Clause 4.2 Front setback shall be 3.0 m for plots up to 500 sq m. Clause 4.3 Side setback shall be 1.5 m on one side.'
  const a = full.slice(0, 80)
  const b = full.slice(50) // 30 characters repeated
  assert.equal(joinPassages([a, b]), full)
  // No overlap: joined on a new line, nothing lost.
  assert.equal(joinPassages(['First part.', 'Second part.']), 'First part.\nSecond part.')
  assert.equal(joinPassages([]), '')
})

test('paragraph key ignores case, spacing and punctuation', () => {
  assert.equal(paraKey('FAR:  1.5 (max)'), paraKey('far 1.5 max'))
  assert.notEqual(paraKey('FAR 1.5'), paraKey('FAR 1.75'))
})

test('paragraphs split on blank lines, numbered clauses and long blocks', () => {
  assert.deepEqual(paragraphs('4.1 Front setback 3 m.\n4.2 Rear setback 2 m.\n\nNote: see table.'), ['4.1 Front setback 3 m.', '4.2 Rear setback 2 m.', 'Note: see table.'])
  const long = Array.from({ length: 30 }, (_, i) => `Sentence ${i} has some words in it.`).join(' ')
  assert.ok(paragraphs(long).length > 1)
  assert.ok(paragraphs(long).every((p) => p.length <= 760))
})

const DRAFT = [
  '1. Short title. These regulations may be called the Building Regulations, 2025.',
  '2. Front setback. For plots up to 500 sq m the front setback shall be 3.0 m.',
  '3. Height. The maximum height shall be 12 m on roads below 9 m width.',
  '4. Parking. One car space for every 100 sq m of built-up area.',
  '5. Fees. A scrutiny fee of Rs 10 per sq m shall be charged.',
].join('\n\n')

const NOTIFIED = [
  '1. Short title. These regulations may be called the Building Regulations, 2025.',
  '2. Front setback. For plots up to 500 sq m the front setback shall be 4.5 m.',
  '3. Height. The maximum height shall be 15 m on roads below 12 m width.',
  '5. Fees. A scrutiny fee of Rs 10 per sq m shall be charged.',
  '6. Green building. Rainwater harvesting is mandatory on plots above 300 sq m.',
].join('\n\n')

test('redline: unchanged, edited, removed and added units', () => {
  const r = redline(DRAFT, NOTIFIED)
  const kinds = r.segments.map((s) => s.kind)
  assert.equal(kinds[0], 'same')
  assert.ok(kinds.includes('changed'))
  assert.ok(kinds.includes('removed'), 'the parking clause was dropped')
  assert.equal(kinds[kinds.length - 1], 'added', 'the green building clause is new')
  assert.equal(r.truncated, false)
  const removed = r.segments.filter((s) => s.kind === 'removed').flatMap((s) => ('paras' in s ? s.paras : [])).join(' ')
  assert.match(removed, /One car space/)
  const edit = r.segments.find((s) => s.kind === 'changed' && s.before.includes('3.0'))
  assert.ok(edit && edit.kind === 'changed')
  if (edit && edit.kind === 'changed') {
    assert.ok(edit.parts.some((p) => p.op === 'del' && p.text === '3.0'))
    assert.ok(edit.parts.some((p) => p.op === 'ins' && p.text === '4.5'))
    // Rebuilding each side from the parts gives back the two units exactly.
    assert.equal(edit.parts.filter((p) => p.op !== 'ins').map((p) => p.text).join(''), edit.before)
    assert.equal(edit.parts.filter((p) => p.op !== 'del').map((p) => p.text).join(''), edit.after)
  }
})

test('redline lists the numbers that changed, with their words', () => {
  const r = redline(DRAFT, NOTIFIED)
  assert.deepEqual(r.numbers.map((n) => [n.from, n.to]), [[['3.0'], ['4.5']], [['12', '9'], ['15', '12']]])
  assert.match(r.numbers[0].context, /front setback shall be 4\.5 m/)
})

test('identical documents: nothing changed; formatting-only changes ignored', () => {
  const reflowed = DRAFT.replace(/ the /g, '  the\n').replace('Short title', 'SHORT TITLE')
  const r = redline(DRAFT, reflowed)
  assert.equal(r.stats.changed + r.stats.removed + r.stats.added, 0)
  assert.equal(r.stats.unchangedShareA, 1)
  assert.equal(r.stats.unchangedShareB, 1)
  assert.deepEqual(r.numbers, [])
})

test('an unrelated replacement is removed + added, not a word soup', () => {
  const r = redline('Parking: one car space per flat.', 'Fire: two staircases above 15 m height.')
  assert.deepEqual(r.segments.map((s) => s.kind), ['removed', 'added'])
})

test('empty sides', () => {
  assert.deepEqual(redline('', '').segments, [])
  assert.deepEqual(redline('', 'New clause.').segments.map((s) => s.kind), ['added'])
})

test('numbers are single tokens in the word diff', () => {
  assert.deepEqual(tokens('FAR 1.75, fee 1,000 and 12.5%').filter((t) => /\d/.test(t)), ['1.75', '1,000', '12.5%'])
  assert.deepEqual(wordParts('setback 3.0 m', 'setback 4.5 m'), [{ op: 'eq', text: 'setback ' }, { op: 'del', text: '3.0' }, { op: 'ins', text: '4.5' }, { op: 'eq', text: ' m' }])
})

test('a number that only moved is not a number change', () => {
  const r = redline('Pipe diameter 100 mm shall be used for roofs up to 40 sq m.', 'For roofs up to 40 sq m, pipe diameter shall be 100 mm.')
  assert.deepEqual(r.numbers, [])
})

test('compactSame keeps the edges of long unchanged runs', () => {
  const seg = [{ kind: 'same' as const, paras: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }, { kind: 'added' as const, paras: ['x'] }]
  const c = compactSame(seg)
  assert.deepEqual(c[0], { kind: 'same', paras: ['a', 'b', 'f', 'g'], hidden: 3, hiddenAt: 2 })
  assert.deepEqual(c[1], seg[1])
})

test('a rewritten edition falls back to matching by content, fast', () => {
  const a = Array.from({ length: 4000 }, (_, i) => `Old rule ${i} reads exactly like this sentence number ${i}.`).join('\n\n')
  const b = Array.from({ length: 4000 }, (_, i) => (i % 25 === 0 ? `Old rule ${i} reads exactly like this sentence number ${i}.` : `New clause ${i} with different wording entirely ${i * 7}.`)).join('\n\n')
  const t0 = Date.now()
  const r = redline(a, b)
  const ms = Date.now() - t0
  assert.ok(ms < 4000, `took ${ms} ms`)
  assert.equal(r.stats.same, 160)
  assert.equal(r.stats.added, 3840)
  assert.equal(r.stats.removed, 3840)
  if (r.rewritten) assert.equal(r.segments[0].kind, 'removed')
})

test('matchByContent: unchanged by content, removed first', () => {
  assert.deepEqual(matchByContent(['a', 'b', 'c'], ['c', 'x', 'a']), [
    { value: ['b'], added: false, removed: true },
    { value: ['c'], added: false, removed: false },
    { value: ['x'], added: true, removed: false },
    { value: ['a'], added: false, removed: false },
  ])
})
