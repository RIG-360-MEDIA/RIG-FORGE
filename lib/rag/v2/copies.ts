/**
 * Same passage, many documents (RC9, 9 Dec 2026; carried from PR-B, branch
 * claude/rag-correctness-2f58fd commits 4d4d08c, 84e48cf, a05dd5b). Used
 * by the v2 grouping (group.ts) for near-copies that a text hash misses
 * (a copy cut a few characters earlier or later). v1 is unchanged.
 *
 * The bylaws library holds 36 copies of the BIS model regulations (SP 73:2023
 * and one "Final Standardized Development and Building Regulations" per state
 * or UT, the same text under another cover). A search across states got the
 * same passage from 25 of them in its top 30, and the clause that answered
 * (NBC 9.5.2: slaughter houses 10 km from an aerodrome) was not in the top 60.
 * The new build reads a near-duplicate document once (services/ingest
 * near_dup.py); this keeps the search right on any index: copies of one
 * passage are one candidate.
 *
 * Copies (red team 9 Dec, MAJOR 3): the words IN ORDER. The first version
 * compared an unordered word set, so a row with its values swapped ("front
 * 3 m, rear 6 m" / "front 6 m, rear 3 m"), a negation, or two use labels
 * swapped counted as one passage. Now the shorter passage, without its first
 * and last EDGE words (a copy cut a few characters earlier or later starts
 * and ends with a partial word), must appear word for word, in order, in
 * the longer one, the two may differ in length by at most 2 x EDGE words,
 * and every figure inside the longer one must be in the shorter one.
 *
 * Which copy is kept: the best-scored. Copies within COPY_SCORE_TIE of it
 * are equally good matches, and then the caller's preference decides (the
 * chosen state's own document, one in force over a model or draft, the
 * newer one), in the best copy's place in the order.
 */
import { createHash } from 'crypto'
import { documentPriority } from '../query-match'
import { documentYear } from '../years'

const EDGE = 3
/** Below this many words, copies must match word for word (no edge allowance). */
const SHORT = 2 * EDGE + 8
/** Words per anchor shingle used to find copy candidates. */
const K = 4
/** Copies whose scores differ by at most this are equally good matches. */
export const COPY_SCORE_TIE = 0.02

export function words(text: string): string[] {
  return text.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+(?:\.\d+)?/gu) ?? []
}
const hasDigit = (w: string) => /\d/.test(w)
const inner = (w: string[]) => (w.length > SHORT ? w.slice(EDGE, w.length - EDGE) : w)
const joined = (w: string[]) => ` ${w.join(' ')} `

/** The passage's words in order, hashed: equal only for the same words in the same order. */
export function passageFingerprint(text: string): string {
  return createHash('sha1').update(words(text).join(' ')).digest('hex')
}

/** Is one passage a copy of the other (see the file comment)? */
export function isCopy(a: string, b: string): boolean {
  return copyOf(words(a), words(b))
}

/** isCopy on pre-split words (group.ts splits each text once). */
export function copyOf(wa: string[], wb: string[]): boolean {
  const [s, l] = wa.length <= wb.length ? [wa, wb] : [wb, wa]
  if (s.length <= SHORT || l.length <= SHORT) return s.length === l.length && s.join(' ') === l.join(' ')
  if (l.length - s.length > 2 * EDGE) return false
  const at = joined(l).indexOf(joined(inner(s)))
  if (at < 0) return false
  // Align the two: s[i] is l[i + shift]. Every figure of s must be the same
  // word in l, except a word cut at an edge (s's first word may be the end of
  // its counterpart, its last the start), or one beyond l's end. Figures at
  // the edges count too (independent review 9 Dec: "... side 0" / "... side 2").
  const shift = joined(l).slice(0, at).split(' ').filter(Boolean).length - EDGE
  for (let i = 0; i < s.length; i++) {
    if (!hasDigit(s[i]!)) continue
    const other = l[i + shift]
    if (other === undefined || other === s[i]) continue
    if (i === 0 && other.endsWith(s[i]!)) continue
    if (i === s.length - 1 && other.startsWith(s[i]!)) continue
    return false
  }
  const sFigures = new Set(s.filter(hasDigit))
  return inner(l).filter(hasDigit).every((w) => sFigures.has(w))
}

/** > 0 when `a` is the better copy to keep. */
export type CopyPreference<T> = (a: T, b: T) => number

/** In force over model, guide or draft documents (documentPriority), then the newer by its name's year. */
export function defaultCopyPreference<T extends { fileName?: string; path?: string }>(a: T, b: T): number {
  const prio = (h: T) => (h.fileName ? documentPriority(h.fileName) : 0)
  const year = (h: T) => (h.path ? documentYear(h.path) ?? 0 : 0)
  return prio(a) - prio(b) || year(a) - year(b)
}

/**
 * One hit per passage, copies merged, in the order given (best first), at
 * most `limit`. Of copies with scores within COPY_SCORE_TIE of the best
 * one, the `prefer`red is kept.
 */
export function dedupePassages<T extends { text: string; score?: number }>(hits: T[], limit = Infinity, prefer?: CopyPreference<T>): T[] {
  const kept: Array<{ hit: T; words: string[]; best: number }> = []
  const exact = new Map<string, number>() // short passages: word sequence -> kept index
  const shingles = new Map<string, Set<number>>() // every K-shingle of a kept passage
  const anchors = new Map<string, Set<number>>() // the first K-shingle of a kept passage's inner words
  const add = (m: Map<string, Set<number>>, k: string, i: number) => (m.get(k) ?? m.set(k, new Set()).get(k)!).add(i)
  const shingleList = (w: string[]) => w.slice(0, Math.max(0, w.length - K + 1)).map((_, i) => w.slice(i, i + K).join(' '))

  for (const hit of hits) {
    const w = words(hit.text)
    let match = -1
    if (w.length <= SHORT) {
      match = exact.get(w.join(' ')) ?? -1
    } else {
      const candidates = new Set<number>()
      for (const i of shingles.get(inner(w).slice(0, K).join(' ')) ?? []) candidates.add(i)
      for (const sh of shingleList(w)) for (const i of anchors.get(sh) ?? []) candidates.add(i)
      for (const i of [...candidates].sort((x, y) => x - y)) {
        if (copyOf(w, kept[i]!.words)) { match = i; break }
      }
    }
    if (match >= 0) {
      const k = kept[match]!
      const tie = hit.score === undefined || Math.abs(k.best - hit.score) <= COPY_SCORE_TIE
      if (prefer && tie && prefer(hit, k.hit) > 0) k.hit = hit
      continue
    }
    const i = kept.length
    kept.push({ hit, words: w, best: hit.score ?? 0 })
    if (w.length <= SHORT) exact.set(w.join(' '), i)
    else {
      for (const sh of shingleList(w)) add(shingles, sh, i)
      add(anchors, inner(w).slice(0, K).join(' '), i)
    }
  }
  return kept.slice(0, limit).map((k) => k.hit)
}

/**
 * Up to `limit` distinct hits, reading pages of `limit` from `page(offset, n)`
 * (best first) until enough are distinct, a page comes back short (the
 * end), or `maxFetch` hits have been read. On an index without copies this
 * is one request; the old fixed 3x over-fetch read 600 payloads for every
 * 200-hit pool search (~0.9 s each, red team 9 Dec).
 */
export async function fetchDistinct<T>(
  /** One page from `offset`: the hits kept and how many results were read (some may be dropped). */
  page: (offset: number, n: number) => Promise<{ hits: T[]; read: number }>,
  limit: number,
  maxFetch: number,
  dedupe: (hits: T[]) => T[],
): Promise<T[]> {
  const all: T[] = []
  let read = 0
  let distinct: T[] = []
  while (read < maxFetch) {
    const n = Math.min(limit, maxFetch - read)
    const got = await page(read, n)
    read += got.read
    all.push(...got.hits)
    distinct = dedupe(all)
    if (distinct.length >= limit || got.read < n) break
  }
  return distinct.slice(0, limit)
}
