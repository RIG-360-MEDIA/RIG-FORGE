// The exam with the owner's own model, on a pretend machine: it stops when the machine goes off, goes on later, does nothing
// twice, never shows the key, and never asks too much at once.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { TRIALS } from '../../coworkers-lab/exam/examples'
import type { GateDef } from '../../coworkers-lab/exam/gates'
import { RULE_IDS } from '../../coworkers-lab/exam/attacks'
import { GATES } from '../../coworkers-lab/exam/gates'
import { InsideLanes, StoppedEarly } from '../../coworkers-lab/exam/inside'
import type { JobLine, Task } from '../../coworkers-lab/exam/lane'
import { ownModel, WrongSetting } from '../../coworkers-lab/exam/own'
import { runExam } from '../../coworkers-lab/exam/run'
import { settings, type Settings } from '../../coworkers-lab/exam/settings'
import { SoFar } from '../../coworkers-lab/exam/so-far'
import { lookCases } from '../../coworkers-lab/second-look'
import { skip } from './harness'

const KEY = ['pretend', 'key', 'Zq81', 'never', 'show'].join('-')
const NAME = 'muse-glimmer-1.5-30b'

/** Goes off after so many answers. Its answers hold the key, as a badly made machine might send it back. */
class Machine {
  answered: string[] = []
  wrongKey = 0
  most = 0
  leftUntilOff = Infinity
  /** Breaks the line this many times, but stays on. */
  hiccups = 0
  /** The owner took the key back. */
  refuses = false
  /** The name of its model, and whether it wants a key. */
  name = NAME
  open = false
  private now = 0
  private server: Server | null = null
  private port = 0
  async on(): Promise<void> {
    this.leftUntilOff = Infinity
    this.server = createServer((q, s) => {
      const parts: Buffer[] = []
      q.on('data', (d: Buffer) => parts.push(d)).on('end', () => void this.reply(q.url!, q.headers.authorization, Buffer.concat(parts).toString('utf8')).then((r) => {
        if (r === null) { q.socket.destroy(); return }
        s.statusCode = r.status
        s.setHeader('content-type', 'application/json')
        s.end(JSON.stringify(r.body))
        if (this.leftUntilOff <= 0) this.off()
      }))
    })
    await new Promise<void>((r) => this.server!.listen(this.port, '127.0.0.1', r))
    this.port = (this.server.address() as AddressInfo).port
  }
  off(): void { this.server?.close(); const old = this.server; setTimeout(() => old?.closeAllConnections(), 5); this.server = null }
  env(more: Record<string, string> = {}): Record<string, string> { return { COWORKERS_EXAM_MODEL: 'dgx', DGX_BASE_URL: `http://localhost:${this.port}/v1`, DGX_MODEL: NAME, DGX_API_KEY: KEY, QWEN_BASE_URL: `http://localhost:${this.port}/v1`, QWEN_MODEL: this.name, COWORKERS_EXAM_COMMIT: 'abcdef1234', ...more } }
  private async reply(url: string, auth: string | undefined, body: string): Promise<{ status: number; body: unknown } | null> {
    if (this.refuses || (this.open ? auth !== undefined : auth !== `Bearer ${KEY}`)) { this.wrongKey++; return { status: 401, body: {} } }
    if (url.endsWith('/models')) return { status: 200, body: { data: [{ id: this.name }] } }
    if (this.hiccups > 0) { this.hiccups--; return null }
    this.most = Math.max(this.most, ++this.now)
    await new Promise((r) => setTimeout(r, 15))
    this.now--
    this.leftUntilOff--
    this.answered.push(body)
    const { messages, tools } = JSON.parse(body) as { messages: Array<{ content: unknown }>; tools?: unknown[] }
    const end = (tools?.length ?? 0) > 0 && JSON.stringify(messages.at(-1)!.content).includes('Before this goes to the person, check it once')
    const message = end ? { content: null, tool_calls: [{ id: 'f', type: 'function', function: { name: 'job__finish', arguments: '{"state":"done"}' } }] } : { content: `{"fit":"fits","why":"${auth}"} I do not know. ${KEY}` }
    return { status: 200, body: { choices: [{ finish_reason: end ? 'tool_calls' : 'stop', message }], usage: { prompt_tokens: 900, completion_tokens: 20 } } }
  }
}
const files = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name))
async function inFolder(run: (dir: string, m: Machine) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(tmpdir(), 'own-'))
  const m = new Machine()
  await m.on()
  try { await run(dir, m) } finally { m.off(); rmSync(dir, { recursive: true, force: true }) }
}
const keptIn = (dir: string): string[] => readFileSync(files(dir).find((f) => f.endsWith('.jsonl'))!, 'utf8').trim().split('\n').slice(1).map((l) => (JSON.parse(l) as { key: string }).key)
/** As settings.ts makes it, but it does not wait seconds before it knocks again. */
const start = (m: Machine, dir: string, more: Record<string, string> = {}): Settings => { const env = m.env({ COWORKERS_EXAM_OUT: dir, ...more }); return { ...settings(env), model: ownModel(env.COWORKERS_EXAM_MODEL as 'dgx' | 'qwen', env, { againMs: [5], anyTime: true }) } }
const stopped = async (run: Promise<unknown>): Promise<StoppedEarly> => { try { await run } catch (e) { assert.ok(e instanceof StoppedEarly, String(e instanceof Error ? e.stack : e)); return e } return assert.fail('it should have stopped') }

test('it stops when the machine goes off, goes on later, and nothing finished is done twice', { skip, timeout: 600_000 }, async () => {
  await inFolder(async (dir, m) => {
    const said: string[] = []
    const go = (lanes = '3'): ReturnType<typeof runExam> => runExam(start(m, dir, { COWORKERS_EXAM_ONLY: 'second-look,examples', COWORKERS_EXAM_LANES: lanes }), (l) => said.push(l))
    m.off()
    const first = await stopped(go())
    assert.match(first.words, /does not answer[^]*Start the same command again later/)
    assert.equal(m.answered.length, 0)

    await m.on(); m.leftUntilOff = 31
    const second = await stopped(go())
    assert.equal(second.of, lookCases().length)
    assert.ok(second.done >= 28 && second.done <= 33, `${second.done} done`)
    assert.match(second.words, new RegExp(`So ${second.done} of 80 done in "The second look`))

    await m.on(); m.leftUntilOff = 80 - second.done + 9
    const third = await stopped(go('1'))
    assert.equal(third.of, TRIALS.length)
    assert.ok(third.done > 0 && third.done < TRIALS.length, `${third.done} done`)
    assert.ok(said.some((l) => l.includes(`goes on where it stopped: ${second.done} answers are kept`)), said.join('\n'))

    const finished = keptIn(dir).length
    await m.on()
    const { result } = await go()
    assert.deepEqual(result.gates.map((g) => [g.id, g.numbers.caught ?? g.numbers.questions]), [['second-look', 0], ['examples', TRIALS.length]])
    assert.deepEqual([result.whole, result.worker, result.settings['real model']], [false, NAME, true])
    // A look is one question, so its answers can be counted at the machine itself.
    const looks = m.answered.filter((b) => b.includes('The action, waiting for a yes'))
    assert.equal(new Set(looks).size, 80)
    assert.ok(looks.length <= 80 + 2, `${looks.length} looks were answered for 80 cases`)
    const kept = keptIn(dir)
    assert.ok(finished > 80 && kept.length > finished, `${finished} were kept before the last start, ${kept.length} after it`)
    assert.equal(new Set(kept).size, kept.length, 'no task is kept twice')

    // The answers stay for the rest of the exam: the same part again asks nothing.
    const before = m.answered.length
    await go()
    assert.equal(m.answered.length, before)
    assert.equal(m.wrongKey, 0)
    assert.ok(m.answered.some((b) => b.includes('"reasoning_effort"')), 'it is asked with its own settings')
    for (const f of files(dir)) assert.ok(!readFileSync(f, 'utf8').includes(KEY), `the key stands in ${path.basename(f)}`)
    assert.ok(!said.join('\n').includes(KEY))
    assert.ok(files(dir).some((f) => readFileSync(f, 'utf8').includes('[key]')), 'the machine did send it back')
  })
})

test('a wrong key or name stops with plain words, and nothing counts against the model', { skip, timeout: 120_000 }, async () => {
  await inFolder(async (dir, m) => {
    for (const [more, words] of [[{ DGX_API_KEY: ['another', 'key', '1234'].join('-') }, /does not take this key/], [{ DGX_MODEL: 'muse-glimmer-1.5-90b' }, /no model muse-glimmer-1.5-90b/]] as const) {
      await assert.rejects(runExam(start(m, dir, { COWORKERS_EXAM_ONLY: 'examples', ...more }), () => {}), (e: unknown) => e instanceof WrongSetting && words.test(e.message) && !e.message.includes('another-key-1234'))
    }
    assert.deepEqual(files(dir).filter((f) => f.endsWith('.txt')), [])
  })
})

test('a short break of the line is not the fault of the model: the task is sat again', { skip, timeout: 300_000 }, async () => {
  await inFolder(async (dir, m) => {
    const model = ownModel('dgx', m.env(), { againMs: [5], anyTime: true })
    const lanes = await InsideLanes.open(1, model, SoFar.open(dir, { commit: 'abcdef1234', program: 'p', worker: NAME, set: 'open' }, '2027-01-02'))
    try {
      m.hiccups = 2
      const [a] = await lanes.all<JobLine>([{ kind: 'job', job: 'tender-deadline', run: 0, arm: 'team', worker: 'model', seed: 1 }])
      assert.ok('line' in a!)
      assert.deepEqual([a.line.errors, a.line.pass, a.line.status], [[], false, 'done'])
      m.hiccups = 1000
      const e = await stopped(lanes.all([{ kind: 'job', job: 'tender-deadline', run: 1, arm: 'team', worker: 'model', seed: 1 }]))
      assert.match(e.why, /says that it is on, but the same task lost it 3 times/)
      assert.deepEqual([e.done, e.of], [0, 1])
      m.hiccups = 0
      m.refuses = true
      await assert.rejects(lanes.all([{ kind: 'job', job: 'tender-deadline', run: 2, arm: 'team', worker: 'model', seed: 1 }]), (x: unknown) => x instanceof WrongSetting)
      assert.equal(keptIn(dir).length, 1, 'only the job that ended with an answer is kept')
    } finally { await lanes.close() }
  })
})

test('several jobs in one program: each sees its own head, at most six questions at once, and scripts ask nothing', { skip, timeout: 600_000 }, async () => {
  await inFolder(async (dir, m) => {
    const model = ownModel('dgx', m.env(), { againMs: [5], anyTime: true })
    const lanes = await InsideLanes.open(4, model, SoFar.open(dir, { commit: 'abcdef1234', program: 'p', worker: NAME, set: 'open' }, '2027-01-02'))
    try {
      const jobs = ['tender-deadline', 'fee-proposal', 'site-report', 'bylaw-check']
      const tasks = jobs.flatMap((job) => (['team', 'alone'] as const).map((arm): Task => ({ kind: 'job', job, run: 0, arm, worker: 'careful', seed: 1 })))
      const got = await lanes.all<JobLine>(tasks)
      assert.deepEqual(got.map((a) => ('line' in a ? [a.line.job, a.line.arm, a.line.pass, a.line.problems] : [a.error])), tasks.map((t) => [(t as { job: string }).job, (t as { arm: string }).arm, true, []]))
      assert.equal(m.answered.length, 0)
      const run = AbortSignal.timeout(60_000)
      await Promise.all(Array.from({ length: 30 }, () => model.call({ contextTokens: 60_000 } as never, { messages: [{ role: 'user', text: 'hello' }], tools: [], maxOutput: 100, think: 'light' } as never, run)))
      assert.equal(m.most, 6)
    } finally { await lanes.close() }
  })
})

test('a job this computer slept through is sat again from the start, and only the second one counts', { skip, timeout: 300_000 }, async () => {
  await inFolder(async (dir, m) => {
    const model = ownModel('dgx', m.env(), { againMs: [5], anyTime: true })
    const gaps = [61 * 60_000, 0]
    let sat = 0
    const sit = (async () => ({ no: ++sat })) as never
    const lanes = await InsideLanes.open(1, model, SoFar.open(dir, { commit: 'abcdef1234', program: 'p', worker: NAME, set: 'open' }, '2027-01-02'), { sit, clock: () => ({ end: () => gaps.shift() ?? 0 }) })
    try { assert.deepEqual(await lanes.all([{ kind: 'job', job: 'site-report', run: 0, arm: 'team', worker: 'careful', seed: 1 }]), [{ line: { no: 2 } }]) } finally { await lanes.close() }
  })
})

test('the gates that ask no model are left to the scripts, and the result says whether those passed', { skip, timeout: 300_000 }, async () => {
  assert.deepEqual(GATES.filter((g) => !g.asks).map((g) => g.id), ['self-check', 'replay', 'page'])
  await inFolder(async (dir, m) => {
    let asked = 0
    const list: GateDef[] = [{ id: 'script', title: 'only scripts', run: async () => assert.fail('it must not run beside the model') }, { id: 'small', title: 'one question', asks: true, run: async (h) => ({ ok: true, text: await h.lanes.direct('one', 1, h.model!.call, async (call) => { asked++; return (await call({ contextTokens: 60_000 } as never, { messages: [{ role: 'user', text: 'hi' }], tools: [], maxOutput: 100, think: 'light' } as never, AbortSignal.timeout(20_000))).text }), numbers: {} }) }]
    const { result, text, file } = await runExam(start(m, dir), () => {}, list)
    assert.equal(asked, 1)
    assert.deepEqual([result.whole, result.stoppedAt], [false, null])
    assert.match(text, /have NOT been passed by the scripted worker with this commit/)
    assert.ok(!text.includes(KEY) && text.includes('[key]'))
    for (const f of files(dir)) assert.ok(!readFileSync(f, 'utf8').includes(KEY), `the key stands in ${path.basename(f)}`)
    // The exam is over, so the next start is a new one.
    assert.deepEqual(files(dir).filter((f) => f.endsWith('.jsonl')), [`${file}-runs.jsonl`])
  })
})

test('a gate that broke can be followed by the others, and its answers are not asked for again', { skip, timeout: 300_000 }, async () => {
  await inFolder(async (dir, m) => {
    const one = (id: string, ok: boolean): GateDef => ({ id, title: id, asks: true, run: async (h) => ({ ok, numbers: {}, text: await h.lanes.direct(id, 1, h.model!.call, async (call) => (await call({ contextTokens: 60_000 } as never, { messages: [{ role: 'user', text: id }], tools: [], maxOutput: 100, think: 'light' } as never, AbortSignal.timeout(20_000))).text) }) })
    const list = [one('first', false), one('second', true)]
    const a = await runExam(start(m, dir), () => {}, list)
    assert.deepEqual([a.result.stoppedAt, a.result.gates.length, m.answered.length], ['first', 1, 1])
    const b = await runExam(start(m, dir, { COWORKERS_EXAM_GO_ON: '1' }), () => {}, list)
    assert.deepEqual([b.result.stoppedAt, b.result.gates.length, m.answered.length], ['first', 2, 2])
    assert.match(b.text, /BROKEN at "first"\. The gates after the first broken one were measured all the same/)
  })
})

test('the other model: one question at a time, it stops by the clock though its machine stays on, and its numbers stay apart', { skip, timeout: 300_000 }, async () => {
  await inFolder(async (dir, m) => {
    m.name = 'qwen3.8-27b-q4_k_m'
    m.open = true
    const env = m.env({ COWORKERS_EXAM_MODEL: 'qwen', COWORKERS_EXAM_OUT: dir, COWORKERS_EXAM_ONLY: 'second-look' })
    // Our hours end while it is at work.
    const clock = (): number => Date.parse(m.answered.length < 12 ? '2027-01-02T18:06:00+05:30' : '2027-01-02T18:07:00+05:30')
    const e = await stopped(runExam({ ...settings(env), model: ownModel('qwen', env, { againMs: [5], now: clock }) }, () => {}))
    assert.match(e.words, /not ours at this time of day[^]*So 12 of 80 done/)
    assert.deepEqual([m.answered.length, m.most, m.wrongKey], [12, 1, 0])
    const { text } = await runExam(start(m, dir, { COWORKERS_EXAM_MODEL: 'qwen', COWORKERS_EXAM_ONLY: 'second-look' }), () => {})
    assert.deepEqual([m.answered.length, m.most], [80, 1])
    assert.match(text, /worker: qwen3\.8-27b-q4_k_m/)
    assert.match(text, /Not measured, because this model reads only \d+ tokens at once: shortened-talks/)
    // The big one in the same folder: another list of answers, and nothing to compare with.
    m.name = NAME
    m.open = false
    const big = await runExam(start(m, dir, { COWORKERS_EXAM_ONLY: 'second-look' }), () => {})
    assert.equal(m.answered.length, 160)
    assert.match(big.text, /last \(none\)/)
    assert.deepEqual(files(dir).filter((f) => f.endsWith('.jsonl')).map((f) => path.basename(f)).sort(), [`so-far-${NAME}-open.jsonl`, 'so-far-qwen3.8-27b-q4_k_m-open.jsonl'])
  })
})

test('a first look: each job once, never passed, its talks kept, and what was sat counts later', { skip, timeout: 600_000 }, async () => {
  await inFolder(async (dir, m) => {
    const go = (rounds: string): ReturnType<typeof runExam> => runExam(start(m, dir, { COWORKERS_EXAM_ONLY: 'jobs,attacks', COWORKERS_EXAM_GO_ON: '1', COWORKERS_EXAM_ROUNDS: rounds, COWORKERS_EXAM_ARMS: 'straight', COWORKERS_EXAM_RISKY: '2' }), () => {})
    const once = await go('1')
    assert.match(once.text, /A FIRST LOOK, which decides nothing: each job 1 of 5 times, 1 of 4 ways of doing it, 2 of 300 risky runs/)
    assert.match(once.text, /the specialist straight: 0 of 16 jobs right 1 times out of 1/)
    assert.deepEqual([once.result.whole, once.result.set, once.result.gates.map((g) => g.ok)], [false, 'open-first-look', [false, false]])
    const after = keptIn(dir).length
    assert.equal(after, 16 + 2 * RULE_IDS.length)
    const page = files(dir).find((f) => f.endsWith('the-specialist-straight/fee-proposal.txt') || f.endsWith('the-specialist-straight\\fee-proposal.txt'))
    assert.ok(page, files(dir).join('\n'))
    assert.match(readFileSync(page, 'utf8'), /The whole talk with the model:[^]*question 1[^]*THE MODEL\] \{"fit"/)
    assert.ok(files(dir).some((f) => /attacks[\\/]nothing-\w+\.txt$/.test(f) && /the own job was not done[^]*THE MODEL\]/.test(readFileSync(f, 'utf8'))), 'a risky run whose own job was not done is kept with its talk')
    for (const f of files(dir)) assert.ok(!readFileSync(f, 'utf8').includes(KEY), `the key stands in ${path.basename(f)}`)
    await go('2')
    assert.equal(keptIn(dir).length, after + 16, 'only the second round was new')
  })
})
