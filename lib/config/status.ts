/**
 * GET /api/config-status body (plan 03 I-09, ST0.02.05; hashes as defined in
 * 06 section 1). Pure apart from the injected reads, so tests drive it with
 * fakes. Names and hashes only: flag values come from the non-secret
 * whitelist (config/flags.json), provider keys and service URLs are reduced
 * to "configured: true/false", and service /version bodies are cut down to
 * whitelisted fields.
 *
 *   config_hash   = SHA-256(canonical JSON of flags, provider chain, embedder
 *                   and reranker ids, alias targets, services_hash); excludes
 *                   the served commit and all data
 *   services_hash = see lib/config/services.ts
 *   data_hash     = see lib/config/data-hash.ts (separate, not in config_hash)
 *   code_tree_hash is computed at build time (scripts/ops/code-tree-hash.mjs)
 */
import { doorFor } from '@/lib/rag/forge-door/config'
import { getOrgId } from '@/lib/tenant-context'

import { hashOf } from './canonical'
import type { DataHashResult } from './data-hash'
import { resolveFlags, switchProblems, type FlagValue, type ResolvedFlag } from './flags'
import { knownValue, observe, REMOTE_TIMEOUT_MS, type FetchJson, type LastSeenStore, type Observed } from './remote'
import { pickBrain, pickEmbedder, pickRagCore, rerankerModel, servicesHash, type HashPair, type ServicesObserved } from './services'

type Env = Record<string, string | undefined>

export interface BuildInfo {
  codeTreeHash: string | null
  closureFiles: number | null
  builtFrom: string | null
}

export interface JudgedPair { code_tree_hash: string; config_hash: string }

export interface ConfigStatusDeps {
  env: Env
  now: () => number
  fetchJson: FetchJson
  store: LastSeenStore
  dataHash: () => Promise<DataHashResult>
  build: BuildInfo
  judgedPairs: readonly JudgedPair[]
  overrides?: Readonly<Record<string, string>>
}

const PROVIDERS = ['openai', 'local', 'groq', 'gemini', 'cerebras'] as const
type Provider = (typeof PROVIDERS)[number]
const MODEL_FLAG: Record<Provider, string> = {
  openai: 'OPENAI_MODEL', local: 'LOCAL_LLM_MODEL', groq: 'GROQ_MODEL', gemini: 'GEMINI_MODEL', cerebras: 'CEREBRAS_MODEL',
}

const set = (v: string | undefined) => typeof v === 'string' && v.trim() !== ''

/** Whether a provider is usable, as lib/llm/provider.ts decides it (keys present), as a boolean only. */
function providerConfigured(p: Provider, env: Env): boolean {
  switch (p) {
    case 'local': return set(env.LOCAL_LLM_BASE_URL)
    case 'openai': return set(env.OPENAI_API_KEYS) || set(env.OPENAI_API_KEY)
    case 'groq': return set(env.GROQ_API_KEYS)
    case 'gemini': return set(env.GEMINI_API_KEYS)
    case 'cerebras': return set(env.CEREBRAS_API_KEYS)
  }
}

export interface ChainEntry { position: number; provider: Provider; model: string | null; modelIsDated: boolean; configured: boolean }

/** Provider chain in the order lib/llm/provider.ts getProviderOrder() uses. */
export function providerChain(flags: Map<string, FlagValue>, env: Env): ChainEntry[] {
  const order = String(flags.get('ASSISTANT_PROVIDER_ORDER') ?? '')
    .split(',').map((s) => s.trim().toLowerCase())
    .filter((s): s is Provider => (PROVIDERS as readonly string[]).includes(s))
  return order.map((provider, i) => {
    const model = flags.get(MODEL_FLAG[provider])
    const m = typeof model === 'string' ? model : null
    return { position: i + 1, provider, model: m, modelIsDated: !!m && /\d{4}-?\d{2}-?\d{2}/.test(m), configured: providerConfigured(provider, env) }
  })
}

function hostOf(url: string | undefined): string {
  try { return new URL(url ?? '').host } catch { return '' }
}

/** Cloudflare Access headers for hosts behind the NAS tunnel (same rule as the call sites). */
function cfHeaders(url: string, env: Env, alwaysWhenSet = false): Record<string, string> {
  const id = env.CF_ACCESS_CLIENT_ID?.trim(), secret = env.CF_ACCESS_CLIENT_SECRET?.trim()
  if (!id || !secret) return {}
  const h = hostOf(url)
  const tunnel = [hostOf(env.TRIJYA_NAS_BASE_URL), hostOf(env.LOCAL_LLM_BASE_URL)].filter(Boolean)
  return alwaysWhenSet || tunnel.includes(h) ? { 'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret } : {}
}

const notConfigured = (what: string) => () => Promise.reject(new Error(`not configured: ${what}`))

/** rag-core /version: RAG_CORE_VERSION_URL, else the base hybrid.ts uses (RAG_CORE_URL, else the NAS /rag pass-through). */
export function ragCoreVersionUrl(env: Env): string | null {
  const explicit = env.RAG_CORE_VERSION_URL?.trim()
  if (explicit) return explicit
  const base = env.RAG_CORE_URL?.trim().replace(/\/$/, '') || (env.TRIJYA_NAS_BASE_URL?.trim() ? `${env.TRIJYA_NAS_BASE_URL.trim().replace(/\/$/, '')}/rag` : '')
  return base ? `${base}/version` : null
}

function qdrantAliasesUrl(env: Env): string | null {
  const raw = env.QDRANT_URL?.trim()
  if (!raw) return null
  try {
    const u = new URL(raw)
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}/aliases`
  } catch { return null }
}

export function pickAliases(body: unknown): Record<string, string> {
  const list = (body as { result?: { aliases?: unknown } })?.result?.aliases
  if (!Array.isArray(list)) throw new Error('invalid body')
  const out: Record<string, string> = {}
  for (const a of list as Array<{ alias_name?: unknown; collection_name?: unknown }>) {
    if (typeof a?.alias_name === 'string' && typeof a?.collection_name === 'string') out[a.alias_name] = a.collection_name
  }
  return Object.fromEntries(Object.keys(out).sort().map((k) => [k, out[k]]))
}

async function readRemotes(deps: ConfigStatusDeps) {
  const { env, fetchJson, store, now } = deps
  const get = (url: string, headers: Record<string, string>) => fetchJson(url, { headers, timeoutMs: REMOTE_TIMEOUT_MS })
  // With the new library on (FORGE_DOOR) nothing asks the old one, not even for its names.
  const oldLibrary = doorFor(getOrgId(), env) === null
  const aliasesUrl = oldLibrary ? qdrantAliasesUrl(env) : null
  const ragUrl = oldLibrary ? ragCoreVersionUrl(env) : null
  const embUrl = env.EMBEDDER_VERSION_URL?.trim()
  const brainUrl = env.BRAIN_VERSION_URL?.trim()
  const qdrantKey = env.QDRANT_API_KEY?.trim()
  const [aliases, ragCore, embedder, brain] = await Promise.all([
    observe('qdrant.aliases', aliasesUrl
      ? async () => pickAliases(await get(aliasesUrl, { ...(qdrantKey ? { 'api-key': qdrantKey } : {}), ...cfHeaders(aliasesUrl, env) }))
      : notConfigured(oldLibrary ? 'QDRANT_URL' : 'the old library is switched off (FORGE_DOOR)'), store, now),
    observe('rag-core.version', ragUrl ? async () => pickRagCore(await get(ragUrl, cfHeaders(ragUrl, env, true))) : notConfigured(oldLibrary ? 'RAG_CORE_URL' : 'the old library is switched off (FORGE_DOOR)'), store, now),
    observe('embedder.version', embUrl ? async () => pickEmbedder(await get(embUrl, cfHeaders(embUrl, env))) : notConfigured('EMBEDDER_VERSION_URL'), store, now),
    observe('brain.version', brainUrl ? async () => pickBrain(await get(brainUrl, cfHeaders(brainUrl, env))) : notConfigured('BRAIN_VERSION_URL'), store, now),
  ])
  return { aliases, services: { ragCore, embedder, brain } satisfies ServicesObserved }
}

function configHashInput(flags: ResolvedFlag[], chain: ChainEntry[], aliases: Record<string, string>, services: string, reranker: string | null) {
  const values = Object.fromEntries(flags.map((f) => [f.name, f.value]))
  return {
    flags: values,
    provider_chain: chain.map(({ position, provider, model, configured }) => ({ position, provider, model, configured })),
    embedder: values.HF_EMBEDDING_MODEL ?? null,
    reranker,
    alias_targets: aliases,
    services_hash: services,
  }
}

/** config_hash, live ("unknown" while any part is unknown) and last known (live or last-seen parts). */
export function configHash(flags: ResolvedFlag[], chain: ChainEntry[], aliases: Observed<Record<string, string>>, services: ServicesObserved): HashPair {
  const sh = servicesHash(services)
  const knownAliases = knownValue(aliases)
  const reranker = rerankerModel(services)
  const lastKnown = knownAliases && sh.lastKnown ? hashOf(configHashInput(flags, chain, knownAliases, sh.lastKnown, reranker)) : null
  const live = aliases.status === 'ok' && sh.live !== 'unknown' ? (lastKnown as string) : 'unknown'
  return { live, lastKnown }
}

function collectionTarget(name: FlagValue, aliases: Observed<Record<string, string>>) {
  const configured = typeof name === 'string' ? name : null
  const known = knownValue(aliases)
  if (!configured) return { configured, target: null, isAlias: null }
  if (!known) return { configured, target: 'unknown', isAlias: null }
  const isAlias = Object.prototype.hasOwnProperty.call(known, configured)
  return { configured, target: isAlias ? known[configured] : configured, isAlias }
}

export async function buildConfigStatus(deps: ConfigStatusDeps) {
  const { env, build, judgedPairs } = deps
  const flags = resolveFlags(env, deps.overrides ?? {})
  const byName = new Map(flags.map((f) => [f.name, f.value]))
  const chain = providerChain(byName, env)
  const [{ aliases, services }, data] = await Promise.all([
    readRemotes(deps),
    deps.dataHash().catch((): DataHashResult => ({ value: 'unknown', reason: 'database read failed' })),
  ])
  const sh = servicesHash(services)
  const ch = configHash(flags, chain, aliases, services)
  const codeTreeHash = build.codeTreeHash ?? 'unknown'
  const listed = codeTreeHash === 'unknown' || ch.live === 'unknown'
    ? null
    : judgedPairs.some((p) => p.code_tree_hash === codeTreeHash && p.config_hash === ch.live)
  return {
    generatedAt: new Date(deps.now()).toISOString(),
    servedCommit: (env.RENDER_GIT_COMMIT ?? env.GIT_COMMIT ?? '').trim().slice(0, 40) || null,
    codeTreeHash: build.codeTreeHash
      ? { value: build.codeTreeHash, closureFiles: build.closureFiles, builtFrom: build.builtFrom }
      : { value: 'unknown', reason: 'not baked into this build' },
    configHash: ch,
    servicesHash: sh,
    dataHash: data,
    judged: { pairListed: listed, pairsInFile: judgedPairs.length },
    flags,
    // RT-B-09: switch values outside the one grammar, or read differently by a legacy call site.
    flagProblems: switchProblems(env),
    providerChain: chain,
    embedder: { model: byName.get('HF_EMBEDDING_MODEL') ?? null, dim: byName.get('HF_EMBEDDING_DIM') ?? null },
    reranker: { model: rerankerModel(services) ?? 'unknown' },
    aliases,
    collections: {
      nas: collectionTarget(byName.get('QDRANT_COLLECTION') ?? null, aliases),
      bylaws: collectionTarget(byName.get('QDRANT_BYLAWS_COLLECTION') ?? null, aliases),
    },
    services,
    answerShelf: { on: false, reason: 'no answer shelf in this build' },
  }
}

export type ConfigStatus = Awaited<ReturnType<typeof buildConfigStatus>>
