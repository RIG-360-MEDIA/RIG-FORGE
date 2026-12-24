// How much a model's machine reads at once: what each family of servers says, and when an answer was given on a cut text.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ModelRow } from '@/lib/coworkers/model-door'
import { cutShort, fromList, fromLoaded, fromProps, ModelSizes, readSize } from '@/lib/coworkers/model-size'

const model = (more: Partial<ModelRow> = {}): ModelRow => ({ id: 'q', address: 'http://box:11434/v1/', remoteModel: 'qwen:27b', isPrivate: true, contextTokens: 32_000, ...more }) as ModelRow

test('each family of servers is understood; another model, nonsense and silence give no number', () => {
  assert.equal(fromLoaded({ models: [{ name: 'other', context_length: 9 }, { name: 'qwen:27b', context_length: 8192 }] }, 'qwen:27b'), 8192)
  assert.equal(fromLoaded({ models: [{ model: 'bge:latest', context_length: 512 }] }, 'bge'), 512)
  assert.equal(fromList({ data: [{ id: 'qwen:27b', max_model_len: 16_000 }] }, 'qwen:27b'), 16_000)
  assert.equal(fromList([{ id: 'qwen:27b', context_length: 20_000 }], 'qwen:27b'), 20_000)
  assert.equal(fromProps({ default_generation_settings: { n_ctx: 4096 } }), 4096)
  for (const odd of [null, 'x', 7, [], {}, { models: 'x' }, { data: [null, 3] }, { data: [{ id: 'qwen:27b' }] }, { data: [{ id: 'qwen:27b', max_model_len: '8000' }] }, { data: [{ id: 'qwen:27b', max_model_len: -1 }] }, { models: [{ name: 'other', context_length: 9 }] }]) {
    assert.deepEqual([fromLoaded(odd, 'qwen:27b'), fromList(odd, 'qwen:27b'), fromProps(odd)], [null, null, null], JSON.stringify(odd))
  }
})

test('what is loaded now counts before what the list says; an outside service is only asked for its list', async () => {
  const pages: Record<string, unknown> = { 'http://box:11434/api/ps': { models: [{ name: 'qwen:27b', context_length: 4096 }] }, 'http://box:11434/v1/models': { data: [{ id: 'qwen:27b', context_length: 32_000 }] } }
  const asked: string[] = []
  const get = async (u: string): Promise<unknown> => { asked.push(u); return pages[u] ?? null }
  assert.equal(await readSize(model(), get), 4096)
  delete pages['http://box:11434/api/ps']
  assert.equal(await readSize(model(), get), 32_000)
  asked.length = 0
  assert.equal(await readSize(model({ isPrivate: false, address: 'https://out.example/api/v1' }), get), null)
  assert.deepEqual(asked, ['https://out.example/api/v1/models'])
})

test('the smaller number counts, is asked for once in a while, and a machine that is away changes nothing', async () => {
  const s = { ms: 0, reads: null as number | null, asked: 0, fails: false }
  const less: unknown[] = []
  const sizes = new ModelSizes({ now: () => s.ms, onLess: (...x) => less.push(x), read: async () => { s.asked += 1; if (s.fails) throw new Error('away'); return s.reads } })
  assert.equal(sizes.room(model()), 32_000, 'nothing known: the list is believed')
  assert.equal(await sizes.learn(model()), null)
  await sizes.learn(model())
  assert.equal(s.asked, 1, 'not at every step')
  Object.assign(s, { ms: 61_000, reads: 8192 })
  assert.deepEqual(await Promise.all([sizes.learn(model()), sizes.learn(model())]), [8192, 8192])
  assert.equal(s.asked, 2, 'two at once ask once')
  assert.equal(sizes.room(model()), 8192)
  assert.equal(sizes.room(model({ contextTokens: 4000 })), 4000, 'the list may be the smaller one')
  assert.deepEqual(less, [['q', 8192, 32_000]])
  Object.assign(s, { ms: s.ms + 9 * 60_000 }); await sizes.learn(model())
  assert.equal(s.asked, 2)
  Object.assign(s, { ms: s.ms + 2 * 60_000, fails: true })
  assert.equal(await sizes.learn(model()), 8192, 'the last word stays')
  assert.equal(s.asked, 3)
  assert.equal(less.length, 1, 'told once')
  assert.equal(await sizes.learn(model({ isPrivate: false, address: 'https://out.example' })), null)
  assert.equal(s.asked, 3, 'an outside service is not asked')
})

test('an answer on a cut text is noticed; an honest one never is', () => {
  // 100,000 bytes are at least 20,000 tokens: it cannot have read them.
  assert.equal(cutShort(100_000, { tokensIn: 8000 }, 8192, 256), true)
  // The machine filled its whole room, so its own count looks fine; the text still cannot have fitted.
  assert.equal(cutShort(45_000, { tokensIn: 8190 }, 8192, 256), true)
  // It might have fitted, and the machine counted far less than was sent.
  assert.equal(cutShort(36_000, { tokensIn: 2500 }, 8192, 256), true)
  // English at 4.4 bytes a token, Hindi at 2.6, a long table at 6: read whole.
  assert.equal(cutShort(35_000, { tokensIn: 7950 }, 8192, 256), false)
  assert.equal(cutShort(20_800, { tokensIn: 8000 }, 8192, 256), false)
  assert.equal(cutShort(36_000, { tokensIn: 6000 }, 8192, 256), false)
  // A small question to a machine that counts only what is new to it.
  assert.equal(cutShort(9000, { tokensIn: 12 }, 8192, 256), false)
})
