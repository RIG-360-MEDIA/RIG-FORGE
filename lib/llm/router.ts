/**
 * Router v2 for RAG answer calls (plan S4.03; gaps F12, F14, D2, A2).
 * Used by streamPlainAnswer when LLM_ROUTER_V2 is on; off by default.
 *
 *   - Chain: ANSWER_PROVIDER_ORDER with dated model ids (router-config.ts),
 *     narrowed by the egress gate for the prompt's data class (egress.ts).
 *   - Breakers: the existing per-provider breakers (circuit-breaker.ts); a
 *     rate limit with no key left opens the provider at once.
 *   - Timeouts: a first-token timeout per attempt (local / cloud) inside the
 *     total request timeout; a slow provider fails over.
 *   - No partial text: each attempt's text is held server-side and shown only
 *     when that attempt finished well. After a failure mid-answer at most one
 *     more provider is tried.
 *   - Degraded: when no allowed provider answers, the result says
 *     'sources_only' and carries no model text; the caller shows passages.
 *   - Recording: provider, dated model id, data class and every attempt are
 *     returned and logged as one "[llm-route]" JSON line (no content, no keys).
 */
import { streamText, type ModelMessage } from 'ai'

import { CircuitBreakers, isRateLimitError, isTimeoutError, providerBreakers } from './circuit-breaker'
import { classPolicyTable, egressDecision, type DataClass } from './egress'
import { lifecycleWarnings, validateChainPins } from './model-lifecycle'
import { observeResultPromises } from './observe'
import {
  availableKeyCount,
  isAssistantEnabled,
  reportProviderExhausted,
  reportRateLimit,
  selectNextModel,
  type SelectedModel,
} from './provider'
import { getRouterConfig, type EgressPolicy, type ProviderName, type RouterConfig } from './router-config'
import type { StreamMetadata } from './stream'

const MAX_ATTEMPTS = 8
const MAX_OUTPUT_TOKENS = Number(process.env.ASSISTANT_MAX_OUTPUT_TOKENS ?? 800)
const REQUEST_TIMEOUT_MS = Number(process.env.ASSISTANT_REQUEST_TIMEOUT_MS ?? 45_000)
const TOO_LARGE = /request too large|tokens per minute|context length|too many tokens|\b413\b/i

export interface RouteOptions {
  dataClass?: DataClass | readonly DataClass[]
  temperature?: number
  maxOutputTokens?: number
  exclude?: ProviderName[]
  deprioritize?: ProviderName[]
}

export type AttemptOutcome = 'ok' | 'empty' | 'error' | 'rate_limited' | 'first_token_timeout' | 'timeout'

export interface RouteAttempt {
  provider: ProviderName
  model: string
  outcome: AttemptOutcome
  /** The provider had produced text before it failed (that text was discarded). */
  afterText: boolean
  ms: number
  detail?: string
}

export interface RouteResult {
  text: string
  meta: StreamMetadata | null
  degraded: 'sources_only' | null
  dataClasses: DataClass[]
  policy: EgressPolicy
  failClosed: boolean
  attempts: RouteAttempt[]
}

export interface RouterDeps {
  enabled: () => boolean
  select: typeof selectNextModel
  availableKeys: (provider: ProviderName) => number
  reportRateLimit: (provider: ProviderName, apiKey: string) => void
  reportProviderExhausted: (provider: ProviderName) => void
  breakers: CircuitBreakers
  config: () => RouterConfig
  log: (line: string) => void
}

export const defaultRouterDeps: RouterDeps = {
  enabled: isAssistantEnabled,
  select: selectNextModel,
  availableKeys: availableKeyCount,
  reportRateLimit,
  reportProviderExhausted,
  breakers: providerBreakers,
  config: getRouterConfig,
  log: (line) => console.info(line),
}

interface AttemptRun {
  ok: boolean
  text: string
  ms: number
  error?: unknown
  firstTokenTimedOut: boolean
  inputTokens: number | null
  outputTokens: number | null
  finishReason: string | null
}

async function runAttempt(
  sel: SelectedModel,
  system: string | undefined,
  convo: ModelMessage[],
  options: RouteOptions,
  firstTokenMs: number,
): Promise<AttemptRun> {
  const started = Date.now()
  const firstToken = new AbortController()
  let firstTokenTimedOut = false
  const timer = setTimeout(() => {
    firstTokenTimedOut = true
    firstToken.abort(new Error(`first token timeout after ${firstTokenMs} ms`))
  }, firstTokenMs)
  let text = ''
  try {
    const result = streamText({
      model: sel.model,
      ...(system && { system }),
      messages: convo,
      temperature: options.temperature ?? 0.85,
      maxOutputTokens: options.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
      abortSignal: AbortSignal.any([firstToken.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      // Errors are read from the stream below and logged once per attempt.
      onError: () => {},
    })
    observeResultPromises(result)
    let streamError: unknown = null
    for await (const part of result.fullStream) {
      if (part.type === 'text-delta' && part.text) {
        if (!text) clearTimeout(timer)
        text += part.text
      } else if (part.type === 'error') {
        streamError = part.error
      } else if ((part as { type: string }).type === 'abort') {
        streamError ??= new Error('aborted')
      }
    }
    if (streamError) throw streamError
    const usage = await Promise.resolve(result.usage).catch(() => undefined)
    const finishReason = await Promise.resolve(result.finishReason).catch(() => null)
    return {
      ok: true,
      text,
      ms: Date.now() - started,
      firstTokenTimedOut,
      inputTokens: usage?.inputTokens ?? null,
      outputTokens: usage?.outputTokens ?? null,
      finishReason: finishReason ?? null,
    }
  } catch (error) {
    return { ok: false, text, ms: Date.now() - started, error, firstTokenTimedOut, inputTokens: null, outputTokens: null, finishReason: null }
  } finally {
    clearTimeout(timer)
  }
}

/** Feeds one failed attempt into key cooldowns and the breaker; returns its outcome. */
function recordFailure(sel: SelectedModel, run: AttemptRun, deps: RouterDeps): { outcome: AttemptOutcome; detail: string } {
  const detail = run.ok ? 'empty reply' : errMsg(run.error)
  if (run.ok) {
    deps.breakers.recordFailure(sel.provider, 'empty reply')
    deps.reportRateLimit(sel.provider, sel.apiKey)
    return { outcome: 'empty', detail }
  }
  if (run.firstTokenTimedOut && !run.text) {
    deps.breakers.recordFailure(sel.provider, 'first token timeout')
    deps.reportRateLimit(sel.provider, sel.apiKey)
    return { outcome: 'first_token_timeout', detail }
  }
  if (isRateLimitError(run.error)) {
    deps.reportRateLimit(sel.provider, sel.apiKey)
    if (deps.availableKeys(sel.provider) === 0) deps.breakers.recordRateLimit(sel.provider)
    return { outcome: 'rate_limited', detail }
  }
  if (TOO_LARGE.test(detail)) {
    deps.reportProviderExhausted(sel.provider)
    deps.breakers.recordFailure(sel.provider, detail)
    return { outcome: 'error', detail }
  }
  const timeout = isTimeoutError(run.error)
  deps.breakers.recordFailure(sel.provider, timeout ? 'timeout' : detail)
  deps.reportRateLimit(sel.provider, sel.apiKey)
  return { outcome: timeout ? 'timeout' : 'error', detail }
}

/**
 * Write one answer through the chain. Never throws for a provider failure;
 * `emit` is called at most once, with the whole answer of the provider that
 * finished well.
 */
export async function routeAnswer(
  messages: ModelMessage[],
  options: RouteOptions,
  emit: (delta: string) => void,
  deps: RouterDeps = defaultRouterDeps,
): Promise<RouteResult> {
  const cfg = deps.config()
  const gate = egressDecision(cfg.answerOrder, options.dataClass, cfg)
  const attempts: RouteAttempt[] = []
  const finish = (text: string, meta: StreamMetadata | null): RouteResult => {
    const result: RouteResult = {
      text,
      meta,
      degraded: meta ? null : 'sources_only',
      dataClasses: gate.classes,
      policy: gate.policy,
      failClosed: gate.failClosed,
      attempts,
    }
    deps.log(`[llm-route] ${JSON.stringify({
      classes: gate.classes,
      policy: gate.policy,
      failClosed: gate.failClosed,
      removed: gate.removed,
      provider: meta?.provider ?? null,
      model: meta?.model ?? null,
      degraded: result.degraded,
      attempts: attempts.map((a) => ({ provider: a.provider, model: a.model, outcome: a.outcome, afterText: a.afterText, ms: a.ms })),
    })}`)
    return result
  }

  if (!deps.enabled() || gate.allowed.length === 0) return finish('', null)

  const system = messages.filter((m) => m.role === 'system').map((m) => (typeof m.content === 'string' ? m.content : '')).filter(Boolean).join('\n\n') || undefined
  const convo = messages.filter((m) => m.role !== 'system')
  let hopsLeftAfterMidAnswerFailure: number | null = null

  for (let a = 0; a < MAX_ATTEMPTS; a++) {
    if (hopsLeftAfterMidAnswerFailure === 0) break
    const sel = deps.select({ order: gate.allowed, exclude: options.exclude, deprioritize: options.deprioritize, dataClass: options.dataClass })
    if (!sel) break
    const firstTokenMs = sel.provider === 'local' ? cfg.firstTokenMs.local : cfg.firstTokenMs.cloud
    const run = await runAttempt(sel, system, convo, options, firstTokenMs)
    if (hopsLeftAfterMidAnswerFailure !== null) hopsLeftAfterMidAnswerFailure--

    if (run.ok && run.text.trim()) {
      deps.breakers.recordSuccess(sel.provider)
      attempts.push({ provider: sel.provider, model: sel.modelName, outcome: 'ok', afterText: true, ms: run.ms })
      emit(run.text)
      return finish(run.text, {
        provider: sel.provider,
        model: sel.modelName,
        inputTokens: run.inputTokens,
        outputTokens: run.outputTokens,
        latencyMs: run.ms,
        toolCalls: [],
        finishReason: run.finishReason,
        fallback: false,
      })
    }

    const { outcome, detail } = recordFailure(sel, run, deps)
    const afterText = run.text.length > 0
    attempts.push({ provider: sel.provider, model: sel.modelName, outcome, afterText, ms: run.ms, detail: detail.slice(0, 160) })
    if (afterText && hopsLeftAfterMidAnswerFailure === null) hopsLeftAfterMidAnswerFailure = 1
  }
  return finish('', null)
}

/**
 * Non-secret router state for /api/config-status (I-09, built in S0.02):
 * chain with dated model ids and recorded terms, class policies, breaker and
 * timeout values with their source, pin errors and lifecycle warnings.
 */
export function routerStatus(cfg: RouterConfig = getRouterConfig()) {
  return {
    routerV2: cfg.routerV2,
    answerChain: cfg.answerOrder.map((p) => ({ provider: p, model: cfg.models[p], ...cfg.terms[p] })),
    assistantOrder: cfg.assistantOrder,
    classPolicies: classPolicyTable(cfg.classPolicies),
    breaker: cfg.breaker,
    firstTokenMs: cfg.firstTokenMs,
    sources: cfg.sources,
    pinErrors: validateChainPins(cfg),
    lifecycle: lifecycleWarnings(cfg.models, cfg.answerOrder),
    warnings: cfg.warnings,
  }
}

function errMsg(err: unknown): string {
  if (!err) return 'unknown'
  if (err instanceof Error) return err.message.split('\n')[0]?.slice(0, 200) ?? err.message
  if (typeof err === 'object') {
    try {
      return JSON.stringify(err).slice(0, 200)
    } catch {
      return String(err).slice(0, 200)
    }
  }
  return String(err).slice(0, 200)
}
