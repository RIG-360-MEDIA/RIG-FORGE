/**
 * Source-watcher proposals (bylaws freshness, step 2). The box watcher
 * (scripts/bylaws-watch/watcher.py) finds a new or changed PDF on an official
 * source, keeps it in quarantine (never in search), reads its first pages
 * with forge-ingest (OCR, Kruti Dev conversion) and sends the item here. This
 * module turns it into a registry proposal a person reviews (invariant I-5):
 * state, date, type, and the amends / supersedes link with the words that
 * suggested it.
 *
 * Pure. The page text is data: it is matched against fixed patterns and
 * quoted back as evidence, never followed.
 *
 * Link rules, in order (each recorded in evidence.links):
 *   1. A cited notification / G.O. number on the title page that equals an
 *      approved row's notificationNo: that row. "in supersession of" /
 *      "अधिक्रमण" / "repeal" near it -> supersedes; "amend" / "संशोधन" -> amends.
 *   2. Otherwise the family rules of lib/registry/families.ts, run on the
 *      state's approved rows plus this document (the same rules the
 *      registry review already uses).
 *   3. Two candidates and nothing to choose, or none: no link; a person picks.
 */
import { documentDate } from './dates'
import { type FamilyInput, nameKey, proposeFamilies } from './families'
import { type RegistryProposal, proposeRegistryEntry } from './propose'

/** What the box sends for one quarantined file. */
export interface WatchItem {
  sourceId: string
  /** The state the source belongs to; '' for national sources (BIS, India Code). */
  state: string
  authority: string | null
  url: string
  listingUrl: string
  /** The link's own words on the listing page (data, never instructions). */
  anchorText: string
  sha256: string
  fileName: string
  /** ISO time the watcher downloaded it. */
  foundAt: string
  /** First pages as forge-ingest read them (OCR / converted). */
  text: string
  /** Set when the same URL was seen before with a different hash. */
  previousSha256?: string | null
  /** YYYY-MM-DD the listing shows for it (its row or URL): when it was published there. */
  listedDate?: string | null
}

/** An approved registry row a new document may amend or supersede. */
export interface RegistryCandidate {
  id: string
  fileName: string
  title: string | null
  jurisdictionState: string | null
  authority: string | null
  docType: string
  status: string
  notificationNo: string | null
  effectiveFrom: string | null
  year: number | null
  dateSource?: string | null
}

export type LinkKind = 'supersedes' | 'amends'

export interface WatchLink {
  kind: LinkKind
  targetId: string
  rule: 'cited_number' | 'named_instrument' | 'family'
  evidence: string
}

export interface WatchProposal extends RegistryProposal {
  path: string
  effectiveFrom: string | null
  gazetteDate: string | null
  notificationNo: string | null
  dateSource: string | null
  /** Notification / G.O. numbers the text cites (normalised), with the words around each. */
  cited: Array<{ number: string; quote: string; kind: LinkKind | null }>
  link: WatchLink | null
  /** Why no link was proposed, when none was. */
  noLinkReason: string | null
}

const SUPERSEDE = /in\s+supersession\s+of|supersed(?:e|es|ing)\b|in\s+suppression\s+of|repeal(?:s|ed|ing)?\b|rescind|अधिक्रमण|अतिक्रमण\s+में|निरस्त|अवक्रमित/i
const AMEND = /amend(?:ment|ed|ing|s)?\b|संशोधन|संशोधित/i

/** "No. 1234/VIII-3-16-11 Vivid/2016" -> "1234/viii-3-16-11vivid/2016": spaces dropped, case folded. */
export function normaliseNumber(raw: string): string {
  return raw.normalize('NFC').toLowerCase().replace(/[\s.]+/g, '').replace(/[–—]/g, '-').replace(/[,;:)]+$/, '')
}

/** Numbers too generic to identify an order ("1", "2016"). */
function identifying(n: string): boolean {
  return n.length >= 5 && /\d/.test(n) && /[/-]/.test(n)
}

const CITED = /(?:notification|g\.?\s?o\.?|government\s+order|order|no\.|संख्या|सं0|शासनादेश|अधिसूचना)\s*(?:no\.?|संख्या|सं0?)?\s*[:\-–]?\s*((?:[A-Za-z]{1,8}[-./]?\s?)?[0-9०-९][0-9०-९A-Za-zऀ-ॿ/().\-–\s]{3,60}?)(?=\s*(?:,|dated|dt\.?|दिनांक|दि0|$|\n))/gimu

/** The link word closest to the cited number (a page often has both words, for different orders). */
function nearestKind(around: string, at: number, len: number): LinkKind | null {
  const dist = (re: RegExp): number => {
    let best = Infinity
    for (const w of around.matchAll(new RegExp(re.source, 'giu'))) {
      const i = w.index ?? 0
      const d = i + w[0].length <= at ? at - (i + w[0].length) : i >= at + len ? i - (at + len) : 0
      best = Math.min(best, d)
    }
    return best
  }
  const s = dist(SUPERSEDE)
  const a = dist(AMEND)
  if (s === Infinity && a === Infinity) return null
  return s <= a ? 'supersedes' : 'amends'
}

const DEVANAGARI_DIGITS = '०१२३४५६७८९'
const asciiDigits = (s: string) => s.replace(/[०-९]/g, (c) => String(DEVANAGARI_DIGITS.indexOf(c)))

/** Cited numbers in the first pages, with the sentence around each and the link word near it. */
export function citedNumbers(text: string): Array<{ number: string; quote: string; kind: LinkKind | null }> {
  const head = text.slice(0, 6000)
  const out = new Map<string, { number: string; quote: string; kind: LinkKind | null }>()
  for (const m of head.matchAll(CITED)) {
    const number = normaliseNumber(asciiDigits(m[1]!))
    if (!identifying(number) || out.has(number)) continue
    const at = m.index ?? 0
    const start = Math.max(0, at - 160)
    const around = head.slice(start, Math.min(head.length, at + m[0].length + 160))
    const kind = nearestKind(around, at - start, m[0].length)
    out.set(number, { number, quote: around.replace(/\s+/g, ' ').trim().slice(0, 300), kind })
  }
  return [...out.values()]
}

/** A stable registry path for a quarantined file: never a NAS path, so the indexer cannot pick it up. */
export function watchPath(item: Pick<WatchItem, 'state' | 'sourceId' | 'sha256' | 'fileName'>): string {
  const safe = item.fileName.replace(/[^\p{L}\p{N}._ -]+/gu, '_').slice(0, 120) || 'document.pdf'
  return `watch/${item.state || 'National'}/${item.sourceId}/${item.sha256.slice(0, 12)}-${safe}`
}

/** Has the same number? (a registry number may carry extra words: compare normalised, either way round). */
function numberMatches(cited: string, stored: string | null): boolean {
  if (!stored) return false
  const s = normaliseNumber(asciiDigits(stored))
  return identifying(s) && (s === cited || s.includes(cited) || cited.includes(s))
}

/**
 * Instrument words in Hindi and their English forms in registry titles, so
 * "मध्यप्रदेश भूमि विकास नियम, 2012 में संशोधन" finds "Madhya Pradesh Bhumi
 * Vikas Rules, 2012". A fixed list: an unknown word is kept as it is.
 */
const HI_EN: Record<string, string> = {
  'भूमि': 'bhumi', 'विकास': 'vikas', 'नियम': 'rules', 'नियमावली': 'rules', 'उपविधि': 'bylaws', 'उपविधियां': 'bylaws', 'उपविधियाँ': 'bylaws',
  'भवन': 'building', 'निर्माण': 'construction', 'अधिनियम': 'act', 'महायोजना': 'master', 'क्षेत्रीय': 'zonal', 'विनियम': 'regulations',
  'विनियमन': 'regulations', 'संहिता': 'code', 'टाउनशिप': 'township', 'एकीकृत': 'integrated', 'नगर': 'nagar', 'ग्राम': 'gram', 'निवेश': 'nivesh',
}
const NAME_STOP = new Set(['the', 'of', 'and', 'in', 'to', 'for', 'a', 'an', 'up', 'mp', 'uk', 'state', 'government', 'govt', 'gazette', 'notification', 'amendment', 'amended',
  'madhya', 'pradesh', 'uttar', 'uttarakhand', 'haryana', 'delhi', 'maharashtra', 'मध्यप्रदेश', 'मध्य', 'प्रदेश', 'उत्तर', 'उत्तराखण्ड', 'उत्तराखंड', 'हरियाणा', 'दिल्ली', 'में', 'की', 'के', 'का', 'एवं', 'तथा', 'और'])
const NAMED_AMENDS = [
  /([\p{L}\p{M}\s(),.-]{4,80}?)[,\s-]+(\d{4})\s*(?:\(\s*\p{L}*\s*\))?\s*(?:में|मे)\s*(?:संशोधन|संशोधित)/u,
  /amendments?\s+(?:to|in|of)\s+(?:the\s+)?([\p{L}\s(),.-]{4,80}?)[,\s-]+(\d{4})/iu,
  /([\p{L}\s(),.-]{4,80}?)\s*\(\s*(?:\w+\s+)?amendment\s*\)\s*(?:rules|regulations|bye-?laws)?[,\s-]+(\d{4})/iu,
]

const STATE_WORDS = /(?:मध्य\s*प्रदेश|उत्तर\s*प्रदेश|उत्तराखण्ड|उत्तराखंड|हरियाणा|दिल्ली|महाराष्ट्र|madhya\s+pradesh|uttar\s+pradesh|uttarakhand|haryana|delhi|maharashtra)/giu

/** The instrument's own name: what follows the last state name ("... विभाग मध्यप्रदेश भूमि विकास नियम"), else its last five words. */
function instrumentName(captured: string): string {
  let last = -1
  for (const m of captured.matchAll(STATE_WORDS)) last = (m.index ?? 0) + m[0].length
  const tail = last >= 0 ? captured.slice(last) : captured
  return tail.trim().split(/\s+/).slice(-5).join(' ')
}

/** Words that name an instrument, in their English form. */
function instrumentWords(name: string): string[] {
  return [...new Set(name.toLowerCase().normalize('NFC').split(/[^\p{L}\p{M}]+/u)
    .map((w) => HI_EN[w] ?? w.replace(/^bye?laws?$/, 'bylaws').replace(/^rule$/, 'rules'))
    .filter((w) => w.length > 1 && !NAME_STOP.has(w)))]
}

/** "<name>, <year> में संशोधन" / "Amendment to the <name>, <year>": the instrument it amends. */
export function namedInstrument(text: string): { words: string[]; year: number; quote: string } | null {
  const head = text.slice(0, 4000)
  for (const re of NAMED_AMENDS) {
    const m = re.exec(head)
    if (!m) continue
    const words = instrumentWords(instrumentName(m[1]!))
    const year = Number(m[2])
    if (words.length >= 2 && year >= 1950 && year <= 2100) return { words, year, quote: m[0].replace(/\s+/g, ' ').trim().slice(0, 200) }
  }
  return null
}

/**
 * Rule 1b: the instrument named as amended. Same state, same year, every name
 * word in the registry title or file name. Rows that are copies of one
 * instrument (same notification number) count once; different instruments
 * are ambiguous (no link).
 */
function namedLink(p: WatchProposal, text: string, inState: RegistryCandidate[]): WatchLink | null {
  const named = namedInstrument(text)
  if (!named) return null
  const hits = inState.filter((c) => {
    const y = c.year ?? (c.effectiveFrom ? Number(c.effectiveFrom.slice(0, 4)) : null)
    if (y !== named.year) return false
    const have = new Set(instrumentWords(`${c.title ?? ''} ${c.fileName.replace(/\.[a-z]+$/i, '')}`))
    return named.words.every((w) => have.has(w))
  })
  const instruments = new Set(hits.map((h) => (h.notificationNo ? normaliseNumber(h.notificationNo) : h.id)))
  if (hits.length === 0 || instruments.size !== 1) return null
  const target = [...hits].sort((a, b) => (a.status === 'notified' ? 0 : 1) - (b.status === 'notified' ? 0 : 1) || a.id.localeCompare(b.id))[0]!
  const copies = hits.length > 1 ? `; ${hits.length} copies of it in the registry (same number ${target.notificationNo}), linked to ${target.fileName}` : ''
  return { kind: 'amends', targetId: target.id, rule: 'named_instrument', evidence: `names ${target.title ?? target.fileName} as amended: "${named.quote}"${copies}` }
}

/** "with amendments upto 13.08.2026", "as amended up to 2023", "incorporating amendments till ...": a compiled edition. */
const COMPILED = /(?:along\s*with|alongwith|with|incorporating)\s+(?:all\s+)?amendments?\s+(?:up\s*to|upto|till)\b[^\n]{0,20}|as\s+amended(?:\s+(?:up\s*to|upto|till)\b[^\n]{0,20})?|संशोधित\s+(?:दिनांक\s+)?तक/i
const CODE_WORDS = /bye?[\s_-]*laws?|building\s*(?:code|rules|regulations)|development\s*(?:control\s*)?regulations|उपविधि|भवन\s*निर्माण/i

/** The words that name the document for family matching: the listing's words (minus the compiled-edition phrase and dates) when they say more than the URL's file name. */
function familyName(item: WatchItem): string {
  const words = item.anchorText.replace(COMPILED, ' ').replace(/\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/g, ' ').replace(/\s+/g, ' ').trim()
  return /[\p{L}]{3,}.*[\p{L}]{3,}/u.test(words) ? `${words}.pdf` : item.fileName
}

function familyLink(p: WatchProposal, path: string, candidates: RegistryCandidate[], name: string): { link: WatchLink | null; reason: string | null } {
  const first = familyLinkAs(p, path, candidates, name, p.authority)
  if (first.link) return first
  // The source names its authority one way ("DTCP Haryana"), the registry
  // another ("Town and Country Planning Department, Government of Haryana").
  // Retry with the registry's name only when exactly one authority in the
  // state has a document of this name and kind: two or more is ambiguous.
  const key = nameKey(name, null).join(' ')
  const kind = (c: { docType: string }) => (c.docType === p.docType ? 'same' : 'other')
  const authorities = [...new Set(candidates
    .filter((c) => c.jurisdictionState === p.jurisdictionState && kind(c) === 'same' && c.authority && c.authority !== p.authority && nameKey(c.fileName, c.authority).join(' ') === nameKey(name, c.authority).join(' '))
    .map((c) => c.authority!))]
  if (authorities.length !== 1 || !key) return first
  const second = familyLinkAs(p, path, candidates, name, authorities[0]!)
  if (second.link) second.link.evidence = `${second.link.evidence}; authority read as the registry's "${authorities[0]}" (source says "${p.authority ?? 'none'}", the only authority with this name in ${p.jurisdictionState})`
  return second.link ? second : first
}

function familyLinkAs(p: WatchProposal, path: string, candidates: RegistryCandidate[], name: string, authority: string | null): { link: WatchLink | null; reason: string | null } {
  const self: FamilyInput = {
    id: '__new__', path, fileName: name, jurisdictionState: p.jurisdictionState, authority,
    docType: p.docType, status: p.status === 'unknown' ? 'notified' : p.status, effectiveFrom: p.effectiveFrom, year: p.year,
    dateSource: p.dateSource, head: '',
  }
  const others: FamilyInput[] = candidates
    .filter((c) => c.jurisdictionState === p.jurisdictionState)
    .map((c) => ({ id: c.id, path: c.fileName, fileName: c.fileName, jurisdictionState: c.jurisdictionState, authority: c.authority, docType: c.docType, status: c.status, effectiveFrom: c.effectiveFrom, year: c.year, dateSource: c.dateSource ?? null }))
  const { links } = proposeFamilies([...others, self])
  const mine = links.find((l) => l.id === '__new__')
  if (mine?.supersedesId) return { link: { kind: 'supersedes', targetId: mine.supersedesId, rule: 'family', evidence: mine.evidence }, reason: null }
  if (mine?.amendsId) return { link: { kind: 'amends', targetId: mine.amendsId, rule: 'family', evidence: mine.evidence }, reason: null }
  return { link: null, reason: mine?.evidence || 'no earlier edition of the same name, state and authority in the approved registry' }
}

/**
 * The proposal for one watched file. `candidates`: approved registry rows
 * (any state; filtered here) a link may point at.
 */
export function proposeFromWatch(item: WatchItem, candidates: RegistryCandidate[]): WatchProposal {
  const path = watchPath(item)
  // The anchor text names the document on the listing page; the title page
  // is the document itself. Both are data for the same fixed patterns.
  const page = `${item.text}`
  const base = proposeRegistryEntry(`${item.state || 'National'}/${item.fileName}`, `${item.anchorText}\n${page}`)
  const d = documentDate(path, page)
  const evidence: Record<string, string> = { ...base.evidence, date: d.evidence, source: `${item.sourceId}: ${item.url} (listed on ${item.listingUrl})`, foundAt: item.foundAt }
  // The source's state is the strongest evidence (an official site of that state).
  const jurisdictionState = item.state || base.jurisdictionState
  if (item.state) evidence.jurisdictionState = `official source of ${item.state} (${item.sourceId})`
  const authority = base.authority ?? item.authority
  if (!base.authority && item.authority) evidence.authority = `source ${item.sourceId} is ${item.authority}'s`
  if (item.listedDate) evidence.listedOn = `the listing shows ${item.listedDate}${d.effectiveFrom && d.effectiveFrom !== item.listedDate ? ` (the title page gives ${d.effectiveFrom}: check which is the date in force)` : ''}`
  if (item.previousSha256) evidence.changed = `same URL as before, new content (was sha256 ${item.previousSha256.slice(0, 12)}…)`

  // A compiled edition ("with amendments upto ...") is an edition of the code, not an amendment.
  const head = `${item.anchorText}\n${page.slice(0, 1500)}`
  if (COMPILED.test(head) && CODE_WORDS.test(head) && (base.docType === 'amendment' || base.docType === 'other' || base.docType === 'gazette')) {
    base.docType = 'bylaw'
    evidence.docType = `compiled edition ("${(head.match(COMPILED)?.[0] ?? '').trim().slice(0, 60)}"): an edition of the code, not an amendment`
  }
  const p: WatchProposal = {
    ...base, jurisdictionState, authority, evidence, path,
    year: d.year ?? base.year,
    effectiveFrom: d.effectiveFrom, gazetteDate: d.gazetteDate, notificationNo: d.notificationNo, dateSource: d.dateSource,
    cited: citedNumbers(page), link: null, noLinkReason: null,
  }
  // A file the source re-published with new bytes is a new version of itself.
  const own = p.notificationNo ? normaliseNumber(asciiDigits(p.notificationNo)) : null
  const inState = candidates.filter((c) => c.status !== 'draft' && c.status !== 'withdrawn' && c.status !== 'model' && (!jurisdictionState || c.jurisdictionState === jurisdictionState))

  // Rule 1: a cited number that is an approved row's own number.
  for (const c of p.cited) {
    if (own && c.number === own) continue // its own number, printed on its title page
    const hits = inState.filter((r) => numberMatches(c.number, r.notificationNo))
    if (hits.length === 1) {
      const kind: LinkKind = c.kind ?? (p.docType === 'bylaw' ? 'supersedes' : 'amends')
      p.link = { kind, targetId: hits[0]!.id, rule: 'cited_number', evidence: `cites ${hits[0]!.notificationNo} (${hits[0]!.fileName})${c.kind ? '' : '; no link word near it, kind from the document type'}: "${c.quote}"` }
      return p
    }
  }
  // Rule 1b: the instrument it says it amends, by name and year.
  const named = namedLink(p, `${item.anchorText}\n${page}`, inState)
  if (named) {
    if (p.docType === 'other' || p.docType === 'gazette') p.docType = 'amendment'
    p.link = named
    return p
  }
  // Rule 2: the family rules.
  const fam = familyLink(p, path, inState, familyName(item))
  p.link = fam.link
  p.noLinkReason = fam.link ? null : fam.reason
  return p
}
