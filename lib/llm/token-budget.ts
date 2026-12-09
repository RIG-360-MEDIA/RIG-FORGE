/**
 * Prompt budget for the brain (the 27B on TRIJYA-7, RC5, 9 Dec 2026).
 *
 * The shared Ollama server has a 12,288-token context and silently cuts a
 * longer prompt to about half; the connector refuses such a prompt (413), so
 * an over-long prompt means no answer. Document answers therefore drop their
 * lowest-ranked passages until the prompt plus the output budget fits.
 *
 * The estimate is the connector's (scripts/nas-connector/brain_core.py),
 * calibrated on 488 texts measured with the served model (9 Dec 2026): 480
 * bylaws passages plus extreme tables. The model splits every ASCII digit
 * into one token and every Devanagari digit into two, and spends tokens on
 * gaps between table columns (a table runs at about 1.2 characters per token,
 * prose at 5), so the estimate weighs character classes separately; it never
 * under-counted a measured text.
 */
import type { ModelMessage } from 'ai'

export const BRAIN_CONTEXT_TOKENS = Number(process.env.BRAIN_LLM_CONTEXT_TOKENS ?? 12_288)
/** The connector's output cap (BRAIN_MAX_PREDICT). */
export const BRAIN_MAX_OUTPUT_TOKENS = Number(process.env.BRAIN_LLM_MAX_OUTPUT_TOKENS ?? 2_500)
const CTX_MARGIN = 64
const MESSAGE_OVERHEAD = 8
/** Weights: ASCII digit, Devanagari digit, other ASCII symbol, whitespace run, extra whitespace, ASCII letter, other. */
const OVER = [1.0, 2.0, 0.8, 1.0, 0.7, 1 / 4.5, 1 / 2.0] as const

export function estimateTokens(text: string): number {
  const f = [0, 0, 0, 0, 0, 0, 0]
  let prevWs = false
  for (const ch of text) {
    if (/\s/u.test(ch)) {
      f[prevWs ? 4 : 3]!++
      prevWs = true
      continue
    }
    prevWs = false
    const c = ch.codePointAt(0)!
    if (c >= 48 && c <= 57) f[0]!++
    else if (c >= 0x966 && c <= 0x96f) f[1]!++
    else if (c < 128 && /[A-Za-z]/.test(ch)) f[5]!++
    else if (c < 128) f[2]!++
    else f[6]!++
  }
  return Math.floor(f.reduce((n, x, i) => n + x * OVER[i]!, 0)) + 1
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
