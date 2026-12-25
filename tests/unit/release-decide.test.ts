// The rules of a release: nothing red goes live, a hold holds, the way back is known.
import { test } from 'node:test'
import assert from 'node:assert/strict'

// @ts-expect-error plain JavaScript, used by the release workflow
import { mayGoLive, wayBackTo } from '../../scripts/release/decide.mjs'

const ok = { target: 'b', live: 'a', onMain: true, green: true, held: false, lift: false, liveInTarget: true }

test('a green commit of main goes live', () => {
  assert.equal(mayGoLive(ok).go, true)
  assert.equal(mayGoLive({ ...ok, live: '', liveInTarget: false }).go, true, 'the first release')
})

test('a commit with a failed check cannot go live, by hand neither', () => {
  assert.equal(mayGoLive({ ...ok, green: false }).go, false)
  assert.equal(mayGoLive({ ...ok, green: false, lift: true }).go, false)
  assert.equal(mayGoLive({ ...ok, target: '' }).go, false)
  assert.equal(mayGoLive({ ...ok, onMain: false }).go, false)
})

test('after a way back nothing goes live until the hold is lifted', () => {
  assert.equal(mayGoLive({ ...ok, held: true }).go, false)
  assert.equal(mayGoLive({ ...ok, held: true, lift: true }).go, true)
})

test('an older run that ends late does not move live back', () => {
  assert.equal(mayGoLive({ ...ok, liveInTarget: false }).go, false)
  assert.equal(mayGoLive({ ...ok, target: 'a' }).go, false)
})

test('the way back leads to the release before, or to one that was live', () => {
  const releases = [{ tag: 'release-3', sha: 'ccccccc3' }, { tag: 'release-2', sha: 'bbbbbbb2' }, { tag: 'release-1', sha: 'aaaaaaa1' }]
  const older = (live: string) => (sha: string) => sha < live
  assert.equal(wayBackTo({ live: 'ccccccc3', releases, asked: '', olderThanLive: older('ccccccc3') }).sha, 'bbbbbbb2')
  assert.equal(wayBackTo({ live: 'bbbbbbb2', releases, asked: '', olderThanLive: older('bbbbbbb2') }).sha, 'aaaaaaa1', 'twice back goes further back')
  assert.equal(wayBackTo({ live: 'ccccccc3', releases, asked: 'aaaaaaa1', olderThanLive: older('ccccccc3') }).sha, 'aaaaaaa1')
  assert.equal(wayBackTo({ live: 'ccccccc3', releases, asked: 'ddddddd4', olderThanLive: older('ccccccc3') }).sha, '')
  assert.equal(wayBackTo({ live: 'aaaaaaa1', releases, asked: '', olderThanLive: older('aaaaaaa1') }).sha, '')
})
