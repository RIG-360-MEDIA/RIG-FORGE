import { test } from 'node:test'
import assert from 'node:assert/strict'

import { progress } from '../../../lib/rag/forge-door/early'
import { parseState } from '../../../lib/rag/forge-door/reply'

const page = { origin: 'law', piece: 7, paper: 'Made-up building rules', page: 3 }

test('the ticket may carry pages that fit; without them or with broken ones it still reads', () => {
  const state = (more: object): unknown => parseState({ state: 'working', steps: [], ...more })
  assert.equal((state({ pages: [page] }) as { pages: unknown[] }).pages.length, 1)
  assert.deepEqual((state({}) as { pages: unknown[] }).pages, [])
  assert.deepEqual((state({ pages: [{ nonsense: true }] }) as { pages: unknown[] }).pages, [])
})

test('the screen gets at most four library pages, as links of this app, and hears of a later list', () => {
  const sent: Record<string, unknown>[] = []
  const tell = progress((frame) => { sent.push(frame) })
  tell([], [{ ...page, origin: 'office' }, ...[1, 2, 3, 4, 5].map((piece) => ({ ...page, piece }))] as never)
  tell([], [{ ...page, piece: 9 }] as never)
  const first = sent[0]!.pages as { name: string; link: string }[]
  assert.equal(first.length, 4)
  assert.deepEqual(first[0], { name: 'Made-up building rules, page 3', link: '/api/forge-door/page?origin=law&piece=1&page=3' })
  assert.equal((sent[1]!.pages as unknown[]).length, 1)
})
