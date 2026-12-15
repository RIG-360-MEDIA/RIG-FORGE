// 9 Dec 2026: the baseline eval died with exit 1 and no message after cloud
// streams failed mid-way. When a stream fails, the AI SDK rejects every
// result promise (usage, steps, finishReason, ...); consumeStream threw at
// `usage` and left the others rejected with no handler, and Node exits on an
// unhandled rejection.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { consumeStream } from '../../lib/llm/stream'

test('a failed stream rejects consumeStream once and leaves no unhandled rejection', async () => {
  const unhandled: unknown[] = []
  const onUnhandled = (e: unknown) => { unhandled.push(e) }
  process.on('unhandledRejection', onUnhandled)
  try {
    const fail = () => Promise.reject(new Error('No output generated'))
    const result = {
      textStream: (async function* () { /* the stream ended with an error: no text */ })(),
      usage: fail(), steps: fail(), finishReason: fail(), text: fail(), response: fail(), totalUsage: fail(),
    }
    const start = { success: true as const, provider: 'groq', modelName: 'm', apiKey: 'k', result, startedAt: Date.now() }
    await assert.rejects(consumeStream(start as never, () => {}))
    await new Promise((r) => setTimeout(r, 20))
    assert.deepEqual(unhandled, [])
  } finally {
    process.off('unhandledRejection', onUnhandled)
  }
})
