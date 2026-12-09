/**
 * Prompt budget for the brain (the 27B on TRIJYA-7, RC5, 9 Dec 2026).
 *
 * The shared Ollama server has a 12,288-token context and silently cuts a
 * longer prompt to about half; the connector refuses such a prompt (413), so
 * an over-long prompt means no answer. Document answers therefore drop their
 * lowest-ranked passages until the prompt plus the output budget fits.
 *
 * The estimate is the connector's (scripts/nas-connector/brain_core.py): by
 * character class, measured on bylaws text with the served model (English
 * 3.6-4.2 characters per token, Hindi 2.1-2.3), rounded to over-estimate.
 */
import type { ModelMessage } from 'ai'

export const BRAIN_CONTEXT_TOKENS = Number(process.env.BRAIN_LLM_CONTEXT_TOKENS ?? 12_288)
/** The connector's output cap (BRAIN_MAX_PREDICT). */
export const BRAIN_MAX_OUTPUT_TOKENS = Number(process.env.BRAIN_LLM_MAX_OUTPUT_TOKENS ?? 2_500)
const CTX_MARGIN = 64
const MESSAGE_OVERHEAD = 8
const ASCII_PER_TOKEN = 3.0
const OTHER_PER_TOKEN = 1.8

export function estimateTokens(text: string): number {
  let ascii = 0
  let other = 0
  for (const ch of text) {
    if (ch.charCodeAt(0) < 128) ascii++
    else other++
  }
  return Math.floor(ascii / ASCII_PER_TOKEN + other / OTHER_PER_TOKEN)
}

function contentText(m: ModelMessage): string {
  const c = (m as { content: unknown }).content
  if (typeof c === 'string') return c
  if (Array.isArray(c)) return c.map((p) => (p && typeof p === 'object' && 'text' in p ? String((p as { text: unknown }).text) : '')).join('')
  return ''
}

/** Over-estimate of the prompt tokens of these messages on the brain. */
export function messagesTokens(messages: ModelMessage[]): number {
  return messages.reduce((n, m) => n + estimateTokens(contentText(m)) + MESSAGE_OVERHEAD, 0)
}

/** True when the prompt plus the output the brain would write fits its context. */
export function fitsBrain(messages: ModelMessage[], maxOutputTokens: number): boolean {
  const out = Math.min(maxOutputTokens, BRAIN_MAX_OUTPUT_TOKENS)
  return messagesTokens(messages) + out <= BRAIN_CONTEXT_TOKENS - CTX_MARGIN
}

/**
 * The largest n (from `from` down to `min`) whose prompt fits, building the
 * prompt for each n; `min` when even that does not fit (the connector then
 * refuses and the cloud models are tried).
 */
export function largestFitting(from: number, min: number, build: (n: number) => ModelMessage[], maxOutputTokens: number): number {
  let n = from
  while (n > min && !fitsBrain(build(n), maxOutputTokens)) n--
  return Math.max(n, Math.min(min, from))
}
