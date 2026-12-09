/**
 * Draft vs notified (and edition vs edition) redline, feature 5.
 *
 * Deterministic; no language model decides what changed (A3: "LLMs alone
 * produced no usable redline"). Two passes, the way line-diff tools work:
 *   1. align paragraphs (Myers diff on normalised paragraph keys), so moved
 *      boilerplate and page furniture do not shred the comparison;
 *   2. inside each replaced paragraph pair, a word-level diff.
 * Then every number that changed inside a paragraph is listed with its
 * words around it, because for a bylaw the change that matters is usually a
 * number: an FAR, a setback, a height, a fee.
 *
 * Pure: text in, segments out. Unit-tested on real bylaw text shapes.
 */
import { diffArrays } from 'diff'

/** Adjacent index passages overlap (lib/rag/chunk.ts, 150 characters). */
const MAX_OVERLAP = 400
const MIN_OVERLAP = 20

/**
 * Rebuilds a document's text from its passages in order, dropping the part
 * each passage repeats from the one before. The overlap is found by
 * searching for the start of the next passage inside the end of the
 * previous one, so small whitespace changes from cleaning do not break it.
 */
export function joinPassages(passages: string[]): string {
  let out = ''
  for (const raw of passages) {
    const p = raw.replace(/\r\n?/g, '\n')
    if (!out) { out = p; continue }
    const tail = out.slice(-MAX_OVERLAP)
    let cut = 0
    for (let k = Math.min(MAX_OVERLAP, p.length); k >= MIN_OVERLAP; k--) {
      if (tail.endsWith(p.slice(0, k))) { cut = k; break }
    }
    out += (cut ? '' : '\n') + p.slice(cut)
  }
  return out
}

/** Comparison key: case, spacing and punctuation do not count as a change. */
export function paraKey(p: string): string {
  return p.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}%.]+/gu, ' ').replace(/\s+/g, ' ').trim()
}

const LONG = 700

/**
 * Comparison units. Sentences, not layout paragraphs: two copies of the same
 * rules (a gazette print and a department print) break lines and paragraphs
 * differently, and paragraph units then show unchanged text as changed. On
 * the HP 2017 bye-laws vs its gazette copy, paragraph units left 30% of the
 * text unchanged; sentence units are measured in the PR.
 * A clause number ("4.2", "(iii)") also starts a new unit.
 */
export function paragraphs(text: string): string[] {
  const blocks = text.replace(/\r\n?/g, '\n').split(/\n\s*\n|\n(?=\s*(?:\d+(?:\.\d+)*[.)]|\([a-z0-9]+\)|[A-Z][A-Z ]{6,}$))/m)
  const out: string[] = []
  for (const b of blocks) {
    const t = b.replace(/[ \t]+/g, ' ').replace(/\n+/g, ' ').trim()
    if (!t) continue
    for (const sentence of t.split(/(?<=[.;:?])\s+(?=[A-Z(\u0900-\u097F])|(?<=\S)\s+(?=(?:\d+\.){1,3}\d*\s+[A-Z])/)) {
      const u = sentence.trim()
      if (!u) continue
      if (u.length <= LONG) { out.push(u); continue }
      for (let i = 0; i < u.length; i += LONG) out.push(u.slice(i, i + LONG))
    }
  }
  return out
}

export type WordPart = { op: 'eq' | 'del' | 'ins'; text: string }
export type Segment =
  | { kind: 'same'; paras: string[] }
  | { kind: 'changed'; before: string; after: string; parts: WordPart[] }
  | { kind: 'removed'; paras: string[] }
  | { kind: 'added'; paras: string[] }

export interface NumberChange {
  /** Index of the 'changed' segment it came from. */
  segment: number
  /** Words around the change, from the notified/newer text. */
  context: string
  from: string[]
  to: string[]
}

export interface Redline {
  segments: Segment[]
  numbers: NumberChange[]
  /** unchangedShareA: share of the older text kept word for word; unchangedShareB: share of the newer text that was already there. */
  stats: { paragraphsA: number; paragraphsB: number; same: number; changed: number; removed: number; added: number; unchangedShareA: number; unchangedShareB: number }
  truncated: boolean
  /** The exact alignment ran out of time (a rewritten edition): unchanged sentences were found by content, order not kept. */
  rewritten: boolean
}

/** Word overlap of two paragraphs, 0..1; below PAIR_MIN they are shown as removed + added, not as an edit. */
function similarity(a: string, b: string): number {
  const A = new Set(paraKey(a).split(' '))
  const B = new Set(paraKey(b).split(' '))
  if (!A.size || !B.size) return 0
  let n = 0
  for (const w of A) if (B.has(w)) n++
  return (2 * n) / (A.size + B.size)
}
const PAIR_MIN = 0.35

/** Characters per side compared; larger documents are compared up to here and flagged. */
export const MAX_CHARS = 900_000

/** More numbers than this on one side of an edit is a table or map legend, not a clause change. */
const MAX_NUMBERS = 4

const NUM = /\d+(?:[.,]\d+)*(?:\s?%)?/g

function numbersOf(parts: WordPart[], op: 'del' | 'ins'): string[] {
  return parts.filter((p) => p.op === op).flatMap((p) => p.text.match(NUM) ?? []).map((n) => n.replace(/\s/g, ''))
}

/** The changed words with up to `words` words either side, from the newer text. */
function contextOf(parts: WordPart[], words = 8): string {
  const after = parts.filter((p) => p.op !== 'del')
  const i = after.findIndex((p) => p.op === 'ins')
  if (i < 0) return parts.filter((p) => p.op !== 'ins').map((p) => p.text).join('').trim().split(/\s+/).slice(0, words * 2).join(' ')
  const before = after.slice(0, i).map((p) => p.text).join('').trim().split(/\s+/).slice(-words).join(' ')
  const tail = after.slice(i + 1).map((p) => p.text).join('').trim().split(/\s+/).slice(0, words).join(' ')
  return `${before} ${after[i].text.trim()} ${tail}`.replace(/\s+/g, ' ').trim()
}

/**
 * Tokens for the word diff: a number with its decimals, thousands separators
 * and percent sign is one token ("3.0", "1,000", "12.5%"), so a changed
 * setback reads 3.0 -> 4.5, not 3 -> 4 and 0 -> 5 (jsdiff's own word diff
 * splits at the decimal point).
 */
export function tokens(text: string): string[] {
  return text.match(/\d+(?:[.,]\d+)*%?|[\p{L}\p{M}]+|\s+|[^\s]/gu) ?? []
}

export function wordParts(a: string, b: string): WordPart[] {
  const parts: WordPart[] = []
  for (const ch of diffArrays(tokens(a), tokens(b))) {
    const op: WordPart['op'] = ch.added ? 'ins' : ch.removed ? 'del' : 'eq'
    const text = ch.value.join('')
    const last = parts[parts.length - 1]
    if (last && last.op === op) last.text += text
    else parts.push({ op, text })
  }
  return parts
}

/**
 * Time allowed for the exact alignment. Myers diff time grows with the number
 * of edits: two near-identical copies take milliseconds, a rewritten edition
 * (Gujarat GDCR 2006 vs 2016, 7% unchanged) took 7.9 s, long enough to stall
 * the server for everyone.
 */
export const DIFF_TIMEOUT_MS = 1500

/**
 * Linear fallback when the exact alignment times out: every newer unit is
 * unchanged if the same unit exists anywhere in the older text, else added;
 * older units found nowhere in the newer text are listed as removed, first.
 */
export function matchByContent(ka: string[], kb: string[]): Array<{ value: string[]; added: boolean; removed: boolean }> {
  const inA = new Set(ka)
  const inB = new Set(kb)
  const out: Array<{ value: string[]; added: boolean; removed: boolean }> = []
  const push = (v: string, added: boolean, removed: boolean) => {
    const last = out[out.length - 1]
    if (last && last.added === added && last.removed === removed) last.value.push(v)
    else out.push({ value: [v], added, removed })
  }
  // Removed units, in their own order; then the newer text in its order.
  const removedIdx = ka.map((k, i) => (inB.has(k) ? -1 : i)).filter((i) => i >= 0)
  const reorderedA = [...removedIdx.map((i) => ka[i]), ...ka.filter((k) => inB.has(k))]
  for (const k of reorderedA) if (!inB.has(k)) push(k, false, true)
  for (const k of kb) push(k, !inA.has(k), false)
  return out
}

/** The redline of document A (older / draft) against B (newer / notified). */
export function redline(textA: string, textB: string): Redline {
  const truncated = textA.length > MAX_CHARS || textB.length > MAX_CHARS
  const pa = paragraphs(textA.slice(0, MAX_CHARS))
  const pb = paragraphs(textB.slice(0, MAX_CHARS))
  const ka = pa.map(paraKey)
  const kb = pb.map(paraKey)
  const exact = diffArrays(ka, kb, { timeout: DIFF_TIMEOUT_MS })
  const rewritten = !exact
  // Rewritten edition: removed units first (in older order), then the newer text unit by unit.
  const changes = exact ?? matchByContent(ka, kb)
  const inB = new Set(kb)
  const pa2 = exact ? pa : [...pa.filter((_, i) => !inB.has(ka[i])), ...pa.filter((_, i) => inB.has(ka[i]))]

  const segments: Segment[] = []
  let ia = 0, ib = 0
  const push = (s: Segment) => {
    const last = segments[segments.length - 1]
    if (last && last.kind === s.kind && (s.kind === 'same' || s.kind === 'removed' || s.kind === 'added')) (last as { paras: string[] }).paras.push(...(s as { paras: string[] }).paras)
    else segments.push(s)
  }
  for (let c = 0; c < changes.length; c++) {
    const ch = changes[c]
    const n = ch.value.length
    if (!ch.added && !ch.removed) { push({ kind: 'same', paras: pb.slice(ib, ib + n) }); ia += n; ib += n; continue }
    if (ch.removed && changes[c + 1]?.added && !rewritten) {
      // A replaced block: pair paragraphs in order while they look like edits of each other.
      const rem = pa2.slice(ia, ia + n)
      const addN = changes[c + 1].value.length
      const add = pb.slice(ib, ib + addN)
      const pairs = Math.min(rem.length, add.length)
      let k = 0
      for (; k < pairs; k++) {
        if (similarity(rem[k], add[k]) < PAIR_MIN) break
        const parts = wordParts(rem[k], add[k])
        segments.push({ kind: 'changed', before: rem[k], after: add[k], parts })
      }
      if (k < rem.length) push({ kind: 'removed', paras: rem.slice(k) })
      if (k < add.length) push({ kind: 'added', paras: add.slice(k) })
      ia += n; ib += addN; c++
      continue
    }
    if (ch.removed) { push({ kind: 'removed', paras: pa2.slice(ia, ia + n) }); ia += n } else { push({ kind: 'added', paras: pb.slice(ib, ib + n) }); ib += n }
  }

  const numbers: NumberChange[] = []
  segments.forEach((s, i) => {
    if (s.kind !== 'changed') return
    const from = numbersOf(s.parts, 'del')
    const to = numbersOf(s.parts, 'ins')
    // A substitution (some number replaced by another) in a clause, not a table or map legend rewritten.
    const same = from.length === to.length && [...from].sort().join() === [...to].sort().join()
    if (!same && from.length && to.length && from.length <= MAX_NUMBERS && to.length <= MAX_NUMBERS) numbers.push({ segment: i, context: contextOf(s.parts), from, to })
  })

  const count = (k: Segment['kind']) => segments.filter((s) => s.kind === k).reduce((n, s) => n + ('paras' in s ? s.paras.length : 1), 0)
  const same = count('same')
  return {
    segments,
    numbers,
    stats: { paragraphsA: pa.length, paragraphsB: pb.length, same, changed: count('changed'), removed: count('removed'), added: count('added'), unchangedShareA: pa.length ? Math.round((same / pa.length) * 1000) / 1000 : 0, unchangedShareB: pb.length ? Math.round((same / pb.length) * 1000) / 1000 : 0 },
    truncated,
    rewritten,
  }
}

/**
 * For sending: a long run of unchanged units keeps its first and last two,
 * with the count of the ones left out, so a 3,000-unit code with a handful of
 * edits is a small response.
 */
export type SentSegment = Segment & { hidden?: number; hiddenAt?: number }

export function compactSame(segments: Segment[], keep = 2, blocksToo = false): SentSegment[] {
  return segments.map((s) => {
    const cut = s.kind === 'same' || (blocksToo && (s.kind === 'removed' || s.kind === 'added'))
    if (!cut || !('paras' in s) || s.paras.length <= keep * 2 + 1) return s
    return { ...s, paras: [...s.paras.slice(0, keep), ...s.paras.slice(-keep)], hidden: s.paras.length - keep * 2, hiddenAt: keep }
  })
}
