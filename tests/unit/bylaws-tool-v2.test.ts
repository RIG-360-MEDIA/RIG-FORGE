// B1 covers the chat path too (plan S1.06): the chat tool bylaws_search must
// use retrieval v2 when RAG_RETRIEVAL_V2 is on, with the same precedence as the
// answer path (kill-switch override > env > config/flags.json), and stay on
// today's v1 search when it is off. Driven through the real tool object the
// chat registers (lib/assistant/tools/bylaws.ts buildBylawsTools, added by
// buildAllToolsAsync for the NAS org) and its real execute(). Which path ran
// is read from the flag runtime's read record: the v2 path reads its settings
// (RAG_POOL and the rest) before any network call; the v1 search never does.
// Nothing listens on port 9, so each search then fails fast (an error result).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

process.env.TRIJYA_NAS_BASE_URL = 'http://127.0.0.1:9'
process.env.NAS_ORG_ID = 'rig360' // lib/tenant-context DEFAULT_ORG: no request context in a unit test
process.env.QDRANT_URL = 'http://127.0.0.1:9'
process.env.RAG_QUERY_EMBED_TIMEOUT_MS = '1500'

type Read = { value: unknown; source: string; at: number }
const slot = () => (globalThis as Record<symbol, { reads?: Map<string, { first: Read; last: Read }> } | undefined>)[Symbol.for('forge.flagRuntime')]

async function runTool(env: Record<string, string>, overrides: Record<string, string>) {
  const { OverrideCache, setProcessOverrideCache } = await import('../../lib/config/overrides')
  const { buildBylawsTools } = await import('../../lib/assistant/tools/bylaws')
  const saved = new Map(Object.keys(env).map((k) => [k, process.env[k]]))
  Object.assign(process.env, env)
  const cache = new OverrideCache(async () => ({ ...overrides }), 60_000, () => true)
  setProcessOverrideCache(cache)
  slot()?.reads?.clear()
  const err = console.error
  console.error = () => {}
  try {
    const t = buildBylawsTools().bylaws_search as unknown as { execute: (input: unknown, opts: unknown) => Promise<unknown> }
    const result = await t.execute({ query: 'front setback for a residential plot on a 12 m road' }, { toolCallId: 't1', messages: [] })
    return { result, reads: Object.fromEntries(slot()?.reads ?? new Map()) as Record<string, { first: Read; last: Read }> }
  } finally {
    console.error = err
    setProcessOverrideCache(null)
    for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  }
}

test('chat bylaws_search: RAG_RETRIEVAL_V2 on (env) -> retrieval v2', async () => {
  const { result, reads } = await runTool({ FORGE_KILL_SWITCH: '1', RAG_RETRIEVAL_V2: '1' }, {})
  assert.ok(result && typeof result === 'object', 'the tool returns a result (an error object here), never throws')
  assert.equal(String(reads.RAG_RETRIEVAL_V2?.first.value), '1', 'the tool reads RAG_RETRIEVAL_V2')
  assert.ok(reads.RAG_POOL, 'on: the search went through retrieval v2 (its settings were read)')
})

test('chat bylaws_search: RAG_RETRIEVAL_V2 off -> today\'s v1 search', async () => {
  const { reads } = await runTool({ FORGE_KILL_SWITCH: '1', RAG_RETRIEVAL_V2: '0' }, {})
  assert.equal(String(reads.RAG_RETRIEVAL_V2?.first.value), '0')
  assert.equal(reads.RAG_POOL, undefined, 'off: v1 search, no v2 settings read')
})

test('chat bylaws_search: env on, kill-switch override off -> v1; the first read is the override', async () => {
  const { reads } = await runTool({ FORGE_KILL_SWITCH: '1', RAG_RETRIEVAL_V2: '1' }, { RAG_RETRIEVAL_V2: '0' })
  assert.equal(reads.RAG_RETRIEVAL_V2?.first.source, 'override')
  assert.equal(String(reads.RAG_RETRIEVAL_V2?.first.value), '0')
  assert.equal(reads.RAG_POOL, undefined)
})

test('the chat registers this tool for the NAS org (buildAllToolsAsync -> buildBylawsTools)', () => {
  assert.match(readFileSync('lib/assistant/ai-sdk-tools.ts', 'utf8'), /Object\.assign\(base, buildBylawsTools\(\)\)/)
})
