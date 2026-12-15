/**
 * Real token counts for the answer model (plan ST1.05.01; RC-C1: the
 * character estimate said "fits" for prompts the brain refused, "9906 +
 * 2500 > 12288").
 *
 * - A byte-level BPE tokenizer loaded once from a Hugging Face
 *   tokenizer.json (RAG_TOKENIZER_FILE: the Qwen tokenizer of the 27B brain).
 *   Qwen2's pre-tokenizer pattern, GPT-2 byte-to-unicode mapping, merges by
 *   rank. Special tokens are not counted (the chat template adds a few per
 *   message: RAG_CHAT_TEMPLATE_TOKENS per message).
 * - When no tokenizer file is configured or it cannot be read: the
 *   character estimate (lib/rag/condense.ts) plus a 15% safety margin,
 *   flagged `estimated` so the caller can log it.
 * - countTokensRemote: the S4.02 tokenizer endpoint (llama.cpp /tokenize
 *   shape: {"content": ...} -> {"tokens": [...]}) when RAG_TOKENIZER_URL is set.
 * Cloud providers (tiktoken families) use the estimate with margin until a
 * per-provider tokenizer is added (deferred: no tokenizer files in the repo).
 */
import { readFileSync } from 'fs'

import { estimateTokens } from '../rag/condense'

export interface TokenCount {
  tokens: number
  /** True when the count is the character estimate plus margin, not a real tokenizer. */
  estimated: boolean
}

export interface Tokenizer {
  name: string
  count(text: string): number
}

export const ESTIMATE_MARGIN = 1.15

// Qwen2 pre-tokenizer pattern; JS has no inline (?i:), so the contractions are spelled out.
const QWEN_PATTERN = /(?:'[sS]|'[tT]|'[rR][eE]|'[vV][eE]|'[mM]|'[lL][lL]|'[dD])|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+/gu

function bytesToUnicode(): string[] {
  const bs: number[] = []
  for (let b = 33; b <= 126; b++) bs.push(b)
  for (let b = 161; b <= 172; b++) bs.push(b)
  for (let b = 174; b <= 255; b++) bs.push(b)
  const cs = [...bs]
  let n = 0
  for (let b = 0; b < 256; b++) {
    if (!bs.includes(b)) { bs.push(b); cs.push(256 + n); n++ }
  }
  const map: string[] = new Array(256)
  bs.forEach((b, i) => { map[b] = String.fromCodePoint(cs[i]!) })
  return map
}

export interface TokenizerJson {
  model: { type?: string; vocab: Record<string, number>; merges: Array<string | [string, string]> }
}

/** A byte-level BPE tokenizer from a tokenizer.json object. */
export function byteLevelBpe(json: TokenizerJson, name = 'bpe'): Tokenizer {
  const vocab = json.model.vocab
  const ranks = new Map<string, number>()
  json.model.merges.forEach((m, i) => {
    const pair = Array.isArray(m) ? m : (m.split(' ') as [string, string])
    ranks.set(`${pair[0]}\u0000${pair[1]}`, i)
  })
  const byteMap = bytesToUnicode()
  const encoder = new TextEncoder()
  const cache = new Map<string, number>()

  const bpeCount = (word: string): number => {
    const had = cache.get(word)
    if (had !== undefined) return had
    let syms = [...word]
    while (syms.length > 1) {
      let best = -1, bestRank = Infinity
      for (let i = 0; i < syms.length - 1; i++) {
        const r = ranks.get(`${syms[i]}\u0000${syms[i + 1]}`)
        if (r !== undefined && r < bestRank) { bestRank = r; best = i }
      }
      if (best < 0) break
      const a = syms[best]!, b = syms[best + 1]!
      const next: string[] = []
      for (let i = 0; i < syms.length; i++) {
        if (i < syms.length - 1 && syms[i] === a && syms[i + 1] === b) { next.push(a + b); i++ } else next.push(syms[i]!)
      }
      syms = next
    }
    // A symbol missing from the vocabulary counts one per character (byte fallback).
    const n = syms.reduce((acc, s) => acc + (s in vocab ? 1 : [...s].length), 0)
    if (cache.size < 50_000) cache.set(word, n)
    return n
  }

  return {
    name,
    count(text: string): number {
      let total = 0
      for (const piece of text.normalize('NFC').match(QWEN_PATTERN) ?? []) {
        const mapped = [...encoder.encode(piece)].map((b) => byteMap[b]!).join('')
        total += bpeCount(mapped)
      }
      return total
    },
  }
}

let loaded: { file: string | null; tokenizer: Tokenizer | null } | null = null

/** The configured tokenizer (read once per file), or null when none is configured or readable. */
export function answerTokenizer(file = process.env.RAG_TOKENIZER_FILE?.trim() || null): Tokenizer | null {
  if (loaded && loaded.file === file) return loaded.tokenizer
  let tokenizer: Tokenizer | null = null
  if (file) {
    try {
      tokenizer = byteLevelBpe(JSON.parse(readFileSync(file, 'utf8')) as TokenizerJson, file)
    } catch (e) {
      console.warn('[tokenizer] RAG_TOKENIZER_FILE not readable; using the estimate with a 15% margin:', (e as Error).message.slice(0, 120))
    }
  }
  loaded = { file, tokenizer }
  return tokenizer
}

/** For tests: forget the loaded tokenizer. */
export function resetTokenizer(): void {
  loaded = null
}

export function countTokens(text: string, tokenizer: Tokenizer | null = answerTokenizer()): TokenCount {
  if (tokenizer) return { tokens: tokenizer.count(text), estimated: false }
  return { tokens: Math.ceil(estimateTokens(text) * ESTIMATE_MARGIN), estimated: true }
}

/** Tokens the chat template adds per message (role markers). */
export const CHAT_TEMPLATE_TOKENS = Number(process.env.RAG_CHAT_TEMPLATE_TOKENS ?? 8)

/** The S4.02 tokenizer endpoint, when configured; null when not or on any failure. */
export async function countTokensRemote(text: string, url = process.env.RAG_TOKENIZER_URL?.trim(), timeoutMs = 3000): Promise<number | null> {
  if (!url) return null
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: text }), signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) return null
    const body = (await res.json()) as { tokens?: unknown[]; count?: number }
    return typeof body.count === 'number' ? body.count : Array.isArray(body.tokens) ? body.tokens.length : null
  } catch {
    return null
  }
}
