/**
 * Firm-approved answer shelf (feature 11): pure matching and freshness rules.
 *
 * An approved answer is served ahead of the generated answer only when it is
 * plainly the same question: same scope (state or central), the same numbers
 * (a 12 m road question never gets the 18 m road answer), and close wording
 * (and close meaning, when embeddings are available). Anything less and the
 * normal answer path runs, so a wrong shelf hit costs more than a miss.
 *
 * An entry also stops being served the moment any document it cites changes
 * (new version, new file hash, new status) or its review date passes: the
 * firm approved it against those exact documents, not against whatever the
 * registry holds later.
 *
 * No database or network here, so every rule is unit-tested.
 */

const STOPWORDS = new Set([
  // English function words and question scaffolding
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'of', 'for', 'to', 'in', 'on', 'at', 'by', 'with',
  'and', 'or', 'as', 'what', 'which', 'who', 'whom', 'how', 'much', 'many', 'does', 'do', 'did', 'can', 'could',
  'should', 'would', 'will', 'shall', 'may', 'might', 'must', 'there', 'this', 'that', 'these', 'those', 'it', 'its',
  'i', 'we', 'you', 'my', 'our', 'me', 'us', 'please', 'tell', 'give', 'about', 'per', 'under', 'according', 'any',
  'from', 'if', 'than', 'then', 'so', 'into', 'also', 'all', 'some', 'required', 'requirement', 'rule', 'rules',
  // Hindi function words
  'का', 'की', 'के', 'है', 'हैं', 'में', 'से', 'को', 'पर', 'और', 'क्या', 'कितना', 'कितनी', 'कितने', 'लिए', 'एक', 'यह', 'वह',
])

/** Unit words that follow a number; they are folded into the number's token so "12 m" and "12m" agree. */
const UNIT_ALIASES: Record<string, string> = {
  m: 'm', mt: 'm', mtr: 'm', mtrs: 'm', metre: 'm', metres: 'm', meter: 'm', meters: 'm',
  ft: 'ft', feet: 'ft', foot: 'ft',
  sqm: 'sqm', sqmt: 'sqm', sqmtr: 'sqm', m2: 'sqm',
  sqft: 'sqft', ft2: 'sqft',
  ha: 'ha', hectare: 'ha', hectares: 'ha', acre: 'acre', acres: 'acre',
  storey: 'storey', storeys: 'storey', story: 'storey', stories: 'storey', floor: 'storey', floors: 'storey',
  percent: '%', pct: '%', '%': '%',
}

export function normalise(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/sq\.?\s*(m|mt|mtr|ft)\b\.?/g, (_m, u: string) => `sq${u}`)
    .replace(/(\d),(?=\d{2,3}\b)/g, '$1') // 1,000 -> 1000 (Indian and western grouping)
    .replace(/[^\p{L}\p{M}\p{N}%.]+/gu, ' ')
    .replace(/(?<!\d)\.|\.(?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function canonicalNumber(raw: string): string {
  const n = Number(raw)
  return Number.isFinite(n) ? String(n) : raw
}

/** Numbers with their units, in order: "plot of 500 sq m on a 12m road" -> ["500sqm", "12m"]. */
export function numbersIn(text: string): string[] {
  const norm = normalise(text)
  const out: string[] = []
  const re = /(\d+(?:\.\d+)?)\s*([a-z%][a-z0-9]*)?/g
  for (const m of norm.matchAll(re)) {
    const unit = m[2] ? UNIT_ALIASES[m[2]] : undefined
    out.push(canonicalNumber(m[1]) + (unit ?? ''))
  }
  return out
}

function stem(token: string): string {
  if (token.length > 4 && token.endsWith('ies')) return token.slice(0, -3) + 'y'
  if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1)
  return token
}

/** Content words (no numbers, no function words), lightly stemmed. */
export function contentTokens(text: string): Set<string> {
  const out = new Set<string>()
  for (const t of normalise(text).split(' ')) {
    if (!t || /\d/.test(t) || STOPWORDS.has(t) || UNIT_ALIASES[t]) continue
    out.add(stem(t))
  }
  return out
}

/**
 * Words that never change what a question asks: articles, question scaffolding,
 * politeness. Everything else (use, zone, direction words such as "to",
 * "from", "vs", negations, built/non-built) is kept, in order.
 */
const FILLER = new Set([
  'a', 'an', 'the', 'what', 'which', 'is', 'are', 'was', 'were', 'please', 'kindly', 'tell', 'me', 'us', 'i', 'we',
  'can', 'could', 'would', 'will', 'does', 'do', 'did', 'you', 'let', 'know', 'give', 'show', 'whats', 'there',
  'how', 'much', 'many', 'exactly', 'currently', 'now', 'as', 'per', 'according', 'under', 'in', 'of', 'for', 'on', 'at', 'by', 'with',
  'क्या', 'है', 'हैं', 'बताइए', 'बताएं', 'कृपया', 'का', 'की', 'के', 'में',
])

/**
 * The question's meaning-bearing words and numbers, in order. Two questions
 * with the same key ask the same thing; only these are served an approved
 * answer as theirs. Measured on the 695 gold questions: meaning-vector and
 * word-overlap similarity both served wrong answers (shop vs school FAR at
 * cosine 0.91; land-use change direction at word overlap 0.92), so the
 * served match is this strict key, not a score.
 */
export function questionKey(text: string): string {
  const out: string[] = []
  const toks = normalise(text).split(' ').filter(Boolean)
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]
    if (/^\d/.test(t)) {
      const m = /^(\d+(?:\.\d+)?)([a-z%][a-z0-9]*)?$/.exec(t)
      const unitWord = m?.[2] ?? (UNIT_ALIASES[toks[i + 1]] ? toks[i + 1] : undefined)
      if (m && !m[2] && unitWord) i++
      out.push(canonicalNumber(m ? m[1] : t) + (unitWord ? UNIT_ALIASES[unitWord] ?? '' : ''))
      continue
    }
    if (FILLER.has(t)) continue
    out.push(stem(t))
  }
  return out.join(' ')
}

/** Dice coefficient of the content-word sets, 0..1. */
export function lexicalSimilarity(a: string, b: string): number {
  const A = contentTokens(a)
  const B = contentTokens(b)
  if (A.size === 0 || B.size === 0) return 0
  let shared = 0
  for (const t of A) if (B.has(t)) shared++
  return (2 * shared) / (A.size + B.size)
}

export function cosine(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}

function sameNumbers(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  const sa = [...a].sort()
  const sb = [...b].sort()
  return sa.every((v, i) => v === sb[i])
}

export interface ShelfScope {
  /** The state chosen in the dropdown, if any. */
  state?: string | null
  /** 'central' for the Central tab (NBC, MBBL, BIS codes). */
  area?: 'central' | 'all-states' | null
}

/**
 * Whether an entry may answer a question asked in this scope.
 * - Central tab: only central entries (state null).
 * - A chosen state: only that state's entries.
 * - "All states": only an entry whose state the question itself names; a
 *   state answer is never served to a question that did not say which state.
 */
export function scopeAllows(entryState: string | null, scope: ShelfScope, question: string): boolean {
  if (scope.area === 'central') return entryState === null
  if (entryState === null) return false
  if (scope.state) return scope.state.toLowerCase() === entryState.toLowerCase()
  return normalise(question).includes(normalise(entryState))
}

export interface ShelfCandidate {
  id: string
  question: string
  aliases: string[]
  state: string | null
  embedding?: number[] | null
}

export interface MatchThresholds {
  /** Wording-only match (no embeddings): Dice of content words. */
  lexicalOnly: number
  /** With embeddings: cosine floor ... */
  minCosine: number
  /** ... and a lower wording floor, so a near-vector with different words still fails. */
  lexicalWithCosine: number
}

export const DEFAULT_THRESHOLDS: MatchThresholds = { lexicalOnly: 0.6, minCosine: 0.88, lexicalWithCosine: 0.4 }

export function thresholdsFromEnv(env: Record<string, string | undefined> = process.env): MatchThresholds {
  const num = (v: string | undefined, d: number) => {
    const n = Number(v)
    return v !== undefined && v !== '' && Number.isFinite(n) && n > 0 && n <= 1 ? n : d
  }
  return {
    lexicalOnly: num(env.SHELF_MIN_LEXICAL, DEFAULT_THRESHOLDS.lexicalOnly),
    minCosine: num(env.SHELF_MIN_COSINE, DEFAULT_THRESHOLDS.minCosine),
    lexicalWithCosine: num(env.SHELF_MIN_LEXICAL_WITH_COSINE, DEFAULT_THRESHOLDS.lexicalWithCosine),
  }
}

export interface ShelfMatch {
  id: string
  /** exact: the same question (questionKey equal), served as the approved answer.
   *  related: a close question in the same scope with the same numbers; shown with its own question, never as the answer. */
  kind: 'exact' | 'related'
  score: number
  lexical: number
  cosine: number | null
  matchedOn: string
}

/**
 * The approved entry for this question: an exact one if any phrasing has the
 * same question key, else the closest related one that passes the score gates,
 * else null. Scope and numbers must agree in both cases.
 */
export function bestMatch(
  question: string,
  scope: ShelfScope,
  candidates: ShelfCandidate[],
  queryEmbedding: number[] | null,
  t: MatchThresholds = DEFAULT_THRESHOLDS,
): ShelfMatch | null {
  const qNums = numbersIn(question)
  const qKey = questionKey(question)
  let best: ShelfMatch | null = null
  for (const c of candidates) {
    if (!scopeAllows(c.state, scope, question)) continue
    const cos = queryEmbedding && c.embedding?.length ? cosine(queryEmbedding, c.embedding) : null
    for (const phrasing of [c.question, ...c.aliases]) {
      if (!sameNumbers(qNums, numbersIn(phrasing))) continue
      const lex = lexicalSimilarity(question, phrasing)
      if (qKey && questionKey(phrasing) === qKey) return { id: c.id, kind: 'exact', score: 1, lexical: lex, cosine: cos, matchedOn: phrasing }
      const pass = cos !== null && phrasing === c.question
        ? (cos >= t.minCosine && lex >= t.lexicalWithCosine) || lex >= t.lexicalOnly
        : lex >= t.lexicalOnly
      if (!pass) continue
      const score = cos !== null && phrasing === c.question ? Math.max(lex, cos) : lex
      if (!best || score > best.score) best = { id: c.id, kind: 'related', score, lexical: lex, cosine: cos, matchedOn: phrasing }
    }
  }
  return best
}

// ── Freshness ────────────────────────────────────────────────────────────────

/** What the approver saw: each cited document as it stood at approval. */
export interface DocSnapshot { id: string; version: number; sha256: string | null; status: string }

export type StaleReason =
  | { kind: 'document_missing'; documentId: string }
  | { kind: 'document_changed'; documentId: string; field: 'version' | 'sha256' | 'status'; was: string; now: string }
  | { kind: 'review_due'; reviewBy: string }

/** Reasons the entry may no longer be served; empty when it is still current. */
export function staleReasons(snapshot: DocSnapshot[], current: DocSnapshot[], reviewBy: Date | null, now: Date = new Date()): StaleReason[] {
  const byId = new Map(current.map((d) => [d.id, d]))
  const out: StaleReason[] = []
  for (const s of snapshot) {
    const c = byId.get(s.id)
    if (!c) { out.push({ kind: 'document_missing', documentId: s.id }); continue }
    if (c.version !== s.version) out.push({ kind: 'document_changed', documentId: s.id, field: 'version', was: String(s.version), now: String(c.version) })
    if ((c.sha256 ?? '') !== (s.sha256 ?? '')) out.push({ kind: 'document_changed', documentId: s.id, field: 'sha256', was: s.sha256 ?? '', now: c.sha256 ?? '' })
    if (c.status !== s.status) out.push({ kind: 'document_changed', documentId: s.id, field: 'status', was: s.status, now: c.status })
  }
  if (reviewBy && reviewBy.getTime() <= now.getTime()) out.push({ kind: 'review_due', reviewBy: reviewBy.toISOString().slice(0, 10) })
  return out
}

export function describeStale(r: StaleReason, fileName?: string): string {
  const doc = fileName ?? ('documentId' in r ? r.documentId : '')
  switch (r.kind) {
    case 'document_missing': return `${doc} is no longer in the registry`
    case 'document_changed': return r.field === 'status' ? `${doc} changed status from ${r.was} to ${r.now}` : r.field === 'version' ? `${doc} has a new version (${r.was} to ${r.now})` : `${doc} was replaced by a different file`
    case 'review_due': return `review date ${r.reviewBy} has passed`
  }
}

/** Default review interval: six months after approval. */
export const DEFAULT_REVIEW_DAYS = 182

export function reviewDate(from: Date, days = DEFAULT_REVIEW_DAYS): Date {
  return new Date(from.getTime() + days * 86_400_000)
}

// ── Validation of an approver's input ────────────────────────────────────────

export interface ShelfInput {
  question: string
  aliases: string[]
  state: string | null
  answer: string
  documentIds: string[]
  citations: Array<{ documentId: string; page: number | null; quote: string }>
  reviewDays: number
}

const MAX = { question: 500, alias: 500, aliases: 10, answer: 8000, citations: 12, quote: 600 }

/** Checks an approver's entry. Every approved answer must cite at least one registry document with a quoted line. */
export function validateShelfInput(body: Record<string, unknown>): { value: ShelfInput } | { error: string } {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const question = str(body.question)
  if (question.length < 8) return { error: 'Question is too short' }
  if (question.length > MAX.question) return { error: 'Question is too long' }
  const aliases = Array.isArray(body.aliases) ? body.aliases.map(str).filter((a) => a.length >= 8) : []
  if (aliases.length > MAX.aliases || aliases.some((a) => a.length > MAX.alias)) return { error: `At most ${MAX.aliases} other phrasings, each under ${MAX.alias} characters` }
  const state = str(body.state) || null
  const answer = str(body.answer)
  if (answer.length < 20) return { error: 'Answer is too short' }
  if (answer.length > MAX.answer) return { error: 'Answer is too long' }
  const rawCites = Array.isArray(body.citations) ? body.citations : []
  if (rawCites.length === 0) return { error: 'Cite at least one document' }
  if (rawCites.length > MAX.citations) return { error: `At most ${MAX.citations} citations` }
  const citations: ShelfInput['citations'] = []
  for (const c of rawCites) {
    if (!c || typeof c !== 'object') return { error: 'Bad citation' }
    const o = c as Record<string, unknown>
    const documentId = str(o.documentId)
    const quote = str(o.quote)
    const page = o.page === null || o.page === undefined || o.page === '' ? null : Number(o.page)
    if (!documentId) return { error: 'Each citation needs a document' }
    if (quote.length < 5) return { error: 'Each citation needs the quoted line from the document' }
    if (quote.length > MAX.quote) return { error: 'A quoted line is too long' }
    if (page !== null && (!Number.isInteger(page) || page < 1 || page > 5000)) return { error: 'Page must be a whole number' }
    citations.push({ documentId, page, quote })
  }
  const reviewDays = body.reviewDays === undefined ? DEFAULT_REVIEW_DAYS : Number(body.reviewDays)
  if (!Number.isInteger(reviewDays) || reviewDays < 7 || reviewDays > 730) return { error: 'Review interval must be 7 to 730 days' }
  // Numbers in the aliases must match the question's: an alias is the same question worded differently.
  const qn = numbersIn(question)
  for (const a of aliases) if (!sameNumbers(qn, numbersIn(a))) return { error: `"${a}" has different numbers from the question; add it as its own entry` }
  return { value: { question, aliases, state, answer, documentIds: [...new Set(citations.map((c) => c.documentId))], citations, reviewDays } }
}
