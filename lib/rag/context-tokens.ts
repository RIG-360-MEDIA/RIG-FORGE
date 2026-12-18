/**
 * RAG_ANSWER_CONTEXT_BUDGET (default unset = off): the passages in the answer
 * prompt are capped by characters (CONTEXT_CHARS 12,000), but Hindi text uses
 * about two and a half times as many tokens per character as English. Groq's
 * free tier refuses a request over its per-minute input limit (7,000 tokens
 * for qwen/qwen3.8-27b), so a Hindi or mixed question sent about 7,060 tokens
 * and every provider failed ("the answer writer is unavailable").
 *
 * With this set to N, passages are added only while their estimated tokens
 * stay within N (the first passage is always kept). The instructions around
 * them are about 3,100 tokens, so N = 3,300 fits a 7,000-token limit.
 */
export function contextTokenBudget(raw: string | undefined = process.env.RAG_ANSWER_CONTEXT_BUDGET): number | null {
  const n = Number(raw?.trim())
  return Number.isInteger(n) && n >= 500 && n <= 100_000 ? n : null
}

const DEVANAGARI = /[\u0900-\u097F]/g

/** A cautious token estimate: Devanagari 0.7 per character, everything else 0.27. */
export function estimateTokens(text: string): number {
  const dev = (text.match(DEVANAGARI) ?? []).length
  return Math.ceil(dev * 0.7 + (text.length - dev) * 0.27)
}
