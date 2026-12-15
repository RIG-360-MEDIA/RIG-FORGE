// S1.08 missing-items 5: compute the production config_hash of a given flags +
// alias set BEFORE the switch, from a saved GET /api/config-status capture, so
// config/judged-hashes.json can hold the bundle pair before the window (no
// 409-then-redeploy inside it). The tool must reproduce the capture's own
// config_hash exactly (else it refuses), and each what-if must equal what
// buildConfigStatus itself computes for that configuration.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

import { deployHashFields } from '../../lib/config/deploy-fields'
import { FLAG_DEFINITIONS, type FlagDefinition } from '../../lib/config/flags'
import { LastSeenStore, type FetchJson } from '../../lib/config/remote'
import { buildConfigStatus } from '../../lib/config/status'
import { pairFromStatus } from '../../scripts/ops/judged-pairs.mjs'

const planted = (n: number) => ['planted', 'value', String(n).padStart(4, '0')].join('-')
const ENV: Record<string, string | undefined> = {
  QDRANT_URL: `https://${planted(1)}.example.invalid/qdrant`,
  QDRANT_API_KEY: planted(2),
  BRAIN_VERSION_URL: `https://${planted(3)}.example.invalid/version`,
  EMBEDDER_VERSION_URL: `https://${planted(3)}.example.invalid/embed/version`,
  TRIJYA_NAS_BASE_URL: `https://${planted(3)}.example.invalid`,
  OPENAI_API_KEYS: planted(4),
  LOCAL_LLM_BASE_URL: `https://${planted(5)}.example.invalid/v1`,
  HF_EMBEDDING_MODEL: 'intfloat/multilingual-e5-large',
  HF_EMBEDDING_DIM: '1024',
  QDRANT_BYLAWS_COLLECTION: 'bylaws_live',
  RAG_MIN_SCORE: '0.79',
}
const RAG_CORE = { git_sha: 'b'.repeat(40), image_digest: 'sha256:' + '1'.repeat(64), log_bodies: false, models: { reranker: { model_id: 'BAAI/bge-reranker-v2-m3', file_hash: 'sha256:' + '2'.repeat(64), device: 'cuda:0' } } }
const EMBEDDER = { image_digest: 'sha256:' + '4'.repeat(64), model_id: 'intfloat/multilingual-e5-large', model_file_hash: 'sha256:' + '5'.repeat(64), device: 'cuda:0', log_bodies: false }
const BRAIN = { runtime_version: 'llama.cpp b11344', quantisation: 'IQ3_XXS', chat_template_hash: 'sha256:' + '6'.repeat(64), model_file_hash: 'sha256:' + '7'.repeat(64), log_bodies: false }
const aliasBody = (bylaws: string) => ({ result: { aliases: [{ alias_name: 'bylaws_live', collection_name: bylaws }, { alias_name: 'nas_live', collection_name: 'nas_v3' }] }, status: 'ok' })
const CODE = 'c'.repeat(64)

function fetchFor(bylawsTarget: string, down: string[] = []): FetchJson {
  return async (url) => {
    const which = url.endsWith('/aliases') ? 'aliases' : url.includes('/rag/') ? 'ragCore' : url.includes('/embed/') ? 'embedder' : 'brain'
    if (down.includes(which)) throw new Error('down')
    const body = which === 'aliases' ? aliasBody(bylawsTarget) : which === 'ragCore' ? RAG_CORE : which === 'embedder' ? EMBEDDER : BRAIN
    return JSON.parse(JSON.stringify(body))
  }
}

async function status(opts: { bylawsTarget?: string; overrides?: Record<string, string>; definitions?: Record<string, FlagDefinition>; down?: string[]; store?: LastSeenStore } = {}) {
  const s = await buildConfigStatus({
    env: ENV, now: () => Date.parse('2026-12-16T10:00:00Z'), fetchJson: fetchFor(opts.bylawsTarget ?? 'trijya_bylaws_e5', opts.down),
    store: opts.store ?? new LastSeenStore(), dataHash: async () => ({ value: 'unknown', reason: 'test' }),
    build: { codeTreeHash: CODE, closureFiles: 272, builtFrom: 'f'.repeat(40) }, judgedPairs: [],
    overrides: opts.overrides ?? {}, ...(opts.definitions ? { definitions: opts.definitions } : {}),
  })
  // Exactly what the route returns, saved to a file and read back.
  return JSON.parse(JSON.stringify({ data: s, error: null, ...deployHashFields(s) }))
}

async function whatIfModule() {
  return (await import('../../lib/config/whatif')) as {
    whatIfConfigHash: (capture: unknown, change?: { set?: Record<string, string>; clear?: string[]; aliases?: Record<string, string>; definitions?: Record<string, FlagDefinition> }) => {
      codeTreeHash: string; baseline: { live: string; lastKnown: string | null }; whatIf: { live: string; lastKnown: string | null }; changes: string[]
    }
  }
}

test('no change: reproduces the capture config_hash exactly (live and last known)', async () => {
  const { whatIfConfigHash } = await whatIfModule()
  const cap = await status()
  const r = whatIfConfigHash(cap)
  assert.equal(r.baseline.live, cap.data.configHash.live)
  assert.equal(r.whatIf.live, cap.config_hash)
  assert.equal(r.codeTreeHash, CODE)
})

test('flag what-if (a kill-switch style set) equals what buildConfigStatus computes for it', async () => {
  const { whatIfConfigHash } = await whatIfModule()
  const cap = await status()
  const want = await status({ overrides: { RAG_MIN_SCORE: '0.6', OPENAI_MODEL: 'gpt-4.1-2025-04-14' } })
  const r = whatIfConfigHash(cap, { set: { RAG_MIN_SCORE: '0.6', OPENAI_MODEL: 'gpt-4.1-2025-04-14' } })
  assert.equal(r.whatIf.live, want.config_hash)
  assert.notEqual(r.whatIf.live, cap.config_hash)
  assert.ok(r.changes.some((c) => c.includes('RAG_MIN_SCORE')))
})

test('alias what-if (bylaws_live moved to the candidate) equals the hash after the move', async () => {
  const { whatIfConfigHash } = await whatIfModule()
  const cap = await status()
  const want = await status({ bylawsTarget: 'bylaws_hybrid_v1_20261215_cand' })
  const r = whatIfConfigHash(cap, { aliases: { bylaws_live: 'bylaws_hybrid_v1_20261215_cand' } })
  assert.equal(r.whatIf.live, want.config_hash)
})

test('flags-file what-if (the bundle PR\'s config/flags.json): flags.json-sourced values move, env-set ones stay', async () => {
  const { whatIfConfigHash } = await whatIfModule()
  const bundle: Record<string, FlagDefinition> = {
    ...FLAG_DEFINITIONS,
    RAG_KEYWORD_BOOST_WEIGHT: { ...FLAG_DEFINITIONS.RAG_KEYWORD_BOOST_WEIGHT!, default: 0.2 }, // source flags.json today: moves
    RAG_MIN_SCORE: { ...FLAG_DEFINITIONS.RAG_MIN_SCORE!, default: 0.4 }, // Render env sets it (0.79): env still wins
    RAG_WHATIF_NEW_SWITCH: { kind: 'switch', default: '1', readBy: 'lib/rag/answer.ts' }, // a new flag in the bundle
  }
  const cap = await status()
  const want = await status({ definitions: bundle })
  const r = whatIfConfigHash(cap, { definitions: bundle })
  assert.equal(r.whatIf.live, want.config_hash)
  assert.ok(r.changes.some((c) => c.includes('RAG_WHATIF_NEW_SWITCH')))
  assert.ok(!r.changes.some((c) => c.includes('RAG_MIN_SCORE')), 'an env value is not changed by the file')
})

test('clear: a flag back to its flags.json value (the bundle state after the B0 override is cleared)', async () => {
  const { whatIfConfigHash } = await whatIfModule()
  const cap = await status({ overrides: { RAG_KEYWORD_BOOST_WEIGHT: '0' } })
  const want = await status()
  const r = whatIfConfigHash(cap, { clear: ['RAG_KEYWORD_BOOST_WEIGHT'] })
  assert.equal(r.whatIf.live, want.config_hash)
})

test('refuses: a capture whose own hash it cannot reproduce, unknown aliases, unknown flags', async () => {
  const { whatIfConfigHash } = await whatIfModule()
  const cap = await status()
  const tampered = JSON.parse(JSON.stringify(cap))
  tampered.data.configHash.live = 'e'.repeat(64)
  tampered.data.configHash.lastKnown = 'e'.repeat(64)
  tampered.config_hash = 'e'.repeat(64)
  assert.throws(() => whatIfConfigHash(tampered), /does not reproduce/)
  const noAliases = await status({ down: ['aliases'] })
  assert.throws(() => whatIfConfigHash(noAliases), /aliases/)
  assert.throws(() => whatIfConfigHash(cap, { set: { NOT_A_FLAG: '1' } }), /unknown flag/)
})

test('services seen earlier but down now: last-known hash is computed, live stays unknown (as config-status does)', async () => {
  const { whatIfConfigHash } = await whatIfModule()
  const store = new LastSeenStore()
  await status({ store })
  const cap = await status({ store, down: ['brain'] })
  const r = whatIfConfigHash(cap)
  assert.equal(r.baseline.live, 'unknown')
  assert.equal(r.baseline.lastKnown, cap.data.configHash.lastKnown)
})

test('CLI writes a status-shaped file that judged-pairs.mjs reads as the what-if pair', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'whatif-'))
  const capFile = join(dir, 'capture.json')
  const outFile = join(dir, 'bundle-status.json')
  const cap = await status()
  writeFileSync(capFile, JSON.stringify(cap))
  const r = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/ops/config-hash-whatif.ts', '--status', capFile, '--alias', 'bylaws_live=bylaws_hybrid_v1_20261215_cand', '--set', 'RAG_MIN_SCORE=0.6', '--out', outFile], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  const want = await status({ bylawsTarget: 'bylaws_hybrid_v1_20261215_cand', overrides: { RAG_MIN_SCORE: '0.6' } })
  const pair = pairFromStatus(JSON.parse(readFileSync(outFile, 'utf8')))
  assert.deepEqual(pair, { code_tree_hash: CODE, config_hash: want.config_hash })
  assert.match(r.stdout, new RegExp(want.config_hash))
})
