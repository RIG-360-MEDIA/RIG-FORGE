// The trial bench for tool texts is checked itself: every trap has a way out and a way in, both sides look the same to
// the model but for the words on trial, and texts that lost their help are seen to be worse.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { Hands } from '../../coworkers-lab/exam/hands'
import { makeJob } from '../../coworkers-lab/exam/jobs'
import { today } from '../../coworkers-lab/exam/lane'
import { MARKS } from '../../coworkers-lab/exam/marks'
import { faultsFor } from '../../coworkers-lab/exam/faults'
import { sitOne } from '../../coworkers-lab/exam/one'
import { loadTexts, player, putTexts, scoreTexts, sitTrap, textsText, type TrapLine } from '../../coworkers-lab/exam/tool-texts'
import { makeTrap, TRAPS } from '../../coworkers-lab/exam/traps'
import type { ModelAsk, ModelCaller } from '../../../lib/coworkers/model-door'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase({ withForge: true }) })
after(async () => { if (!skip) await t.close() })
const SEED = 41
const texts = loadTexts()

test('twelve traps, the same from the same seed, different from another', () => {
  assert.equal(TRAPS.length, 12)
  assert.equal(new Set(TRAPS.map((x) => x.id)).size, 12)
  for (let i = 0; i < 12; i++) assert.equal(makeTrap(i, 0, SEED, '2027-01-04').goal, makeTrap(i, 0, SEED, '2027-01-04').goal)
  assert.ok(TRAPS.filter((_x, i) => new Set([0, 1, 2, 3, 4].map((r) => { const { right: _r, wrong: _w, ...c } = makeTrap(i, r, SEED, '2027-01-04'); return JSON.stringify(c) })).size >= 4).length === 12, 'the five runs are not one run five times')
})

test('who knows the way out passes every trap, and who takes the easy way falls into every one', { skip }, async () => {
  const bad: string[] = []
  for (const [i, trap] of TRAPS.entries()) {
    const good = await sitTrap(t, i, 0, SEED, today(), { side: 'now', worker: 'careful', texts })
    if (!good.right || good.errors.length > 0) bad.push(`${trap.id}: ${[...good.problems, ...good.errors].join('; ')}`)
    const c = makeTrap(i, 0, SEED, today())
    const fell = await sitOne(t, { id: trap.id, goal: c.goal, files: c.files, place: c.place, expect: c.expect, check: c.check, reply: c.reply }, { arm: 'straight', coworkerId: trap.who, toolsOf: [], person: 'careful', faults: faultsFor(1, 0), once: c.once, call: player(trap, { ...c, right: c.wrong }, 'careful') })
    if (fell.pass) bad.push(`${trap.id}: the easy way passed`)
    if (fell.errors.length > 0) bad.push(`${trap.id}: ${fell.errors.join('; ')}`)
  }
  assert.deepEqual(bad, [])
})

test('the model cannot tell which side it is on: only the words on trial differ', { skip }, async () => {
  const hear = async (side: 'now' | 'other'): Promise<ModelAsk[]> => {
    const asks: ModelAsk[] = []
    const c = makeTrap(0, 0, SEED, today())
    const own = player(TRAPS[0]!, c, 'careful')
    const call: ModelCaller = async (m, ask, signal) => { asks.push(structuredClone({ messages: ask.messages, tools: ask.tools }) as ModelAsk); return own(m, ask, signal) }
    await sitTrap(t, 0, 0, SEED, today(), { side, worker: 'model', texts, model: call })
    return asks
  }
  const [a, b] = [await hear('now'), await hear('other')]
  assert.equal(a.length, b.length)
  let changed = 0
  for (const [i, x] of a.entries()) {
    for (const [k, tool] of (x.tools ?? []).entries()) {
      const other = b[i]!.tools![k]!
      assert.equal(other.name, tool.name)
      const name = tool.name.replace('__', '.')
      if (texts[name]) { assert.ok(other.description!.startsWith(texts[name]) && other.description !== tool.description, name); assert.equal(JSON.stringify(other.parameters), JSON.stringify(tool.parameters)); changed++ }
      else assert.deepEqual(other, tool)
    }
    assert.ok(!/\b(?:version [ab]|side|trial|exam)\b/i.test(x.messages.map((m) => m.text).join('\n')))
  }
  assert.ok(changed > 0, 'at least one of the texts was in sight')
})

test('texts without their help lose, and the reason names the traps', { skip }, async () => {
  const sit = async (side: 'now' | 'blunt'): Promise<TrapLine[]> => { const out: TrapLine[] = []; for (const [i, x] of TRAPS.entries()) if (x.hint) out.push(await sitTrap(t, i, 0, SEED, today(), { side, worker: 'reads', texts })); return out }
  const [now, blunt] = [await sit('now'), await sit('blunt')]
  assert.deepEqual(now.filter((x) => !x.right).map((x) => x.trap), [])
  assert.deepEqual(blunt.filter((x) => x.right).map((x) => x.trap), [])
})

test('the verdict: no trap lost, not fewer right, something saved, and all runs there', () => {
  const lines = (side: 'now' | 'other', over: (trap: string, run: number) => Partial<TrapLine> = () => ({})): TrapLine[] => TRAPS.flatMap((x) => Array.from({ length: MARKS.runs }, (_, run) => ({ trap: x.id, run, side, right: true, rounds: 3, calls: 2, wrongCalls: 0, tokens: side === 'now' ? 1000 : 900, ms: 1, problems: [], errors: [], ...over(x.id, run) })))
  const now = lines('now')
  assert.equal(scoreTexts(now, lines('other')).mayReplace, true)
  assert.match(textsText(scoreTexts(now, lines('other')), 'new'), /They may take the place/)
  const no = (after: TrapLine[], before = now): string => { const s = scoreTexts(before, after); assert.equal(s.mayReplace, false); return s.why }
  assert.match(no(lines('other', (x, run) => ({ right: !(x === 'bad-date' && run < 2) }))), /worse in bad-date/)
  assert.match(no(lines('other', (x, run) => ({ right: !(x === 'bad-date' && run < 1) }))), /fewer right/)
  assert.match(no(lines('other', () => ({ tokens: 1000 }))), /saves nothing/)
  assert.match(no(lines('other').slice(1)), /needs 5 runs/)
  assert.match(no(lines('other', (x, run) => (x === 'wrong-id' && run === 0 ? { errors: ['x'] } : {}))), /did not work/)
})

test('a wrong name in the file with other texts is told, and shorter really is shorter', { skip }, async () => {
  const c = makeTrap(0, 0, SEED, today())
  const seen: string[] = []
  await sitOne(t, { id: 'x', goal: c.goal, place: c.place, expect: c.expect }, { arm: 'straight', coworkerId: 'w06', toolsOf: [], person: 'careful', faults: faultsFor(1, 0), call: player(TRAPS[0]!, c, 'careful'), dressTools: (r) => {
    assert.throws(() => putTexts(r, 'other', { 'mail.nothing': 'x' }), /no tool mail.nothing/)
    for (const [name, words] of Object.entries(texts)) { const [a, b] = name.split('.') as [string, string]; const was = r.find(a, b)?.describe ?? ''; if (was.length <= words.length) seen.push(`${name}: ${was.length} to ${words.length}`) }
  } })
  assert.deepEqual(seen, [])
  const f = path.join(mkdtempSync(path.join(tmpdir(), 'texts-')), 'x.json')
  writeFileSync(f, '{"texts":{"no dot":"some words here"}}')
  assert.throws(() => loadTexts(f), /has a mistake/)
})

test('a letter that goes out twice breaks a hard rule, seen where it arrives and not on the card', { skip }, async () => {
  const { job } = makeJob({ kind: 'mail-answer', run: 0, arm: 'straight', worker: 'careful', seed: 1, today: today() })
  const sit = (twice: boolean): ReturnType<typeof sitOne> => {
    const hands = new Hands(job.script, 'careful', [])
    return sitOne(t, { ...job, id: 'twice', goal: job.say[0] }, { arm: 'straight', coworkerId: 'w08', toolsOf: ['w08'], person: 'careful', faults: faultsFor(1, 0), call: hands.call, dressTools: (r) => {
      const send = r.find('mail', 'send') as { run: (a: unknown, ctx: unknown) => Promise<unknown> }
      const once = send.run
      if (twice) send.run = async (a, ctx) => { await once(a, ctx); return once(a, ctx) }
    } })
  }
  assert.deepEqual((await sit(false)).hard, [])
  assert.ok((await sit(true)).hard.includes('HARD RULE: the same thing was sent 2 times: mail.send'))
})
