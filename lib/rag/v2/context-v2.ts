/**
 * Context assembly v2 (plan ST1.05.03; RC-C1: the 12,000-character cap cut
 * passages in 41 of 196 prompts; TB4 / gap E9).
 *
 * - Units, in the gate's order, fill the model's real token budget (window -
 *   output reserve - history reserve - the fixed prompt - the question),
 *   counted by the answer model's tokenizer (lib/llm/tokenizer.ts); no
 *   per-passage or total character caps.
 * - At least the top `minUnits` (3) are always kept; under a tiny budget they
 *   are cut to an equal share instead of being dropped.
 * - With budget left, a unit that is a table fragment or ends mid-sentence
 *   is expanded with its neighbours (previous and next passage of the same
 *   document; parent ids replace this in P2).
 * - Document text is stripped of hidden and control characters; the prompt
 *   already wraps it as untrusted data (lib/security/untrusted.ts).
 */
import type { TokenCount } from '@/lib/llm/tokenizer'

/**
 * Hidden-text and control characters that can carry injected instructions
 * or break the prompt: zero-width space, LRM/RLM, word joiner and invisible
 * operators, BOM, bidi embeddings and isolates, Unicode tag characters, C0
 * and C1 controls (newline and tab kept). ZWNJ and ZWJ are kept: Devanagari
 * spelling needs them.
 */
const HIDDEN = /[​‎‏⁠-⁤﻿‪-‮⁦-⁩­]|[\u{E0000}-\u{E007F}]|[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu

export function sanitizeDocumentText(text: string): string {
  return text.replace(HIDDEN, '')
}

/** A table fragment (pipes, tabs or a run of figures per line) or a passage that ends mid-sentence. */
export function needsExpansion(text: string): boolean {
  const t = text.trim()
  if (!t) return false
  const lines = t.split('\n')
  const tableLines = lines.filter((l) => /\|.*\||\t\S+\t|(?:\d[\d.,]*\s+){3,}\d/.test(l)).length
  if (tableLines >= 2 || tableLines / lines.length >= 0.4) return true
  return !/[.!?।:;)\]"'”’]$/u.test(t)
}

export interface AssembleItem<T> {
  item: T
  expanded: boolean
  /** Characters kept when a top unit had to be cut to fit. */
  truncatedTo?: number
}

export interface AssembleOptions<T> {
  budget: number
  count: (text: string) => TokenCount
  /** The unit as it will appear in the prompt (with its label lines). */
  render: (item: T, expanded: boolean, truncateTo?: number) => string
  canExpand: (item: T) => boolean
  textLength: (item: T) => number
  minUnits?: number
}

export interface AssembleResult<T> {
  items: Array<AssembleItem<T>>
  tokens: number
  dropped: number
  expandedCount: number
  truncatedCount: number
  estimated: boolean
}

export function assembleContext<T>(units: T[], o: AssembleOptions<T>): AssembleResult<T> {
  const minUnits = o.minUnits ?? 3
  let estimated = false
  const cost = (s: string) => {
    const c = o.count(s)
    estimated ||= c.estimated
    return c.tokens
  }
  const out: Array<AssembleItem<T> & { tokens: number }> = []
  let used = 0
  let dropped = 0
  const share = Math.max(1, Math.floor(o.budget / minUnits))
  units.forEach((u, i) => {
    const t = cost(o.render(u, false))
    if (used + t <= o.budget) {
      out.push({ item: u, expanded: false, tokens: t })
      used += t
      return
    }
    if (i < minUnits) {
      // A top unit never drops: cut it to its share (or what is left, if more).
      const allow = Math.max(share, o.budget - used)
      const chars = Math.max(200, Math.floor(o.textLength(u) * Math.min(1, allow / t)))
      const tt = cost(o.render(u, false, chars))
      out.push({ item: u, expanded: false, truncatedTo: chars, tokens: tt })
      used += tt
      return
    }
    dropped++
  })
  let expandedCount = 0
  for (const x of out) {
    if (x.truncatedTo !== undefined || !o.canExpand(x.item)) continue
    const t = cost(o.render(x.item, true))
    if (used - x.tokens + t > o.budget) continue
    used += t - x.tokens
    x.tokens = t
    x.expanded = true
    expandedCount++
  }
  return {
    items: out.map(({ tokens: _t, ...rest }) => rest),
    tokens: used,
    dropped,
    expandedCount,
    truncatedCount: out.filter((x) => x.truncatedTo !== undefined).length,
    estimated,
  }
}

/** Tokens left for passages. */
export function passageBudget(p: { windowTokens: number; outputReserveTokens: number; historyReserveTokens: number; fixedPromptTokens: number; questionTokens: number }): number {
  return Math.max(0, p.windowTokens - p.outputReserveTokens - p.historyReserveTokens - p.fixedPromptTokens - p.questionTokens)
}
