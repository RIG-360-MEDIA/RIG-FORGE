/**
 * Version resolver at query time (plan P2 S2.08, AR2-12; RC-D2, MC-08, gap B7).
 *
 * Which edition of a work is in force on a date, from the registry's
 * validity ranges (RagDocument.validDuring, approved lineage), not from
 * payload stamps that a re-index wipes (versions.ts searchLatestFirst relied on
 * those). Pure functions here; lib/registry/query-view.ts applies them to the
 * answer path behind RAG_VERSION_RESOLVER (default off).
 *
 *   resolve(editions of one work, asOf) -> in force, superseded, amendments, later, warnings
 *   parseAsOf(question, today)          -> the date a question asks about (default today)
 *   applyResolver(index, editions, asOf) -> the version index with in-force / superseded
 *                                          set by the resolution (soft: superseded
 *                                          editions are still searched when the
 *                                          current one has nothing, and for history)
 *   authorityRank(edition)              -> the authority order hook for S5.06
 */
import type { DocVersion, VersionIndex } from '@/lib/rag/versions'

export interface Edition {
  docId: string
  workId: string
  /** lower(validDuring), YYYY-MM-DD; null = undated (never in force by date). */
  validFrom: string | null
  /** upper(validDuring): first day NO LONGER in force; null = open. */
  validTo: string | null
  status: string
  instrumentKind: string | null
  docType: string | null
  supersedesId: string | null
  amendsIds: string[]
}

export interface Resolution {
  workId: string
  asOf: string
  inForce: string | null
  /** Editions whose validity ended on or before asOf, newest first. */
  superseded: string[]
  /** Amendments in force on asOf (for the edition in force). */
  amendments: string[]
  /** Editions and amendments that start after asOf, oldest first. */
  future: string[]
  warnings: string[]
}

const isModel = (e: Edition) => e.instrumentKind === 'model' || e.docType === 'model_regulation' || e.status === 'model'
const isAmendment = (e: Edition) => e.instrumentKind === 'amendment' || e.amendsIds.length > 0
/** Can be the edition in force: dated, not a draft, not a model text, not an amendment. */
const isEdition = (e: Edition) => !!e.validFrom && e.status !== 'draft' && e.instrumentKind !== 'draft' && !isModel(e) && !isAmendment(e)
const covers = (e: Edition, asOf: string) => !!e.validFrom && e.validFrom <= asOf && (e.validTo === null || asOf < e.validTo)

/** The resolution of one work's editions on `asOf` (YYYY-MM-DD). */
export function resolve(editions: Edition[], asOf: string): Resolution {
  const workId = editions[0]?.workId ?? ''
  const warnings: string[] = []
  const principal = editions.filter(isEdition)
  const current = principal.filter((e) => covers(e, asOf)).sort((a, b) => b.validFrom!.localeCompare(a.validFrom!))
  if (current.length > 1) warnings.push(`overlapping editions in force on ${asOf}: ${current.map((e) => e.docId).join(', ')} (the latest is used)`)
  const inForce = current[0] ?? null
  if (!inForce) {
    const first = principal.map((e) => e.validFrom!).sort()[0]
    warnings.push(first && asOf < first ? `before the first edition (${first}): no edition in force on ${asOf}` : `no edition in force on ${asOf}`)
  }
  const ended = principal.filter((e) => e.validTo !== null && e.validTo <= asOf).sort((a, b) => b.validFrom!.localeCompare(a.validFrom!))
  for (const s of ended) {
    const successor = principal.some((o) => o.docId !== s.docId && (o.supersedesId === s.docId || (!!o.validFrom && o.validFrom >= s.validTo!)))
    if (!successor) warnings.push(`superseded without a successor in the library: ${s.docId}`)
  }
  const amendments = editions
    .filter((e) => isAmendment(e) && covers(e, asOf) && (!e.amendsIds.length || (!!inForce && e.amendsIds.includes(inForce.docId))))
    .sort((a, b) => a.validFrom!.localeCompare(b.validFrom!))
  const future = editions.filter((e) => !!e.validFrom && e.validFrom > asOf).sort((a, b) => a.validFrom!.localeCompare(b.validFrom!))
  const undated = editions.filter((e) => !e.validFrom && !isModel(e))
  if (undated.length) warnings.push(`undated edition(s), not placed in time: ${undated.map((e) => e.docId).join(', ')}`)
  return {
    workId, asOf, inForce: inForce?.docId ?? null, superseded: ended.map((e) => e.docId),
    amendments: amendments.map((e) => e.docId), future: future.map((e) => e.docId), warnings,
  }
}

/** The editions of a work in time order (history questions). */
export function chain(editions: Edition[]): Edition[] {
  return editions.filter((e) => !!e.validFrom).sort((a, b) => a.validFrom!.localeCompare(b.validFrom!) || a.docId.localeCompare(b.docId))
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
}
const pad = (n: number) => String(n).padStart(2, '0')
function isoOf(y: number, m: number, d: number): string | null {
  const s = `${y}-${pad(m)}-${pad(d)}`
  const t = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === s ? s : null
}

const CUE = String.raw`(?:as\s+(?:of|on)|in\s+force\s+(?:on|in|during|as\s+of)|valid\s+(?:on|in)|applicable\s+(?:on|in)|effective\s+(?:on|in)|on|in|during|before)`
const MONTH = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`
const DATE_FORMS: Array<[RegExp, (m: RegExpExecArray) => string | null]> = [
  [new RegExp(String.raw`\b${CUE}\s+(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+${MONTH}\.?,?\s+(\d{4})\b`, 'i'),
    (m) => isoOf(Number(m[3]), MONTHS[m[2]!.toLowerCase().slice(0, 3)]!, Number(m[1]))],
  [new RegExp(String.raw`\b${CUE}\s+${MONTH}\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b`, 'i'),
    (m) => isoOf(Number(m[3]), MONTHS[m[1]!.toLowerCase().slice(0, 3)]!, Number(m[2]))],
  [new RegExp(String.raw`\b${CUE}\s+(\d{4})-(\d{2})-(\d{2})\b`, 'i'), (m) => isoOf(Number(m[1]), Number(m[2]), Number(m[3]))],
  [new RegExp(String.raw`\b${CUE}\s+(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b`, 'i'), (m) => isoOf(Number(m[3]), Number(m[2]), Number(m[1]))],
]
const YEAR_EN = new RegExp(String.raw`\b${CUE}\s+((?:19|20)\d{2})\b(?!\s*(?:sq|square|m\b|metre|meter|mm|ft|plot))`, 'i')
const YEAR_HI = /(?<![\d])((?:19|20)\d{2})\s*(?:में|तक|को)/u

/**
 * The date a question asks about: an explicit date after a cue ("as on 12
 * March 2021", "in force on 01.04.2019"), else a year after a cue ("in force
 * in 2015" = the end of that year), else today. A number that is not a date
 * ("a 2000 sqm plot") is never one; a date after today is ignored.
 */
export function parseAsOf(question: string, today: string): string {
  const q = question.normalize('NFC')
  for (const [rx, to] of DATE_FORMS) {
    const m = rx.exec(q)
    const d = m ? to(m) : null
    if (d) return d <= today ? d : today
  }
  const y = YEAR_EN.exec(q) ?? YEAR_HI.exec(q)
  if (y) {
    const end = `${y[1]}-12-31`
    return end <= today ? end : today
  }
  return today
}

/**
 * Authority order (S5.06 hook): in force over superseded, notified over draft,
 * a state's own law over a BIS / model text. Higher is more authoritative.
 */
export function authorityRank(e: Pick<Edition, 'status' | 'instrumentKind' | 'docType'>): number {
  const force = e.status === 'notified' || e.status === 'amended' ? 3 : e.status === 'unknown' ? 2 : e.status === 'superseded' || e.status === 'withdrawn' ? 1 : 0
  const model = e.instrumentKind === 'model' || e.docType === 'model_regulation' || e.status === 'model'
  return force * 2 + (model ? 0 : 1)
}

/**
 * The version index with each resolved work's editions marked for `asOf`: the
 * edition in force is current; ended and later editions are superseded (so the
 * search takes them only when the current one gives nothing, or for history,
 * and labels them). Editions of one work form one family. Documents of works
 * with no dated approved edition, and undated editions, are left as they are.
 * The input is not changed.
 */
export function applyResolver(index: VersionIndex, editions: Edition[], asOf: string): VersionIndex {
  const byWork = new Map<string, Edition[]>()
  for (const e of editions) byWork.set(e.workId, [...(byWork.get(e.workId) ?? []), e])
  const res = new Map<string, Resolution>()
  for (const [w, es] of byWork) if (es.some((e) => e.validFrom)) res.set(w, resolve(es, asOf))
  const edition = new Map(editions.map((e) => [e.docId, e]))
  const nameOf = new Map([...index.values()].map((v) => [v.docId, v.fileName]))
  const name = (id: string | null) => (id ? nameOf.get(id) ?? id : null)
  const out: VersionIndex = new Map()
  for (const [path, v] of index) {
    const e = edition.get(v.docId)
    const r = e ? res.get(e.workId) : undefined
    if (!e || !r || !e.validFrom) { out.set(path, v); continue }
    const next: DocVersion = { ...v, familyId: e.workId }
    if (r.inForce === v.docId) {
      Object.assign(next, { superseded: false, latestInFamily: true, supersededByName: null,
        amendedByNames: r.amendments.map((id) => nameOf.get(id)).filter((n): n is string => !!n) })
    } else if (r.superseded.includes(v.docId)) {
      Object.assign(next, { superseded: true, latestInFamily: false, supersededByName: name(r.inForce) })
    } else if (r.future.includes(v.docId)) {
      Object.assign(next, { superseded: true, latestInFamily: false,
        supersededByName: r.inForce ? `${name(r.inForce)} (the edition in force on ${asOf}; this one is later)` : null })
    } else if (r.amendments.includes(v.docId)) {
      Object.assign(next, { superseded: false, latestInFamily: false })
    }
    out.set(path, next)
  }
  return out
}
