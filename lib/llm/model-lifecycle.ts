/**
 * Provider model lifecycle (plan S4.03; facts checked 15 Dec 2026 in
 * plan/evidence/provider-lifecycle-2026-12-15.md, official pages named per
 * row). Used for the start-up warning about dead or dying model ids and for
 * the chain pin check. The live model-list call (ST4.01.01) overrides this.
 */
import type { ProviderName, RouterConfig } from './router-config'

export type LifecycleStatus = 'shut_down' | 'deprecated' | 'unverified'

export interface LifecycleEntry {
  provider: ProviderName
  ids: readonly string[]
  status: LifecycleStatus
  /** ISO date the API stops serving the id, when announced. */
  shutdown?: string
  replacement?: string
  source: string
}

export const MODEL_LIFECYCLE: readonly LifecycleEntry[] = [
  {
    provider: 'gemini',
    ids: ['gemini-1.5-flash'],
    status: 'shut_down',
    shutdown: '2025-09-29',
    replacement: 'a current Gemini Flash id from models.list',
    source: 'https://ai.google.dev/gemini-api/docs/changelog',
  },
  {
    provider: 'groq',
    ids: ['llama-3.3-70b-versatile'],
    status: 'shut_down',
    shutdown: '2026-08-16',
    replacement: 'openai/gpt-oss-120b',
    source: 'https://console.groq.com/docs/deprecations',
  },
  {
    provider: 'openai',
    ids: ['gpt-4.1-mini', 'gpt-4.1-mini-2025-04-14'],
    status: 'deprecated',
    shutdown: '2027-01-14',
    replacement: 'gpt-6-luna',
    source: 'https://developers.openai.com/api/docs/deprecations',
  },
  {
    provider: 'cerebras',
    ids: ['llama-3.3-70b'],
    status: 'unverified',
    source: 'https://inference-docs.cerebras.ai/support/deprecation',
  },
]

const DAY_MS = 86_400_000

export function lifecycleOf(provider: ProviderName, modelId: string): LifecycleEntry | null {
  return MODEL_LIFECYCLE.find((e) => e.provider === provider && e.ids.includes(modelId)) ?? null
}

/**
 * One warning per configured provider whose model id is shut down, deprecated
 * or of unverified status. Dead ids say so plainly: that provider cannot
 * answer and every request to it is a wasted failover hop.
 */
export function lifecycleWarnings(
  models: Partial<Record<ProviderName, string>>,
  configured: readonly ProviderName[],
  now: Date = new Date(),
): string[] {
  const out: string[] = []
  for (const provider of configured) {
    const id = models[provider]
    if (!id) continue
    const entry = lifecycleOf(provider, id)
    if (!entry) continue
    const replace = entry.replacement ? `; replacement: ${entry.replacement}` : ''
    const shutdownAt = entry.shutdown ? Date.parse(`${entry.shutdown}T00:00:00Z`) : NaN
    if (entry.status === 'unverified') {
      out.push(`${provider}: model ${id} has no confirmed lifecycle status; confirm with the live model list (${entry.source})`)
    } else if (Number.isFinite(shutdownAt) && shutdownAt <= now.getTime()) {
      out.push(`${provider}: model ${id} is DEAD (shut down ${entry.shutdown}); this provider cannot answer until its model id is changed${replace} (${entry.source})`)
    } else {
      const days = Number.isFinite(shutdownAt) ? Math.ceil((shutdownAt - now.getTime()) / DAY_MS) : null
      out.push(`${provider}: model ${id} is deprecated${entry.shutdown ? `, shuts down ${entry.shutdown} (${days} days)` : ''}${replace} (${entry.source})`)
    }
  }
  return out
}

/** A dated snapshot id (gpt-4.1-mini-2025-04-14, ...-20250514) or a numbered version (gemini-2.0-flash-001). */
export function isVersionedModelId(id: string): boolean {
  return /\d{4}-\d{2}-\d{2}/.test(id) || /[-@]\d{8}(\b|$)/.test(id) || /-\d{3}$/.test(id)
}

/**
 * The pin rule for the RAG answer chain (ST4.03.01 `config-pins`): every cloud
 * member has a versioned model id (or a recorded reason why the provider
 * offers none), is on a paid tier, and is not a dead id. Returns the errors.
 */
export function validateChainPins(cfg: Pick<RouterConfig, 'answerOrder' | 'models' | 'terms'>, now: Date = new Date()): string[] {
  const errors: string[] = []
  for (const p of cfg.answerOrder) {
    if (p === 'local') continue
    const id = cfg.models[p]
    const terms = cfg.terms[p]
    if (!isVersionedModelId(id) && !terms.undatedReason) errors.push(`${p}: model id ${id} is not versioned (pin a dated id or record undatedReason)`)
    if (terms.tier !== 'paid') errors.push(`${p}: tier is ${terms.tier}, the answer chain allows paid tiers only`)
    const entry = lifecycleOf(p, id)
    if (entry?.shutdown && Date.parse(`${entry.shutdown}T00:00:00Z`) <= now.getTime()) errors.push(`${p}: model id ${id} is shut down`)
  }
  return errors
}
