/**
 * Latest version first, in both search paths (client brief step 3; gaps B7,
 * I-5). Date and version are a primary key, not a tie-breaker:
 *
 * - Within a family (lib/registry/families.ts) only the edition in force is
 *   searched: a superseded edition is taken out of the search scope, so its
 *   passages cannot fill the context or push the newer one out.
 * - An older edition is searched only when the current documents give no
 *   passage for the question (then labelled "Superseded"), or when the
 *   question asks for history, a comparison, a previous version or a date.
 * - Among the hits, members of one family are put newest first (an amending
 *   G.O. before the edition it amends), in both paths.
 *
 * What a document is comes from the registry fields the payload sync copied
 * into the index (lib/registry/payload.ts). When the index has none (the
 * production collection before the owner-approved sync), everything here
 * steps aside and search behaves exactly as before (years from names and
 * title pages, lib/rag/years.ts), so nothing breaks before the sync.
 */
import { formatDate, isEstimated } from '@/lib/registry/dates'
import { REGISTRY_PAYLOAD_KEYS } from '@/lib/registry/payload'

import { amendsOf, editionPolicyEnabled, insertAmendments, namesOlderEdition, pullTargets, type Env } from './edition/policy'

import { listFirstPassagePayloads, type ConstrainedSearchResult, type SearchScope } from './qdrant'

export interface DocVersion {
  path: string
  fileName: string
  docId: string
  familyId: string
  status: string
  effectiveFrom: string | null
  year: number | null
  dateSource: string | null
  superseded: boolean
  supersededByName: string | null
  amendedByNames: string[]
  latestInFamily: boolean
  /** A same-content copy: the docId of the copy that stands for the document. */
  copyOf: string | null
  jurisdictionState: string | null
  jurisdictionCity: string | null
  docType: string | null
}

/** Registry facts about each document, by path. Empty: no registry fields in the index. */
export type VersionIndex = Map<string, DocVersion>

/** What a passage carries about its document's version (on RagPassage). */
export interface PassageVersion {
  /** The document's year, when known: from the registry, else lib/rag/years.ts. */
  year?: number
  /** YYYY-MM-DD, from the registry. */
  docDate?: string
  /** Where the date came from (lib/registry/dates.ts DateSource). */
  dateSource?: string
  docStatus?: string
  superseded?: boolean
  /** The edition that replaces it. */
  supersededBy?: string
  /** Later G.O.s / amendments that change it. */
  amendedBy?: string[]
  latestInFamily?: boolean
  familyId?: string
  /** RAG_EDITION_POLICY: the editions in force this document amends (lib/rag/edition/policy.ts amendsOf). */
  amends?: string[]
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

/** The index from first-passage payloads; documents without registry fields are left out. */
export function versionIndexFrom(payloads: Array<Record<string, unknown>>): VersionIndex {
  const out: VersionIndex = new Map()
  for (const p of payloads) {
    const path = str(p.path), docId = str(p.docId)
    if (!path || !docId) continue
    out.set(path, {
      path,
      fileName: str(p.fileName) ?? path.split('/').pop() ?? path,
      docId,
      familyId: str(p.familyId) ?? docId,
      status: str(p.status) ?? 'unknown',
      effectiveFrom: str(p.effectiveFrom),
      year: typeof p.year === 'number' ? p.year : null,
      dateSource: str(p.dateSource),
      superseded: p.superseded === true,
      supersededByName: str(p.supersededByName),
      amendedByNames: Array.isArray(p.amendedByNames) ? p.amendedByNames.filter((x): x is string => typeof x === 'string') : [],
      latestInFamily: p.latestInFamily === true,
      copyOf: str(p.copyOf),
      jurisdictionState: str(p.jurisdictionState),
      jurisdictionCity: str(p.jurisdictionCity),
      docType: str(p.docType),
    })
  }
  return out
}

/** The registry facts in a collection; empty (search as before) when they cannot be read. */
export async function loadVersionIndex(organizationId: string, collection: string): Promise<VersionIndex> {
  try {
    return versionIndexFrom(await listFirstPassagePayloads(organizationId, collection, REGISTRY_PAYLOAD_KEYS as string[]))
  } catch (e) {
    console.warn('[rag] registry fields not read; searching without versions:', (e as Error).message)
    return new Map()
  }
}

/** The question asks about earlier versions: history, a comparison, an old or previous edition, a date in the past. */
export function asksForHistory(question: string): boolean {
  const q = question.normalize('NFC')
  return /\b(?:history|historical|compare[ds]?|comparison|versus|vs\.?|differen(?:ce|t)\s+(?:between|from)|changed?\s+(?:from|since|over)|what\s+changed|previous(?:ly)?|earlier\s+(?:version|edition|bye?-?laws?|rules?|g\.?o\.?|notification|figure|one)|superseded|old(?:er)?\s+(?:version|edition|bye?-?laws?|rules?|regulations?|g\.?o\.?|notification|document|one|master\s*plan|figure)|as\s+(?:of|on)\s+(?:\d{1,4}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)|before\s+(?:the\s+)?(?:amendment|19\d\d|20\d\d)|in\s+force\s+(?:on|in)\s+(?:19|20)\d\d)\b/i.test(q) ||
    /इतिहास|तुलना|पुरान[ाीे]|पिछल[ाीे]|पूर्व\s*(?:के|का|की|संस्करण|नियम)|अधिक्रमित|संशोधन\s+से\s+पहले|बदलाव/u.test(q)
}

/** Superseded documents among `paths` whose family's current edition is also among them. */
export function olderVersionPaths(index: VersionIndex, paths: string[]): Set<string> {
  const current = new Set<string>()
  for (const p of paths) {
    const v = index.get(p)
    if (v && !v.superseded) current.add(v.familyId)
  }
  const out = new Set<string>()
  for (const p of paths) {
    const v = index.get(p)
    if (v?.superseded && current.has(v.familyId)) out.add(p)
  }
  return out
}

/**
 * Same-content copies among `paths` whose original is also among them. The
 * same PDF in two folders under two names gives every passage twice: the
 * second copy only takes the place of a different passage, so it is left
 * out of the search. A copy whose original is not in the scope stays.
 */
export function copyPaths(index: VersionIndex, paths: string[]): Set<string> {
  const ids = new Set<string>()
  for (const p of paths) {
    const v = index.get(p)
    if (v) ids.add(v.docId)
  }
  return new Set(paths.filter((p) => {
    const c = index.get(p)?.copyOf
    return !!c && ids.has(c)
  }))
}

/** Other names of an authority's area: a question naming the authority names its city, and back. */
const PLACE_ALIASES: Record<string, string[]> = {
  mdda: ['dehradun', 'mussoorie'], lda: ['lucknow'], hrda: ['haridwar', 'roorkee'], kda: ['kanpur'], gda: ['ghaziabad'],
  yeida: ['greater noida', 'yamuna expressway'], gnida: ['greater noida'], noida: ['noida', 'greater noida'],
}
const placeKeys = (name: string): string[] => {
  const n = name.trim().toLowerCase()
  return [n, ...(PLACE_ALIASES[n] ?? [])]
}
/** Two place names that may be the same area (one contains the other, or an authority and its city). Unsure = same. */
export function samePlace(a: string, b: string): boolean {
  const ka = placeKeys(a), kb = placeKeys(b)
  return ka.some((x) => kb.some((y) => x === y || x.includes(y) || y.includes(x)))
}

const NATIONAL_KINDS = new Set(['national_code', 'model_regulation', 'guidance'])

/**
 * A state's search, narrowed by what the registry says about each document
 * (the folder decides the state otherwise, lib/rag/regions.ts): out go a
 * document the review placed in another state or in none (a national code,
 * model or guidance filed in the state's folder), and, when the question names a
 * city or authority, a document that applies to a different city (Greater
 * Noida's regulations for a Lucknow plot). Documents the registry does not
 * know, or knows without a place, stay. It only ever narrows.
 */
export function registryStateScope(index: VersionIndex, paths: string[], state: string, city?: string): string[] {
  if (!index.size) return paths
  return paths.filter((p) => {
    const v = index.get(p)
    if (!v) return true
    if (v.docType === 'model_regulation') return false
    if (v.jurisdictionState && v.jurisdictionState !== state) return false
    // Reviewed as national (no state, and a national kind): a CPWD compendium or an MoUD model in a state's folder.
    // A row with no state and no national kind (fields not recorded) stays.
    if (!v.jurisdictionState && v.docType && NATIONAL_KINDS.has(v.docType)) return false
    if (city && v.jurisdictionCity && !samePlace(v.jurisdictionCity, city)) return false
    return true
  })
}

/**
 * Clause numbers in a passage that an amendment slip can name: lettered
 * ("J-6.4", "A-2.1") or with at least three parts ("4.4.2.4.3.2"). Two-part
 * numbers ("2.5") are left out: they are as often a figure as a clause.
 */
export function clauseIds(text: string): string[] {
  const out = new Set<string>()
  for (const m of text.matchAll(/(?<![\w.-])((?:[A-Z]{1,2}-)\d{1,3}(?:\.\d{1,3}){1,6}|\d{1,3}(?:\.\d{1,3}){2,6})(?![\w]|\.\d)/g)) out.add(m[1]!)
  return [...out]
}

/** The sentence of an amendment slip that amends `clause` ("(Page 100, clause J-6.4, line 4) — Substitute '10 m2' for '6 m2'."), or null. */
export function amendingLine(text: string, clause: string): string | null {
  const esc = clause.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const at = new RegExp(String.raw`(?:clause|cl\.|खण्ड|प्रस्तर)\s*` + esc + String.raw`(?![\w]|\.\d)`, 'iu').exec(text)
  if (!at) return null
  // From the reference's opening bracket to the next one (the next amendment) or the end.
  const start = Math.max(text.lastIndexOf('(', at.index), text.lastIndexOf('[', at.index), 0)
  const rest = text.slice(at.index + at[0].length)
  const next = rest.search(/[([]\s*Page\s+\d/i)
  return text.slice(start, at.index + at[0].length + (next < 0 ? Math.min(rest.length, 400) : next)).replace(/\s+/g, ' ').trim()
}

/**
 * Amendment slips next to what they amend. A passage of a document the
 * registry says is AMENDED by another (an NBC amendment slip, a G.O.) names
 * clause numbers; a passage of the amending document that amends one of
 * those clauses is put right before it, with the amending sentence as its
 * row. Without it the slip ("Substitute '10 m2' for '6 m2'") shares no words
 * with the question and is never found, and the old figure reads as current.
 * `amending` holds the amending documents' passages by file name.
 */
export function withAmendingPassages<T extends { path: string; fileName: string; chunkIndex: number; text: string; matchedRow?: string }>(
  passages: T[], index: VersionIndex, amending: Map<string, T[]>,
): T[] {
  if (!index.size || !amending.size) return passages
  const have = new Set(passages.map((p) => `${p.path}\u0000${p.chunkIndex}`))
  const out: T[] = []
  for (const p of passages) {
    const names = index.get(p.path)?.amendedByNames ?? []
    const ids = names.length ? clauseIds(p.text) : []
    for (const name of names) {
      for (const a of amending.get(name) ?? []) {
        const key = `${a.path}\u0000${a.chunkIndex}`
        if (have.has(key)) continue
        const line = ids.map((id) => amendingLine(a.text, id)).find((l): l is string => !!l)
        if (!line) continue
        have.add(key)
        out.push({ ...a, matchedRow: line })
      }
    }
    out.push(p)
  }
  return out
}

/** File names of the amending documents of `passages` (for withAmendingPassages). */
export function amendingNames(passages: Array<{ path: string }>, index: VersionIndex): string[] {
  return [...new Set(passages.flatMap((p) => index.get(p.path)?.amendedByNames ?? []))]
}

const dateKey = (v: DocVersion | undefined) => v?.effectiveFrom ?? (v?.year ? `${v.year}-01-01` : '')

/**
 * Members of one family, newest first, in the places the family's hits
 * already hold: a family's first hit is its newest member's (an amending
 * G.O. before the edition it amends; a superseded edition last). Hits of
 * other documents keep their places.
 */
export function newestFirstInFamily<T extends { path: string }>(hits: T[], index: VersionIndex): T[] {
  if (!index.size) return hits
  const slots = new Map<string, number[]>()
  hits.forEach((h, i) => {
    const v = index.get(h.path)
    if (v) slots.set(v.familyId, [...(slots.get(v.familyId) ?? []), i])
  })
  const out = [...hits]
  for (const [, idx] of slots) {
    if (idx.length < 2) continue
    const members = idx.map((i) => hits[i]!)
    // Stable: equal dates keep their order.
    const sorted = members.map((h, k) => ({ h, k })).sort((a, b) => {
      const va = index.get(a.h.path), vb = index.get(b.h.path)
      return Number(!!va?.superseded) - Number(!!vb?.superseded) || dateKey(vb).localeCompare(dateKey(va)) || a.k - b.k
    }).map((x) => x.h)
    idx.forEach((slot, k) => { out[slot] = sorted[k]! })
  }
  return out
}

export type VersionMode = 'no-registry' | 'latest' | 'history' | 'older-fallback'

const answered = (r: ConstrainedSearchResult) =>
  r.hits.length > 0 && (r.allMatched || (!!r.missingTopics && r.missingTopics.length < r.constraints.topics.length))

/** At most this many passages of older editions are added to a partly answered question. */
const OLDER_ADDED = 4
/** When the current editions match no part, this many of their passages still come before the older ones. */
const CURRENT_FIRST = 4

/**
 * Run a search (either path) latest version first. `run` searches within the
 * scope it is given; `allPaths` are every document's paths, for a search
 * with no scope (the chat).
 */
export async function searchLatestFirst(opts: {
  index: VersionIndex
  question: string
  scope?: SearchScope
  allPaths?: string[]
  run: (scope?: SearchScope) => Promise<ConstrainedSearchResult>
  /** Flags (RAG_EDITION_POLICY); process.env by default. */
  env?: Env
}): Promise<ConstrainedSearchResult & { versionMode: VersionMode }> {
  const policy = editionPolicyEnabled(opts.env ?? process.env)
  const res = await searchLatestFirstCore(opts, policy)
  if (!policy || !opts.index.size || res.versionMode === 'no-registry') return res
  return withPulledAmendments(hideSuperseded(res, opts.index), opts)
}

/**
 * Owner decision 16 Dec 2026 ("Hide them"): outside a history / named-edition
 * search no passage of a superseded edition is returned, whatever path it
 * came by (a search without a scope list cannot leave it out beforehand).
 * Nothing is deleted: the edition stays indexed and is searched when asked for.
 */
function hideSuperseded<R extends ConstrainedSearchResult & { versionMode: VersionMode }>(res: R, index: VersionIndex): R {
  if (res.versionMode === 'history') return res
  const hits = res.hits.filter((h) => !index.get(h.path)?.superseded)
  return hits.length === res.hits.length ? res : { ...res, hits }
}

/** Every superseded edition among `paths` (the policy hides them all, not only those whose current edition is in scope). */
function supersededPaths(index: VersionIndex, paths: string[]): Set<string> {
  return new Set(paths.filter((p) => index.get(p)?.superseded))
}

/**
 * RAG_EDITION_POLICY (lib/rag/edition/policy.ts): a base edition among the
 * hits whose amendments have none gets their best passage before its own,
 * from one extra search scoped to those amendments (same question, same
 * floor). Best effort: on failure the hits stay as found.
 */
async function withPulledAmendments<R extends ConstrainedSearchResult>(
  res: R, opts: { index: VersionIndex; scope?: SearchScope; allPaths?: string[]; run: (scope?: SearchScope) => Promise<ConstrainedSearchResult> },
): Promise<R> {
  const base = opts.scope?.paths ?? opts.allPaths
  const targets = pullTargets(opts.index, res.hits, base ? new Set(base) : undefined)
  if (!targets.size) return res
  try {
    const found = await opts.run({ paths: [...targets], preferred: new Set() })
    return { ...res, hits: insertAmendments(res.hits, found.hits, opts.index) }
  } catch (e) {
    console.warn('[rag] amendment pull-in search failed:', (e as Error).message)
    return res
  }
}

async function searchLatestFirstCore(opts: {
  index: VersionIndex
  question: string
  scope?: SearchScope
  allPaths?: string[]
  run: (scope?: SearchScope) => Promise<ConstrainedSearchResult>
}, policy: boolean): Promise<ConstrainedSearchResult & { versionMode: VersionMode }> {
  const { index, question, scope, run } = opts
  if (!index.size) return { ...(await run(scope)), versionMode: 'no-registry' }
  const order = (r: ConstrainedSearchResult) => ({ ...r, hits: newestFirstInFamily(r.hits, index) })
  const allBase = scope?.paths ?? opts.allPaths
  if (!allBase) {
    const history = asksForHistory(question) || (policy && namesOlderEdition(question, index, [...index.keys()]))
    return { ...order(await run(scope)), versionMode: history ? 'history' : 'latest' }
  }
  const copies = copyPaths(index, allBase)
  const basePaths = copies.size ? allBase.filter((p) => !copies.has(p)) : allBase
  const only = (keep: (p: string) => boolean): SearchScope => ({
    paths: basePaths.filter(keep),
    preferred: new Set([...(scope?.preferred ?? [])].filter((p) => keep(p) && !copies.has(p))),
  })
  const withoutCopies = copies.size ? only(() => true) : scope
  // With the edition policy every superseded edition is hidden (owner, 16 Dec); a year naming
  // one in scope asks for it ("under the 2008 bylaws") and then it is searched as history.
  const older = policy ? supersededPaths(index, basePaths) : olderVersionPaths(index, basePaths)
  if (asksForHistory(question) || (policy && namesOlderEdition(question, index, [...older]))) {
    // Compare / history: the current and the older editions are searched
    // separately, so the older edition's row is not crowded out by the
    // current one's neighbours (a "2008 and 2025 FAR" question got four 2025
    // passages and no 2008 row, and the answer said 2008 had none).
    if (!older.size) return { ...order(await run(withoutCopies)), versionMode: 'history' }
    const current = order(await run(only((p) => !older.has(p))))
    let past: ConstrainedSearchResult
    try {
      past = order(await run(only((p) => older.has(p))))
    } catch (e) {
      console.warn('[rag] older-edition search failed:', (e as Error).message)
      return { ...current, versionMode: 'history' }
    }
    const key = (h: { path: string; chunkIndex: number }) => `${h.path}|${h.chunkIndex}`
    const seen = new Set(current.hits.map(key))
    const added = past.hits.filter((h) => !seen.has(key(h))).slice(0, OLDER_ADDED)
    return {
      ...current,
      hits: [...current.hits.slice(0, CURRENT_FIRST), ...added, ...current.hits.slice(CURRENT_FIRST)],
      allMatched: current.allMatched || past.allMatched,
      versionMode: 'history',
    }
  }
  if (!older.size) return { ...order(await run(withoutCopies)), versionMode: 'latest' }

  const primary = order(await run(only((p) => !older.has(p))))
  if (primary.allMatched && primary.hits.length) return { ...primary, versionMode: 'latest' }
  // Hidden: no fallback to a superseded edition when the current ones give nothing.
  if (policy) return { ...primary, versionMode: 'latest' }

  // The current editions give no passage (or not for every part asked): the
  // older ones are searched, and what they give is labelled Superseded.
  let secondary: ConstrainedSearchResult
  try {
    secondary = order(await run(only((p) => older.has(p))))
  } catch (e) {
    console.warn('[rag] older-edition search failed:', (e as Error).message)
    return { ...primary, versionMode: 'latest' }
  }
  if (!answered(secondary)) return { ...primary, versionMode: 'latest' }
  if (!answered(primary)) {
    // The current editions gave passages, but none the matcher could tie to
    // every part of the question (a height table by use, with no plot-size
    // column, for "250 sq m plot"): their best passages still come first, then
    // the older edition's matching ones (labelled Superseded), then the rest.
    // Dropping them let a 2016 row stand alone for a 2025 rule.
    if (!primary.hits.length) return { ...secondary, versionMode: 'older-fallback' }
    const seen = new Set(primary.hits.map((h) => `${h.path}\u0000${h.chunkIndex}`))
    const older = secondary.hits.filter((h) => !seen.has(`${h.path}\u0000${h.chunkIndex}`)).slice(0, OLDER_ADDED)
    return {
      ...secondary,
      hits: [...primary.hits.slice(0, CURRENT_FIRST), ...older, ...primary.hits.slice(CURRENT_FIRST)],
      versionMode: 'older-fallback',
    }
  }
  const seen = new Set(primary.hits.map((h) => `${h.path}\u0000${h.chunkIndex}`))
  const added = secondary.hits.filter((h) => !seen.has(`${h.path}\u0000${h.chunkIndex}`)).slice(0, OLDER_ADDED)
  const stillMissing = secondary.allMatched ? [] : (primary.missingTopics ?? []).filter((t) => (secondary.missingTopics ?? []).includes(t))
  return {
    ...primary,
    hits: [...primary.hits, ...added],
    allMatched: stillMissing.length === 0,
    ...(stillMissing.length ? { missingTopics: stillMissing } : { missingTopics: undefined }),
    versionMode: 'older-fallback',
  }
}

/** The version facts for a passage of `path`; `fallbackYear` from lib/rag/years.ts when the registry has nothing. */
export function versionOf(path: string, index: VersionIndex, fallbackYear: number | null, env: Env = process.env): PassageVersion {
  const v = index.get(path)
  // No registry: the year is the old guess from a name or title page, marked as an estimate.
  if (!v) return fallbackYear ? { year: fallbackYear, dateSource: 'estimated' } : {}
  const year = v.year ?? (v.effectiveFrom ? Number(v.effectiveFrom.slice(0, 4)) : null) ?? fallbackYear
  return {
    ...(year ? { year } : {}),
    ...(v.effectiveFrom ? { docDate: v.effectiveFrom } : {}),
    ...(v.dateSource ? { dateSource: v.dateSource } : {}),
    docStatus: v.status,
    superseded: v.superseded,
    ...(v.supersededByName ? { supersededBy: v.supersededByName } : {}),
    ...(v.amendedByNames.length ? { amendedBy: v.amendedByNames } : {}),
    latestInFamily: v.latestInFamily,
    familyId: v.familyId,
    ...amendsField(path, index, env),
  }
}

function amendsField(path: string, index: VersionIndex, env: Env): { amends?: string[] } {
  if (!editionPolicyEnabled(env)) return {}
  const amends = amendsOf(index, path)
  return amends.length ? { amends } : {}
}

function estimate(p: PassageVersion, hindi = false): string {
  if (p.dateSource === 'estimated') return hindi ? ', अनुमानित' : ', estimated'
  if (!isEstimated(p.dateSource as never)) return ''
  const where = p.dateSource === 'folder_estimated' ? (hindi ? 'फ़ोल्डर के नाम से' : 'folder name') : (hindi ? 'फ़ाइल के नाम से' : 'file name')
  return hindi ? `, ${where} अनुमानित` : `, estimated from the ${where}`
}

/** The date and status of a passage's document, for the model: "(dated 07 Jan 2022) [SUPERSEDED by ...]". */
export function versionLabel(p: PassageVersion): string {
  const date = p.docDate ? ` (dated ${formatDate(p.docDate)}${estimate(p)})` : p.year ? ` (year ${p.year}${estimate(p)})` : ''
  const status = p.superseded
    ? ` [SUPERSEDED${p.supersededBy ? ` by ${p.supersededBy}` : ''}: an older version, not in force. Use it only for what no current document gives, and then say it is superseded]`
    : p.amendedBy?.length
      ? ` [AMENDED by ${p.amendedBy.join(', ')}: where that document gives a figure for the same case, its figure applies]`
      : p.amends?.length
        ? ` [AMENDMENT of ${p.amends.join(', ')}, in force: where it gives a figure for the same case, its figure applies]`
        : p.latestInFamily && p.familyId
        ? ' [latest version in the library]'
        : ''
  return `${date}${status}`
}

function dateText(p: PassageVersion, hindi: boolean): string {
  if (p.docDate) return `${hindi ? 'दिनांक' : 'dated'} ${formatDate(p.docDate, hindi)}${estimate(p, hindi)}`
  if (p.year) return `${hindi ? 'वर्ष' : 'year'} ${p.year}${estimate(p, hindi)}`
  return hindi ? 'दिनांक ज्ञात नहीं' : 'date not known'
}

function statusText(p: PassageVersion, hindi: boolean): string {
  if (p.superseded) return ` — ${hindi ? 'अधिक्रमित (Superseded)' : 'Superseded'}${p.supersededBy ? ` ${hindi ? 'नया संस्करण:' : 'by'} ${p.supersededBy}` : ''}`
  if (p.amendedBy?.length) return ` — ${hindi ? 'संशोधित:' : 'amended by'} ${p.amendedBy.join(', ')}`
  if (p.amends?.length) return hindi ? ` — ${p.amends.join(', ')} में संशोधन (लागू)` : ` — amends ${p.amends.join(', ')} (in force)`
  if (p.latestInFamily && p.familyId) return hindi ? ' — लाइब्रेरी में नवीनतम संस्करण' : ' — latest version in the library'
  return ''
}

const SOURCE_LINE = /^\*\*(?:Source|स्रोत):\*\*.*\n(?:\*\*(?:Older version cited|पुराना संस्करण):\*\*.*\n)*\n?/u

/**
 * The first line of every bylaws answer, built in code (brief step 5): the
 * document the answer cites first, its date and status; then each older
 * (superseded) version it also cites, marked Superseded. `shown` are the
 * passages the model was given, in order ([n] is shown[n - 1]).
 */
export function sourceLines(answer: string, shown: Array<PassageVersion & { fileName: string }>, question: string): string {
  if (!shown.length) return ''
  const hindi = /\p{Script=Devanagari}/u.test(question)
  const cited: number[] = []
  for (const m of answer.matchAll(/\[(\d{1,2})\]/g)) {
    const n = Number(m[1])
    if (n >= 1 && n <= shown.length && !cited.includes(n)) cited.push(n)
  }
  const first = cited[0] ?? 1
  const p = shown[first - 1]!
  const lines = [`**${hindi ? 'स्रोत' : 'Source'}:** ${p.fileName}, ${dateText(p, hindi)}${statusText(p, hindi)}${cited.length ? ` [${first}]` : ''}`]
  const named = new Set([p.fileName])
  for (const n of cited.slice(1)) {
    const o = shown[n - 1]!
    if (named.has(o.fileName)) continue
    // An edition still in force, cited next to the amendment the answer is
    // from (NBC 2016 next to its Amendment No. 1): its figure for the amended
    // clause is the old one, and is marked so.
    const amendedByFirst = !o.superseded && (o.amendedBy ?? []).includes(p.fileName)
    if (!o.superseded && !amendedByFirst) continue
    named.add(o.fileName)
    const status = amendedByFirst
      ? (hindi ? ` — ${p.fileName} द्वारा संशोधित; संशोधित प्रावधान अधिक्रमित (Superseded)` : ` — amended by ${p.fileName}: Superseded where it amends`)
      : statusText(o, hindi)
    lines.push(`**${hindi ? 'पुराना संस्करण' : 'Older version cited'}:** ${o.fileName}, ${dateText(o, hindi)}${status} [${n}]`)
  }
  return lines.join('\n')
}

/** The answer with its source line first (any earlier one replaced). */
export function withSourceLines(answer: string, shown: Array<PassageVersion & { fileName: string }>, question: string): string {
  const body = answer.replace(SOURCE_LINE, '').trim()
  const head = sourceLines(body, shown, question)
  return head ? `${head}\n\n${body}` : body
}
