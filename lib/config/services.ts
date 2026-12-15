/**
 * Box-service versions and services_hash (plan 06 section 1, RT4-03).
 *
 * Each service answers GET /version. Only the whitelisted fields below are
 * kept (shown and hashed), so nothing else a service puts in its /version
 * body can reach the config-status output. Expected bodies:
 *   rag-core:  { git_sha, image_digest, log_bodies, models: { <role>: { model_id, file_hash, device } } }
 *   embedder:  { image_digest, model_id, model_file_hash, device, log_bodies }
 *   brain:     { runtime_version, quantisation, chat_template_hash, model_file_hash, log_bodies }
 * log_bodies is reported (it must be false) but is not part of the hash.
 */
import { hashOf } from './canonical'
import { knownValue, type Observed } from './remote'

export interface ModelRole { model_id: string | null; file_hash: string | null; device: string | null }
export interface RagCoreVersion { git_sha: string | null; image_digest: string | null; log_bodies: boolean | null; models: Record<string, ModelRole> }
export interface EmbedderVersion { image_digest: string | null; model_id: string | null; model_file_hash: string | null; device: string | null; log_bodies: boolean | null }
export interface BrainVersion { runtime_version: string | null; quantisation: string | null; chat_template_hash: string | null; model_file_hash: string | null; log_bodies: boolean | null }

const MAX_TEXT = 200
const MAX_ROLES = 20

function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v.slice(0, MAX_TEXT) : null
}
function bool(v: unknown): boolean | null {
  return typeof v === 'boolean' ? v : null
}
function obj(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('invalid body')
  return v as Record<string, unknown>
}

export function pickRagCore(body: unknown): RagCoreVersion {
  const b = obj(body)
  const models: Record<string, ModelRole> = {}
  const raw = b.models && typeof b.models === 'object' && !Array.isArray(b.models) ? (b.models as Record<string, unknown>) : {}
  for (const role of Object.keys(raw).filter((r) => /^[a-z0-9_-]{1,40}$/.test(r)).sort().slice(0, MAX_ROLES)) {
    const m = raw[role] && typeof raw[role] === 'object' ? (raw[role] as Record<string, unknown>) : {}
    models[role] = { model_id: str(m.model_id), file_hash: str(m.file_hash), device: str(m.device) }
  }
  return { git_sha: str(b.git_sha), image_digest: str(b.image_digest), log_bodies: bool(b.log_bodies), models }
}

export function pickEmbedder(body: unknown): EmbedderVersion {
  const b = obj(body)
  return { image_digest: str(b.image_digest), model_id: str(b.model_id), model_file_hash: str(b.model_file_hash), device: str(b.device), log_bodies: bool(b.log_bodies) }
}

export function pickBrain(body: unknown): BrainVersion {
  const b = obj(body)
  return {
    runtime_version: str(b.runtime_version), quantisation: str(b.quantisation), chat_template_hash: str(b.chat_template_hash),
    model_file_hash: str(b.model_file_hash), log_bodies: bool(b.log_bodies),
  }
}

export interface ServicesObserved {
  ragCore: Observed<RagCoreVersion>
  embedder: Observed<EmbedderVersion>
  brain: Observed<BrainVersion>
}

function hashInput(r: RagCoreVersion, e: EmbedderVersion, b: BrainVersion) {
  return {
    rag_core: { git_sha: r.git_sha, image_digest: r.image_digest, models: r.models },
    embedder: { image_digest: e.image_digest, model_id: e.model_id, model_file_hash: e.model_file_hash, device: e.device },
    brain: { runtime_version: b.runtime_version, quantisation: b.quantisation, chat_template_hash: b.chat_template_hash, model_file_hash: b.model_file_hash },
  }
}

export interface HashPair { live: string; lastKnown: string | null }

/** live = hash of the live values or "unknown"; lastKnown = hash of live-or-last-seen values (null if never seen). */
export function servicesHash(s: ServicesObserved): HashPair {
  const allLive = s.ragCore.status === 'ok' && s.embedder.status === 'ok' && s.brain.status === 'ok'
  const r = knownValue(s.ragCore), e = knownValue(s.embedder), b = knownValue(s.brain)
  const lastKnown = r && e && b ? hashOf(hashInput(r, e, b)) : null
  return { live: allLive ? (lastKnown as string) : 'unknown', lastKnown }
}

/** The reranker's model id as reported by rag-core (live or last seen). */
export function rerankerModel(s: ServicesObserved): string | null {
  return knownValue(s.ragCore)?.models.reranker?.model_id ?? null
}
