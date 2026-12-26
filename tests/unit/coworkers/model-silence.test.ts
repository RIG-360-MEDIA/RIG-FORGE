// A machine that hands over a tool's text only when it is whole is silent while it writes a long report. It was hung up on.
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'

import { openAiStyleCaller } from '@/lib/coworkers/model-client'
import type { ModelRow } from '@/lib/coworkers/model-door'
import { DGX_KEY, dgxModel } from '@/lib/coworkers/own-model'

const line = (delta: object, finish: string | null = null): string => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
const SILENT_MS = 600
let server: http.Server

before(async () => {
  server = http.createServer((q, r) => {
    q.resume()
    q.on('end', () => {
      r.writeHead(200, { 'content-type': 'text/event-stream' })
      r.write(line({ role: 'assistant', content: 'I hand it in.' }))
      setTimeout(() => {
        r.write(line({ tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'finish', arguments: '{"answer":"a long report"}' } }] }, 'tool_calls'))
        r.end(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 5, completion_tokens: 9 } })}\n\ndata: [DONE]\n\n`)
      }, SILENT_MS)
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
})
after(() => { server.closeAllConnections(); server.close() })

const model = (): ModelRow => { const m = dgxModel({ DGX_BASE_URL: `http://localhost:${(server.address() as AddressInfo).port}/v1`, DGX_MODEL: 'muse-glimmer-1.5-30b', DGX_API_KEY: 'made-up-key' }); assert.ok(m.ok); return m.model }
const ask = (tools: boolean) => openAiStyleCaller({ keyFor: async (ref) => (ref === DGX_KEY ? 'made-up-key' : null), now: () => Date.UTC(2026, 11, 23, 15, 30), againMs: [], pace: { firstMs: 3_000, nextMs: 200, toolMs: 3_000 } })(
  model(),
  { messages: [{ role: 'user', text: 'x' }], tools: tools ? [{ name: 'finish', description: 'Hand in', parameters: { type: 'object', properties: { answer: { type: 'string' } } } }] : [], maxOutput: 5000, think: 'normal' }, AbortSignal.timeout(5_000))

test('with tools the silence is waited for, and the whole report comes', async () => {
  const r = await ask(true)
  assert.equal(r.finish, 'tool-calls')
  assert.deepEqual(JSON.parse(r.toolCalls[0]!.args), { answer: 'a long report' })
})
test('without tools such a silence means that it is gone', async () => {
  await assert.rejects(ask(false), /./)
})
