/**
 * App-side client for the brain host (plan S4.02: ST4.02.01 health and
 * version, ST4.02.02 tokenizer). The box side (deploy/brain/, connector
 * routes) is built separately; this file fixes the contract the app reads:
 *
 *   GET  {base}/health   -> { ok, loaded, sha, model_hash, queue_length,
 *                             slots_busy, slots_total, gpu_memory_used_mb,
 *                             gpu_memory_total_mb }
 *   GET  {base}/version  -> { sha, runtime, runtime_version, quantisation,
 *                             chat_template_hash, model_file_hash, log_bodies }
 *   POST {base}/tokenize    { messages, add_generation_prompt: true }
 *                        -> { count }   exact tokens under the served chat template
 *
 * {base} is BRAIN_V1_BASE_URL, else `${TRIJYA_NAS_BASE_URL}/brain/v1` (the
 * connector, behind Cloudflare Access). Nothing here sends a prompt to a model.
 */
import { createHash } from 'node:crypto'

type Env = Record<string, string | undefined>

export type BrainFetch = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{ status: number; ok: boolean; json(): Promise<unknown> }>

const TIMEOUT_MS = 10_000

export function brainBaseUrl(env: Env = process.env): string | null {
  if (env.BRAIN_LLM_ENABLED?.trim().toLowerCase() === 'false') return null
  const explicit = env.BRAIN_V1_BASE_URL?.trim()
  if (explicit) return explicit.replace(/\/+$/, '')
  const connector = env.TRIJYA_NAS_BASE_URL?.trim()
  return connector ? `${connector.replace(/\/+$/, '')}/brain/v1` : null
}

export const HEALTH_FIELDS = ['ok', 'loaded', 'sha', 'model_hash', 'queue_length', 'slots_busy', 'slots_total', 'gpu_memory_used_mb', 'gpu_memory_total_mb'] as const
export const VERSION_FIELDS = ['sha', 'runtime', 'runtime_version', 'quantisation', 'chat_template_hash', 'model_file_hash', 'log_bodies'] as const

export type BrainHealth = Partial<Record<(typeof HEALTH_FIELDS)[number], unknown>> & {
  ok?: boolean
  loaded?: boolean
  queue_length?: number
}
export type BrainVersion = Partial<Record<(typeof VERSION_FIELDS)[number], unknown>> & { log_bodies?: boolean }

export interface BrainHealthReport {
  configured: boolean
  reachable: boolean
  /** Reachable, loaded, every field present and log_bodies false. */
  ok: boolean
  health: BrainHealth | null
  version: BrainVersion | null
  missing: string[]
  problems: string[]
}

async function getJson(fetchFn: BrainFetch, url: string, headers: Record<string, string>): Promise<{ body: Record<string, unknown> | null; problem?: string }> {
  try {
    const res = await fetchFn(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!res.ok) return { body: null, problem: `HTTP ${res.status}` }
    const body = await res.json()
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { body: null, problem: 'not a JSON object' }
    return { body: body as Record<string, unknown> }
  } catch (e) {
    return { body: null, problem: e instanceof Error ? e.name : 'failed' }
  }
}

/** Reads /health and /version and checks them field by field. Never throws. */
export async function brainHealthReport(
  base: string | null,
  headers: Record<string, string>,
  fetchFn: BrainFetch = fetch as unknown as BrainFetch,
): Promise<BrainHealthReport> {
  if (!base) {
    return { configured: false, reachable: false, ok: false, health: null, version: null, missing: [], problems: ['brain not configured'] }
  }
  const [h, v] = await Promise.all([getJson(fetchFn, `${base}/health`, headers), getJson(fetchFn, `${base}/version`, headers)])
  const problems: string[] = []
  if (h.problem) problems.push(`health: ${h.problem}`)
  if (v.problem) problems.push(`version: ${v.problem}`)
  const missing = [
    ...(h.body ? HEALTH_FIELDS.filter((f) => h.body?.[f] === undefined || h.body?.[f] === null).map((f) => `health.${f}`) : []),
    ...(v.body ? VERSION_FIELDS.filter((f) => v.body?.[f] === undefined || v.body?.[f] === null).map((f) => `version.${f}`) : []),
  ]
  if (h.body && (h.body.ok !== true || h.body.loaded === false)) problems.push('brain reports not ok or not loaded')
  if (v.body?.log_bodies === true) problems.push('log_bodies is true: request bodies are being logged')
  if (h.body?.sha && v.body?.sha && h.body.sha !== v.body.sha) problems.push('health and version report different SHAs')
  const reachable = !!(h.body || v.body)
  return {
    configured: true,
    reachable,
    ok: reachable && !!h.body && !!v.body && missing.length === 0 && problems.length === 0,
    health: (h.body as BrainHealth) ?? null,
    version: (v.body as BrainVersion) ?? null,
    missing,
    problems,
  }
}

export class TokenizerUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TokenizerUnavailableError'
  }
}

export interface TokenCounter {
  /** Exact prompt tokens under the served chat template. Throws TokenizerUnavailableError; never estimates. */
  count(messages: ReadonlyArray<{ role: string; content: unknown }>): Promise<number>
}

/**
 * Token counter over /tokenize, cached per prompt hash (LRU). The caller that
 * gets TokenizerUnavailableError must use the model's tokenizer file or not
 * send the prompt; the character-class estimate is not a fallback for the
 * brain (ST4.02.02: the brain rejected prompts the estimate said fit).
 */
export function createTokenCounter(
  base: string | null,
  headers: Record<string, string>,
  fetchFn: BrainFetch = fetch as unknown as BrainFetch,
  cacheSize = 500,
): TokenCounter {
  const cache = new Map<string, number>()
  return {
    async count(messages) {
      if (!base) throw new TokenizerUnavailableError('brain not configured')
      const payload = JSON.stringify({ messages, add_generation_prompt: true })
      const key = createHash('sha256').update(payload).digest('hex')
      const hit = cache.get(key)
      if (hit !== undefined) {
        cache.delete(key)
        cache.set(key, hit)
        return hit
      }
      let body: unknown
      try {
        const res = await fetchFn(`${base}/tokenize`, {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: payload,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
        if (!res.ok) throw new TokenizerUnavailableError(`tokenize HTTP ${res.status}`)
        body = await res.json()
      } catch (e) {
        if (e instanceof TokenizerUnavailableError) throw e
        throw new TokenizerUnavailableError(`tokenize failed: ${e instanceof Error ? e.name : 'error'}`)
      }
      const n = (body as { count?: unknown } | null)?.count
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) throw new TokenizerUnavailableError('tokenize returned no valid count')
      cache.set(key, n)
      if (cache.size > cacheSize) cache.delete(cache.keys().next().value as string)
      return n
    },
  }
}
