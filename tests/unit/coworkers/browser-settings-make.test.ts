// The settings of the own browser are made once, on the computer where it will run: two keys, no secret on the screen.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { readSettingsFile } from '../../../coworkers/browser/settings'
import { publicHalf } from '../../../lib/coworkers/browser-ticket'
import { pair } from '../../coworkers-lab/browser-kit'

test('made once, good at once, only public halves in it, and nothing secret is printed', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'browser-settings-'))
  try {
    const worker = pair()
    writeFileSync(path.join(dir, 'worker.env'), `A=1\nCOWORKERS_COMMAND_KEY=${worker.pub}\nCOWORKERS_COMMAND_PRIVATE_KEY=${worker.priv}\n`)
    const make = () => spawnSync(process.execPath, ['--import', 'tsx', 'coworkers/browser/service/make-settings.mts', dir, 'forge.example.com', path.join(dir, 'worker.env')], { encoding: 'utf8' })
    const first = make()
    assert.equal(first.status, 0, first.stderr)
    const read = readSettingsFile(path.join(dir, 'browser.json'))
    assert.ok(read.ok, JSON.stringify(read))
    const secret = readFileSync(path.join(dir, 'browser-web-key.txt'), 'utf8')
    if (read.ok) assert.deepEqual([read.settings.workerKey, read.settings.webKey, read.settings.address, read.settings.sandbox], [worker.pub, publicHalf(secret), '127.0.0.1', true])
    for (const s of [secret, worker.priv]) assert.ok(!`${first.stdout}${first.stderr}${readFileSync(path.join(dir, 'browser.json'), 'utf8')}`.includes(s))
    const again = make()
    assert.equal(again.status, 1)
    assert.match(again.stderr, /already/)
    assert.equal(readFileSync(path.join(dir, 'browser-web-key.txt'), 'utf8'), secret)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
