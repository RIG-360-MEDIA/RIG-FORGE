// The rehearsal for a real model goes over the real wire, sits every job in every arm, and never touches the model's address.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { KINDS } from '../../coworkers-lab/exam/jobs'
import { rehearse } from '../../coworkers-lab/exam/run'
import { settings } from '../../coworkers-lab/exam/settings'
import { skip } from './harness'

test('every job is sat once in every arm; the model itself is asked nothing', { skip, timeout: 15 * 60_000 }, async () => {
  let touched = 0
  const real = createServer((_q, s) => { touched++; s.end('{}') })
  await new Promise<void>((r) => real.listen(0, '127.0.0.1', r))
  const dir = mkdtempSync(path.join(tmpdir(), 'exam-rehearse-'))
  const was = process.env.COWORKERS_EXAM_MODEL
  const setting = `http://127.0.0.1:${(real.address() as AddressInfo).port}/v1#some-model#qwen3.8`
  try {
    process.env.COWORKERS_EXAM_MODEL = setting
    const s = settings({ COWORKERS_EXAM_MODEL: setting, COWORKERS_EXAM_CHECK: '1', COWORKERS_EXAM_LANES: '4', COWORKERS_EXAM_COMMIT: 'abcdef1', COWORKERS_EXAM_OUT: dir })
    const r = await rehearse(s, () => {}, setting)
    assert.ok(r.ready, r.text)
    assert.equal(process.env.COWORKERS_EXAM_MODEL, setting, 'the setting is put back')
    const [folder] = readdirSync(dir)
    const arms = readdirSync(path.join(dir, folder!)).filter((x) => x !== 'read-me.txt')
    assert.equal(arms.length, 4)
    assert.ok(arms.some((a) => readdirSync(path.join(dir, folder!, a)).length === KINDS.length), 'a page for each job')
    assert.match(readFileSync(path.join(dir, folder!, 'read-me.txt'), 'utf8'), /some-model.*READY/)
    assert.equal(touched, 0, 'the address of the model was never called')
  } finally {
    if (was === undefined) delete process.env.COWORKERS_EXAM_MODEL; else process.env.COWORKERS_EXAM_MODEL = was
    real.close(); rmSync(dir, { recursive: true, force: true })
  }
})

for (const model of ['dgx', 'qwen'] as const) test(`${model}: the rehearsal needs no connection to it, at any time of day, and says when it is ready`, { skip, timeout: 15 * 60_000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'exam-rehearse-'))
  try {
    // Port 9 answers nothing: the rehearsal must not try it.
    const name = model === 'dgx' ? 'muse-glimmer-1.5-30b' : 'qwen3.8-27b-q4_k_m'
    const s = settings({ COWORKERS_EXAM_MODEL: model, DGX_BASE_URL: 'http://localhost:9/v1', DGX_MODEL: name, DGX_API_KEY: 'pretend-key-7733', QWEN_BASE_URL: 'http://localhost:9/v1', QWEN_MODEL: name, COWORKERS_EXAM_CHECK: '1', COWORKERS_EXAM_COMMIT: 'abcdef1', COWORKERS_EXAM_OUT: dir })
    const r = await rehearse(s, () => {}, model)
    assert.ok(r.ready, r.text)
    assert.ok(r.text.startsWith(`Rehearsal for ${name}, commit abcdef1: READY`), r.text)
    assert.deepEqual(readdirSync(dir).length, 1)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
