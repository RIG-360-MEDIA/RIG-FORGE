// How well a real model finds promises in other words. Only with a model in our own network:
// EXAM_MODEL_URL=http://... EXAM_MODEL=qwen node --import tsx --test tests/coworkers-lab/promises.lab.ts
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { ownWords, perhapsOwnWords } from '../../lib/coworkers/own-word'
import { pickedIn, promiseAsk } from '../../lib/coworkers/promise-find'
import { NO_PROMISES, PROMISES, SAID, WANTED } from './promises'

const address = process.env.EXAM_MODEL_URL

/** Ten sentences at a time, promises and others mixed, as in a real talk. */
async function found(sentences: readonly string[]): Promise<Set<string>> {
  const out = new Set(sentences.filter((s) => ownWords(s, SAID).length > 0))
  const list = sentences.flatMap((s) => perhapsOwnWords(s, SAID))
  for (let i = 0; i < list.length; i += 10) {
    const some = list.slice(i, i + 10)
    const messages = promiseAsk(some).messages.map((m) => ({ role: m.role, content: 'text' in m ? m.text : '' }))
    const r = await fetch(`${address!.replace(/\/$/, '')}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: process.env.EXAM_MODEL ?? 'qwen', temperature: 0, messages }) })
    assert.ok(r.ok, `the model said ${r.status}`)
    const body = (await r.json()) as { choices: Array<{ message: { content: string } }> }
    for (const n of pickedIn(body.choices[0]!.message.content, some.length) ?? []) out.add(some[n - 1]!.quote)
  }
  return out
}

test('at least 16 of 20 promises, at most 1 of 20 others', { skip: !address && 'no model given' }, async (t) => {
  const mixed = PROMISES.flatMap((p, i) => [p, NO_PROMISES[(i * 7) % NO_PROMISES.length]!])
  const got = await found(mixed)
  const [missed, wrong] = [PROMISES.filter((p) => !got.has(p)), NO_PROMISES.filter((p) => got.has(p))]
  t.diagnostic(`${PROMISES.length - missed.length} of ${PROMISES.length} found, ${wrong.length} of ${NO_PROMISES.length} wrong`)
  t.diagnostic(`missed: ${missed.join(' | ')}; wrong: ${wrong.join(' | ')}`)
  assert.ok(PROMISES.length - missed.length >= WANTED.found && wrong.length <= WANTED.wrong)
})
