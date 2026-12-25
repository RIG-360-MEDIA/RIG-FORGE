// How well a real model finds promises in other words. Only with one of the owner's own models, from his computer:
//   COWORKERS_EXAM_MODEL=dgx COWORKERS_EXAM_PLACES=2 COWORKERS_EXAM_DGX_FILE=<file with the DGX_ lines> node --import tsx --test tests/coworkers-lab/promises.lab.ts
// It asks the way the worker asks: the same words, the same limits, the same thinking room.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { thinkingRoom } from '../../lib/coworkers/model-settings'
import { ownWords, perhapsOwnWords } from '../../lib/coworkers/own-word'
import { pickedIn, promiseAsk } from '../../lib/coworkers/promise-find'
import { isOwnName, ownModel } from './exam/own'
import { FRESH_OTHERS, FRESH_PROMISES, MORE_OTHERS, MORE_PROMISES, NO_PROMISES, PROMISES, SAID, WANTED } from './promises'

const name = process.env.COWORKERS_EXAM_MODEL ?? ''
const TEN = 10

/** Ten sentences at a time, promises and others mixed, as in a real talk. */
async function found(sentences: readonly string[], say: (line: string) => void): Promise<Set<string>> {
  const model = ownModel(isOwnName(name) ? name : 'dgx')
  const state = await model.own.state()
  assert.ok(state.on, state.on ? '' : state.why)
  const row = { organizationId: '*', id: name, label: model.name, address: '', remoteModel: model.name, isPrivate: true, contextTokens: model.reads, maxOutput: model.writes, settings: model.settings, keyRef: null }
  const byCode = sentences.filter((s) => ownWords(s, SAID).length > 0)
  const list = sentences.flatMap((s) => perhapsOwnWords(s, SAID))
  say(`${byCode.length} seen by code alone, ${list.length} asked of the model`)
  const parts = Array.from({ length: Math.ceil(list.length / TEN) }, (_, i) => list.slice(i * TEN, (i + 1) * TEN))
  const picked = await Promise.all(parts.map(async (some) => {
    const ask = promiseAsk(some)
    const r = await model.call(row as never, { ...ask, tools: [], maxOutput: ask.maxOutput + thinkingRoom(model.settings, ask.think ?? 'light') } as never, AbortSignal.timeout(5 * 60_000))
    const numbers = pickedIn(r.text, some.length)
    if (numbers === null) say(`an answer that is no list: ${r.text.slice(0, 200)}`)
    return (numbers ?? []).map((n) => some[n - 1]!.quote)
  }))
  return new Set([...byCode, ...picked.flat()])
}

const SETS = [['first', PROMISES, NO_PROMISES], ['second', MORE_PROMISES, MORE_OTHERS], ['third', FRESH_PROMISES, FRESH_OTHERS]] as const
for (const [which, promises, others] of SETS) test(`the ${which} set: at least 16 of 20 promises, at most 1 of 20 others`, { skip: !isOwnName(name) && 'no model given' }, async (t) => {
  const mixed = promises.flatMap((p, i) => [p, others[(i * 7) % others.length]!])
  const got = await found(mixed, (line) => t.diagnostic(line))
  const [missed, wrong] = [promises.filter((p) => !got.has(p)), others.filter((p) => got.has(p))]
  t.diagnostic(`${promises.length - missed.length} of ${promises.length} found, ${wrong.length} of ${others.length} wrong`)
  t.diagnostic(`missed: ${missed.join(' | ')}; wrong: ${wrong.join(' | ')}`)
  assert.ok(promises.length - missed.length >= WANTED.found && wrong.length <= WANTED.wrong)
})
