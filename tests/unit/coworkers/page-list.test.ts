// The list for whoever builds the page is made from the code. An address that is new, or takes something else, must be in it.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

test('the list of what a page can use fits the code', () => {
  const r = spawnSync(process.execPath, ['scripts/coworkers/page-list.mjs', '--check'], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
})
