// Small parts of the exam with the owner's own model: what is read of a file with secrets, what is kept between two starts,
// how many ask at once.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { isDown, markDown, places, watched } from '../../coworkers-lab/exam/line-down'
import { realModel } from '../../coworkers-lab/exam/model'
import { dgxLines, ownModel } from '../../coworkers-lab/exam/own'
import { watchClock } from '../../coworkers-lab/exam/awake'
import { throughPort } from '../../coworkers-lab/exam/inside'
import { readBack } from '../../coworkers-lab/exam/one'
import { noOtherSettings, officeWorks } from '../../coworkers-lab/exam/own-settings'
import { clean, keepSecret } from '../../coworkers-lab/exam/secret'
import { settings } from '../../coworkers-lab/exam/settings'
import { keyOf, SoFar } from '../../coworkers-lab/exam/so-far'

const ENV = { COWORKERS_EXAM_MODEL: 'dgx', DGX_BASE_URL: 'http://localhost:9/v1', DGX_MODEL: 'muse-glimmer-1.5-30b', DGX_API_KEY: 'pretend-key-5511' }
const inFolder = (run: (dir: string) => void): void => { const dir = mkdtempSync(path.join(tmpdir(), 'own-')); try { run(dir) } finally { rmSync(dir, { recursive: true, force: true }) } }

test('of a file with many secrets only the three lines of the model are read', () => {
  inFolder((dir) => {
    const f = path.join(dir, 'env.txt')
    writeFileSync(f, 'DATABASE_URL="postgres://u:secret@h/x"\r\nDGX_BASE_URL="http://localhost:8806/v1"\r\nDGX_MODEL=muse-glimmer-1.5-30b\r\nDGX_API_KEY=\'from-the-file-77\'\r\nDGX_OTHER=no\r\n# DGX_MODEL=old\r\n')
    assert.deepEqual(dgxLines({ COWORKERS_EXAM_DGX_FILE: f }), { DGX_BASE_URL: 'http://localhost:8806/v1', DGX_MODEL: 'muse-glimmer-1.5-30b', DGX_API_KEY: 'from-the-file-77' })
    assert.equal(dgxLines({ COWORKERS_EXAM_DGX_FILE: f, DGX_MODEL: 'muse-glimmer-1.6', DGX_API_KEY: ' ' }).DGX_MODEL, 'muse-glimmer-1.6')
    assert.equal(dgxLines({ COWORKERS_EXAM_DGX_FILE: f, DGX_API_KEY: ' ' }).DGX_API_KEY, 'from-the-file-77')
  })
})

test('the setting dgx gives the row of the core, with at most 24 jobs and six questions at once', () => {
  const m = realModel('dgx', ENV)!
  assert.deepEqual([m.name, m.settings.atOnce, m.reads, m.writes, m.own !== undefined], ['muse-glimmer-1.5-30b', 8, 64_000, 16_000, true])
  assert.throws(() => realModel('dgx', { ...ENV, DGX_API_KEY: '' }), /not set: DGX_API_KEY/)
  assert.throws(() => realModel('dgx', { ...ENV, DGX_BASE_URL: 'https://ai.example/v1' }), /must be on this computer/)
  const s = settings(ENV)
  assert.deepEqual([s.worker, s.workerName, s.lanes, s.model!.own!.most], ['model', 'muse-glimmer-1.5-30b', 24, 6])
  assert.throws(() => settings({ ...ENV, COWORKERS_EXAM_LANES: '25' }), /at most 24 jobs at once/)
  // Two runs beside each other share the questions. The part can only be smaller.
  assert.equal(settings({ ...ENV, COWORKERS_EXAM_PLACES: '2' }).model!.own!.most, 2)
  for (const wrong of ['0', '7', '1.5', 'many']) assert.throws(() => realModel('dgx', { ...ENV, COWORKERS_EXAM_PLACES: wrong }), /a number from 1 to 6/, wrong)
  assert.ok(!JSON.stringify({ ...s, model: { ...s.model } }).includes('pretend-key-5511'))
})

test('the setting qwen gives the other model: no key, one at a time, and only in the hours the DGX is off', async () => {
  const day = { COWORKERS_EXAM_MODEL: 'qwen', QWEN_BASE_URL: 'http://127.0.0.1:9/v1', QWEN_MODEL: 'qwen3.8-27b-q4_k_m' }
  const s = settings(day)
  assert.deepEqual([s.workerName, s.lanes, s.model!.own!.most, s.model!.reads < 20_000, s.model!.settings.atOnce], ['qwen3.8-27b-q4_k_m', 3, 1, true, 1])
  assert.throws(() => settings({ ...day, COWORKERS_EXAM_LANES: '4' }), /at most 3 jobs at once/)
  assert.throws(() => realModel('qwen', { ...day, QWEN_BASE_URL: 'http://192.0.2.7:8000/v1' }), /must be on this computer/)
  const at = async (name: 'dgx' | 'qwen', clock: string): Promise<string> => { const st = await ownModel(name, name === 'dgx' ? ENV : day, { now: () => Date.parse(`2027-01-02T${clock}:00+05:30`) }).own.state(); return st.on ? 'on' : st.why }
  assert.match(await at('qwen', '18:07'), /is not ours at this time of day\. We may ask it from 8:55 am to 6:07 pm/)
  assert.match(await at('qwen', '08:54'), /is not ours/)
  assert.match(await at('qwen', '08:55'), /does not answer.*tunnel/)
  assert.match(await at('dgx', '08:55'), /is off at this time of day\. It is on from 6:07 pm to 8:55 am/)
  assert.match(await at('dgx', '18:07'), /does not answer.*connector window/)
})

test('a second start knows what is done; another program begins anew; a half line is not trusted', () => {
  inFolder((dir) => {
    const same = { commit: 'abcdef12', program: 'p1', worker: 'big model', set: 'open' }
    const a = SoFar.open(dir, same, '2027-01-02T10:00')
    a.put('one', { pass: true, n: undefined })
    a.put('two', [1, 2])
    appendFileSync(a.file, '{"key":"three","value":{"pa')
    const b = SoFar.open(dir, same, '2027-01-02T20:00')
    assert.deepEqual([b.size, b.get('one'), b.get('two'), b.has('three')], [2, { pass: true }, [1, 2], false])
    b.put('three', 3)
    assert.equal(SoFar.open(dir, same, '2027-01-03T20:00').get('three'), 3)
    // What is given out may be changed by who takes it, and stays as it was here.
    b.get<number[]>('two').push(9)
    assert.deepEqual(b.get('two'), [1, 2])
    const c = SoFar.open(dir, { ...same, program: 'p2' }, '2027-01-04T20:00')
    assert.equal(c.size, 0)
    assert.match(c.told, /begins anew/)
    assert.equal(readdirSync(dir).length, 2, 'the old answers are put aside, not thrown away')
    c.close(path.join(dir, 'result'))
    assert.deepEqual(readdirSync(dir).filter((f) => f.startsWith('result')), ['result-runs.jsonl'])
    assert.throws(() => SoFar.open(dir, { ...same, commit: 'abcdef12-changed' }, 'x'), /commit them first/)
  })
  assert.notEqual(keyOf({ kind: 'job', run: 1 }), keyOf({ kind: 'job', run: 2 }))
})

test('the settings of the real program never come along with the database client', async () => {
  const env: Record<string, string | undefined> = { COWORKERS_EXAM_MODEL: 'dgx' }
  const loads = (more: Record<string, string>) => (): { $disconnect: () => Promise<void> } => { Object.assign(env, more); return { $disconnect: async () => {} } }
  await noOtherSettings('postgres://x@127.0.0.1:1/x', env, loads({}))
  await assert.rejects(noOtherSettings('postgres://x@127.0.0.1:1/x', env, loads({ DATABASE_URL: 'the-live-one', SMTP_PASS: 'very-secret' })), (e: unknown) => e instanceof Error && /loaded 2 settings/.test(e.message) && !/live-one|very-secret|SMTP/.test(e.message))
  assert.deepEqual(env, { COWORKERS_EXAM_MODEL: 'dgx' }, 'and they are gone again')
})

test('the exam does not begin where no documents can be made', async () => {
  await officeWorks()
  await assert.rejects(officeWorks({ open: async () => ({ ok: false, why: 'cannot-be-opened' }) }), /no word file can be made here \(cannot-be-opened\)/)
  await assert.rejects(officeWorks({ open: async (w) => ({ ok: true, value: w.do === 'make' ? { bytes: new Uint8Array(3) } : { text: '' } }) }), /it came back empty/)
})

test('a file the exam cannot open is tried again, and then the run is no result: it is never a mark against the coworker', async () => {
  let n = 0
  const opens = (after: number) => ({ open: async () => (++n > after ? { ok: true as const, value: { text: 'Mango Grove' } } : { ok: false as const, why: 'took-too-long' }) })
  assert.equal(await readBack('a.docx', 'docx', Buffer.from('x'), opens(3), 1), 'Mango Grove')
  assert.equal(n, 4)
  n = 0
  await assert.rejects(readBack('a.docx', 'docx', Buffer.from('x'), opens(9), 1), /the exam could not open a\.docx \(took-too-long\)/)
  assert.equal(n, 4)
})

test('the lanes share several ways to the same far database', () => {
  const url = 'postgresql://a@127.0.0.1:15433/cw_1?connection_limit=3&connect_timeout=60'
  assert.equal(throughPort(url, [], 5), url)
  assert.deepEqual([0, 1, 2].map((i) => new URL(throughPort(url, [15434, 15435], i)).port), ['15434', '15435', '15434'])
  assert.equal(new URL(throughPort(url, [15434], 0)).search, '?connection_limit=3&connect_timeout=60')
  assert.deepEqual(settings({ ...ENV, COWORKERS_EXAM_DB_PORTS: '15434,15435' }).dbPorts, [15434, 15435])
  assert.throws(() => settings({ ...ENV, COWORKERS_EXAM_DB_PORTS: '15434;rm' }), /COWORKERS_EXAM_DB_PORTS/)
})

test('the clock shows when this computer slept in the middle of a job', () => {
  let t = 0
  const c = watchClock(5_000, () => t)
  t = 5_000 + 61 * 60_000
  assert.equal(c.end(), 61 * 60_000)
  const quick = watchClock(5_000, () => 7)
  assert.equal(quick.end(), 0)
})

test('a key is taken out in every form it may come back in', () => {
  keepSecret('k/"9&secret')
  for (const form of ['k/"9&secret', JSON.stringify({ a: 'k/"9&secret' }), `?key=${encodeURIComponent('k/"9&secret')}`]) assert.ok(!/9&secret|9%26secret/.test(clean(form)), clean(form))
  assert.equal(clean('nothing here'), 'nothing here')
})

test('places: never more than so many, who leaves the line takes none, a failed one gives its place back', async () => {
  const enter = places(2)
  let [now, most] = [0, 0]
  const work = (fail = false) => async (): Promise<void> => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 5)); now--; if (fail) throw new Error('no') }
  const never = new AbortController().signal
  const gone = new AbortController()
  const all = [...Array.from({ length: 7 }, (_, i) => enter(never, work(i % 3 === 0)).catch(() => {})), assert.rejects(enter(gone.signal, () => assert.fail('it had left')))]
  gone.abort(new Error('left'))
  await Promise.all(all)
  assert.equal(most, 2)
  most = 0
  await Promise.all([enter(never, work()), enter(never, work()), enter(never, work())])
  assert.deepEqual([most, now], [2, 0], 'both places are free again')
})

test('only the task whose line broke is told so', async () => {
  const task = (breaks: boolean) => async (): Promise<boolean> => { await new Promise((r) => setTimeout(r, 2)); if (breaks) markDown('gone'); await new Promise((r) => setTimeout(r, 5)); return isDown() }
  assert.deepEqual(await Promise.all([watched(task(true)), watched(task(false))]), [{ got: true, error: null, down: 'gone' }, { got: false, error: null, down: null }])
  assert.equal(isDown(), false)
})

test('the one command says off, ends with 3 and shows no key', () => {
  inFolder((dir) => {
    // It stops before it needs a database, so an address where none is will do.
    const run = (more: Record<string, string>): { code: number | null; said: string } => {
      const r = spawnSync(process.execPath, ['--import', 'tsx', 'tests/coworkers-lab/exam/run.ts'], { encoding: 'utf8', timeout: 100_000, env: { ...process.env, ...ENV, COWORKERS_TEST_DATABASE_URL: 'postgresql://nobody@127.0.0.1:1/none', COWORKERS_EXAM_OUT: dir, COWORKERS_EXAM_COMMIT: 'abcdef1234', ...more } })
      return { code: r.status, said: r.stdout + r.stderr }
    }
    const off = run({})
    assert.equal(off.code, 3, off.said)
    assert.match(off.said, /(?:is off at this time of day\. It is on from 6:07 pm to 8:55 am|does not answer, though it should be on now)[^]*Start the same command again later/)
    const none = run({ DGX_API_KEY: '' })
    assert.deepEqual([none.code, none.said.includes('not set: DGX_API_KEY')], [2, true])
    for (const x of [off.said, none.said, ...readdirSync(dir).map((f) => readFileSync(path.join(dir, f), 'utf8'))]) assert.ok(!x.includes(ENV.DGX_API_KEY))
  })
})
