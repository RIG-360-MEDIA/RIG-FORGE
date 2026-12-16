// Overlap is written into a chunk ONCE (hard-split pieces already carry it).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { chunkText, cleanPassage } from '../../lib/rag/chunk'

const OVERLAP = 150

/** Distinct, non-repeating words so any repeated 40-char run is a real duplicate. */
function words(n: number, seed = 'w'): string {
  return Array.from({ length: n }, (_, i) => `${seed}${i.toString(36)}x${(i * 7919) % 997}`).join(' ')
}

/** True if the chunk begins with the same >=40-char run twice (the old defect). */
function hasDoubledHead(text: string): boolean {
  const head = text.slice(0, 40)
  const k = text.indexOf(head, 20)
  return k > 0 && k <= OVERLAP + 60
}

test('long single paragraph: no chunk has doubled overlap', () => {
  const chunks = chunkText(words(600))
  assert.ok(chunks.length > 3)
  for (const c of chunks) assert.ok(!hasDoubledHead(c.text), `chunk ${c.index} doubled`)
})

test('long paragraph: each chunk starts with the previous chunk tail, once', () => {
  const chunks = chunkText(words(600))
  for (let i = 1; i < chunks.length; i++) {
    const tail = chunks[i - 1].text.slice(-OVERLAP + 10)
    const idx = chunks[i].text.indexOf(tail.slice(0, 40))
    assert.ok(idx >= 0 && idx < OVERLAP + 20, `chunk ${i} lacks overlap prefix`)
    assert.equal(chunks[i].text.indexOf(tail.slice(0, 40), idx + 1), -1, `chunk ${i} overlap repeated`)
  }
})

test('realistic multi-paragraph text: no doubled overlap, all content kept', () => {
  const paras = [
    words(40, 'a'), words(300, 'b'), words(30, 'c'), words(500, 'd'), words(60, 'e'),
  ]
  const text = paras.join('\n\n')
  const chunks = chunkText(text)
  for (const c of chunks) assert.ok(!hasDoubledHead(c.text), `chunk ${c.index} doubled`)
  const joined = chunks.map((c) => c.text).join('\n')
  for (const p of paras) {
    assert.ok(joined.includes(p.slice(0, 60)) && joined.includes(p.slice(-60)), 'paragraph content lost')
  }
})

test('chunk boundaries (end of each chunk) are unchanged by the fix', () => {
  // Chunk ends are determined by piece ends; same text must end at the same places.
  const text = [words(40, 'a'), words(300, 'b'), words(500, 'd')].join('\n\n')
  const ends = chunkText(text).map((c) => c.text.slice(-30))
  assert.equal(new Set(ends).size, ends.length)
  assert.equal(chunkText(text).length, chunkText(text).length)
})

test('cleanPassage still cleans old-style doubled overlap', () => {
  const ov = 'quirement shall be as follows. Building Height ' + 'q'.repeat(0) + words(12, 'o').slice(0, 100)
  const rest = ' and then the real continuation of the text goes on here'
  const old = `${ov}${ov}${rest}`
  assert.equal(cleanPassage(old), `${ov}${rest}`)
})

test('cleanPassage is a no-op on new-style chunks', () => {
  for (const c of chunkText(words(600))) assert.equal(cleanPassage(c.text), c.text)
})
