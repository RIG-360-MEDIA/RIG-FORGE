/**
 * High-level generate() that wraps the provider abstraction with
 * automatic fallback. The route layer calls this; it handles:
 *
 *   - Selecting a provider/key pair
 *   - Catching 429s, marking the key cool, retrying with the next
 *   - Logging which provider+model actually served the response
 *   - Returning a uniform shape regardless of provider
 *
 * For now this is a non-streaming generateText wrapper. Streaming will
 * be layered on once the basic path is working.
 */

import { generateText, stepCountIs, type ModelMessage, type ToolSet } from 'ai'

import {
  isAssistantEnabled,
  selectNextModel,
  reportRateLimit,
  type ProviderName,
  type SelectedModel,
} from './provider'
import { isTimeoutError, providerBreakers } from './circuit-breaker'
import { effectiveDataClass, type DataClass } from './egress'

export interface ToolCallRecord {
  name: string
  args: unknown
  result: unknown
  errored: boolean
}

export interface GenerateResult {
  text: string
  provider: ProviderName | null      // null = canned/fallback response
  model: string | null
  inputTokens: number | null
  outputTokens: number | null
  latencyMs: number
  fallback: boolean                  // true if no provider was reachable
  toolCalls: ToolCallRecord[]        // empty if the model didn't reach for tools
}

// Cap on how many provider/key attempts we make in one request. Should be
// >= the total number of API keys across all providers so the full pool
// gets a chance before we surrender. Bumping it costs nothing — the loop
// exits early as soon as selectNextModel() returns null.
const MAX_FALLBACK_ATTEMPTS = 10
const MAX_TOOL_STEPS = 3         // up to 3 tool calls per LLM turn
// Phase-0 reliability guardrails (see lib/llm/stream.ts).
const MAX_OUTPUT_TOKENS = Number(process.env.ASSISTANT_MAX_OUTPUT_TOKENS ?? 800)
const REQUEST_TIMEOUT_MS = Number(process.env.ASSISTANT_REQUEST_TIMEOUT_MS ?? 45_000)

export interface GenerateOptions {
  /** Optional tools the LLM may call mid-generation. */
  tools?: ToolSet
  /**
   * What the prompt carries (lib/llm/egress.ts). With router v2 on, no class
   * or a nas_* tool means NAS: local host only (RT-B-08).
   */
  dataClass?: DataClass | readonly DataClass[]
}

export async function generate(
  messages: ModelMessage[],
  options: GenerateOptions = {},
): Promise<GenerateResult> {
  if (!isAssistantEnabled()) {
    return canned("Forgie is currently disabled. Set ASSISTANT_ENABLED=true and add API keys to enable.")
  }

  const t0 = Date.now()
  let lastError: unknown = null

  // The AI SDK prefers a dedicated `system` option over a role:'system'
  // entry inside `messages` (the latter logs a prompt-injection warning and
  // is discouraged). Callers still hand us one array; split it here so every
  // caller is fixed centrally.
  const systemText = extractSystem(messages)
  const convo = messages.filter((m) => m.role !== 'system')

  for (let attempt = 0; attempt < MAX_FALLBACK_ATTEMPTS; attempt++) {
    const selection = selectNextModel({ dataClass: effectiveDataClass(options.dataClass, Object.keys(options.tools ?? {})) })
    if (!selection) {
      // Every provider exhausted — return canned response
      return canned(
        "I'm getting a lot of traffic right now. Give me a moment and try again — should be back to normal shortly.",
        Date.now() - t0,
      )
    }

    try {
      // Per-attempt: if tool calling fails (provider rejects the schema),
      // we retry the SAME key without tools so the user still gets an
      // answer from context. Tool-call errors aren't the user's fault.
      let result
      try {
        result = await generateText({
          model: selection.model,
          ...(systemText && { system: systemText }),
          messages: convo,
          temperature: 0.85,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          abortSignal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          ...(options.tools && {
            tools: options.tools,
            stopWhen: stepCountIs(MAX_TOOL_STEPS),
          }),
        })
      } catch (toolErr) {
        const usedTools = !!options.tools
        const isToolErr = usedTools && looksLikeToolCallError(toolErr)
        if (!isToolErr) throw toolErr
        console.warn(
          `[llm] ${selection.provider} rejected tool schema, retrying without tools: ${errToSummary(toolErr)}`,
        )
        result = await generateText({
          model: selection.model,
          ...(systemText && { system: systemText }),
          messages: convo,
          temperature: 0.85,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          abortSignal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        })
      }

      // Flatten tool calls/results across steps into a single audit-friendly list
      const toolCalls: ToolCallRecord[] = []
      for (const step of result.steps ?? []) {
        const calls = step.content.filter((c) => c.type === 'tool-call')
        const results = step.content.filter(
          (c) => c.type === 'tool-result' || c.type === 'tool-error',
        )
        for (const call of calls) {
          const match = results.find(
            (r) => 'toolCallId' in r && r.toolCallId === call.toolCallId,
          )
          toolCalls.push({
            name: call.toolName,
            args: call.input,
            result:
              match && 'output' in match
                ? match.output
                : match && 'error' in match
                  ? String(match.error)
                  : null,
            errored: match?.type === 'tool-error',
          })
        }
      }

      providerBreakers.recordSuccess(selection.provider)
      return {
        text: result.text,
        provider: selection.provider,
        model: selection.modelName,
        inputTokens: result.usage?.inputTokens ?? null,
        outputTokens: result.usage?.outputTokens ?? null,
        latencyMs: Date.now() - t0,
        fallback: false,
        toolCalls,
      }
    } catch (err) {
      lastError = err
      const isRateLimit = looksLikeRateLimit(err)
      const errSummary = errToSummary(err)
      // Gap F14: outages and timeouts count towards the provider's breaker;
      // a rate-limited key does not (its cooldown handles it).
      if (!isRateLimit) providerBreakers.recordFailure(selection.provider, isTimeoutError(err) ? 'timeout' : errSummary)
      if (isRateLimit) {
        console.warn(`[llm] ${selection.provider} rate-limited (key ending ...${selection.apiKey.slice(-6)}), trying next: ${errSummary}`)
        reportRateLimit(selection.provider, selection.apiKey)
        continue
      }
      console.warn(`[llm] ${selection.provider} errored (key ending ...${selection.apiKey.slice(-6)}), trying next: ${errSummary}`)
      reportRateLimit(selection.provider, selection.apiKey)
      continue
    }
  }

  console.error('[llm] all providers exhausted, last error:', lastError)
  return canned(
    "Hit a snag with all my upstream providers. Try again in a minute — if it keeps happening, ping an admin.",
    Date.now() - t0,
  )
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

// Join all role:'system' messages into one string for the AI SDK's `system`
// option. Returns undefined when there are none (so we can conditionally
// spread it). System messages always carry string content in our usage; the
// typeof guard keeps TypeScript happy against the ModelMessage union.
/**
 * One completion, no tools, on a model the caller already chose with
 * selectNextModel({ dataClass }), which applied the egress gate for that class
 * (RT-B-08). For callers that keep their own retry loop (proposals), so no
 * caller outside lib/llm imports the AI SDK's generateText directly and the
 * call-site scan sees the class at the selection.
 */
export async function completeOnce(
  selection: Pick<SelectedModel, 'model'>,
  params: { system?: string; messages: ModelMessage[]; temperature?: number; maxOutputTokens?: number; timeoutMs: number },
): Promise<{ text: string }> {
  const r = await generateText({
    model: selection.model,
    ...(params.system && { system: params.system }),
    messages: params.messages,
    temperature: params.temperature,
    maxOutputTokens: params.maxOutputTokens,
    abortSignal: AbortSignal.timeout(params.timeoutMs),
  })
  return { text: r.text }
}

function extractSystem(messages: ModelMessage[]): string | undefined {
  const parts = messages
    .filter((m) => m.role === 'system')
    .map((m) => (typeof m.content === 'string' ? m.content : ''))
    .filter(Boolean)
  return parts.length ? parts.join('\n\n') : undefined
}

function canned(text: string, latencyMs = 0): GenerateResult {
  return {
    text,
    provider: null,
    model: null,
    inputTokens: null,
    outputTokens: null,
    latencyMs,
    fallback: true,
    toolCalls: [],
  }
}

function errToSummary(err: unknown): string {
  if (!err || typeof err !== 'object') return String(err)
  const e = err as { statusCode?: number; status?: number; message?: string; name?: string }
  const code = e.statusCode ?? e.status ?? '?'
  const msg = e.message?.split('\n')[0]?.slice(0, 200) ?? e.name ?? 'unknown'
  return `[${code}] ${msg}`
}

function looksLikeToolCallError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { statusCode?: number; status?: number; message?: string }
  const code = e.statusCode ?? e.status
  // Tool-related errors are typically 400 (bad request) with messages
  // mentioning function/tool call problems. We're conservative — only
  // match clear tool-call failures to avoid masking real bugs.
  if (code !== 400) return false
  if (typeof e.message !== 'string') return false
  return /tool|function|failed_generation|adjust your prompt/i.test(e.message)
}

function looksLikeRateLimit(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { statusCode?: number; status?: number; message?: string }
  if (e.statusCode === 429 || e.status === 429) return true
  if (typeof e.message === 'string' && /rate.?limit|too many requests|quota/i.test(e.message)) {
    return true
  }
  return false
}
