/**
 * Version families for the document registry (client brief step 2; gap B7).
 * A family is one instrument over time: its editions (2011 bylaws, 2016
 * bylaws, the 2025 edition) and the G.O.s / amendments to them. Within a
 * family the latest edition in force answers; an older edition is
 * "superseded"; an edition a later G.O. changed in part is "amended".
 *
 * These are PROPOSALS with evidence for a person to approve (invariant I-5):
 * this module never approves anything, and the writer script only touches
 * rows still in review. Rules, each recorded in the evidence:
 *   1. Editions: same state + authority + kind of document (bylaws, master
 *      plan, zoning regulations, national code, act) and the same name once
 *      years, dates, generic words, the state and the authority are taken
 *      out ("MDDA Building Bye-laws 2011" and "MDDA Compiled byelaws
 *      Uttarakhand" are both "MDDA bylaws"; "MDDA Parking Bye-laws" is not).
 *   2. The later dated edition supersedes the one before it. Missing or equal
 *      dates: no link (a person orders them).
 *   3. A G.O. / amendment / circular links to the family of the bylaws it
 *      amends: same state (and authority, when both are known), the kind it
 *      names (master plan, zoning, else bylaws). It amends the latest edition
 *      dated on or before it; an edition issued after it supersedes it too.
 *      Two candidate families and nothing to choose: no link.
 * Drafts, bills, models and guides are never in a family: they are not law
 * in force and must never replace one.
 */
import type { DocStatus, DocType } from './propose'

export type VersionStatus = DocStatus | 'amended'

export interface FamilyInput {
  id: string
  path: string
  fileName: string
  jurisdictionState: string | null
  authority: string | null
  docType: DocType | string
  status: VersionStatus | string
  /** YYYY-MM-DD */
  effectiveFrom: string | null
  year: number | null
  /** lib/registry/dates.ts DateSource: an estimated date never supersedes on its own. */
  dateSource?: string | null
  /** Title page text, for what an amendment says it amends. */
  head?: string
}

export interface FamilyLink {
  id: string
  familyId: string | null
  supersedesId: string | null
  amendsId: string | null
  /** The status to propose; unchanged when the rules say nothing. */
  status: VersionStatus
  evidence: string
}

export interface FamilyProposal {
  familyId: string
  /** Base editions, newest first (undated last). */
  editions: string[]
  amendments: string[]
  /** The edition in force: the newest dated one. Null when none is dated. */
  latestId: string | null
}

const BASE_KINDS: Record<string, string> = {
  bylaw: 'bylaws', zoning_regulation: 'zoning', master_plan: 'master plan', national_code: 'national code', act: 'act',
}
const AMENDING_KINDS = new Set(['amendment', 'government_order', 'circular'])
const NEVER_IN_FAMILY_KINDS = new Set(['bill', 'guidance', 'model_regulation'])

/** Words that say what kind of document it is, or nothing at all: not part of its name. */
const GENERIC = new Set([
  'pdf', 'the', 'of', 'and', 'for', 'in', 'to', 'a', 'an', 'final', 'compiled', 'copy', 'new', 'revised', 'edition', 'updated', 'amended',
  'notified', 'notification', 'english', 'hindi', 'eng', 'hin', 'version', 'ver', 'doc', 'file', 'scan', 'scanned', 'latest', 'old',
  'building', 'buildings', 'construction', 'development', 'bylaws', 'bylaw', 'regulations', 'regulation', 'rules', 'code', 'act',
  'india', 'indian', 'govt', 'government', 'state', 'authority', 'city', 'gazette', 'uttarakhand', 'uttar', 'pradesh', 'up', 'uk',
  'zoning', 'zonal', 'master', 'plan', 'मसौदा', 'भवन', 'निर्माण', 'एवं', 'विकास', 'उपविधि', 'उपविधियां', 'उत्तराखण्ड', 'उत्तराखंड',
])

/** A section of a document, never a version of it: "vol1", "part2", "page01" (pages 1-9 of a split file). */
const SECTION = /^(?:[a-z]+\d+|(?:vol|part)[ivx]+)$/

/** The distinguishing words of a document's name. */
export function nameKey(fileName: string, authority: string | null): string[] {
  let n = fileName.replace(/\.[a-z0-9]{2,4}$/i, '').toLowerCase().normalize('NFC')
  n = n.replace(/\bnbc\b/g, 'national building code')
  n = n.replace(/bye?[\s_-]*laws?/g, ' bylaws ')
  // Volumes and parts are different documents, never versions: "vol 1" -> "vol1".
  n = n.replace(/\b(vol(?:ume)?|part)[\s._-]*(\d+|[ivx]+)\b/g, (_m, w: string, d: string) => ` ${w.startsWith('vol') ? 'vol' : 'part'}${d} `)
  const auth = authority?.toLowerCase()
  return [...new Set(
    n.split(/[^\p{L}\p{M}\p{N}]+/u)
      .filter((t) => t && !GENERIC.has(t) && t !== auth && (SECTION.test(t) || !/\d/.test(t)) && t.length > 1),
  )].sort()
}

function sameName(a: string[], b: string[]): boolean {
  if (a.join(' ') === b.join(' ')) return true
  if (!a.length || !b.length) return false
  // Volumes / parts / page ranges must match exactly.
  const vol = (x: string[]) => x.filter((t) => SECTION.test(t)).join(' ')
  if (vol(a) !== vol(b)) return false
  const inter = a.filter((t) => b.includes(t)).length
  return inter / new Set([...a, ...b]).size >= 0.6
}

/** Comparable date: effectiveFrom, else the year (as its first day), else null. */
const dateOf = (d: FamilyInput) => d.effectiveFrom ?? (d.year ? `${d.year}-01-01` : null)
const label = (d: FamilyInput) => `${d.fileName} (${d.effectiveFrom ?? d.year ?? 'undated'})`

function inFamilyAtAll(d: FamilyInput): boolean {
  return d.status !== 'draft' && d.status !== 'withdrawn' && !NEVER_IN_FAMILY_KINDS.has(d.docType)
}

/** A name that says the file amends or orders something. */
const AMEND_NAME = /amend|संशोधन|(?<![a-z])g[\s._-]?o(?![a-z])|government[\s_-]*order|शासनादेश|circular|परिपत्र|clarification|corrigendum|notification|अधिसूचना|changes/i
/** Words that say what it amends is bylaws. */
const BYLAW_WORDS = /bye?[\s_-]*laws?|bbl|building\s*(?:code|rules|regulations)|उपविधि|भवन\s*(?:निर्माण|उपविधि)/i

/**
 * How a document takes part in families: as an edition of its kind, as an
 * amendment, or not at all. The machine type alone is not trusted: a
 * compiled bylaws whose title page says "as amended" is an edition, and a
 * policy amendment ("Amendment in the Affordable Housing Policy") amends no
 * bylaws.
 */
function roleOf(d: FamilyInput): 'base' | 'amendment' | null {
  if (!inFamilyAtAll(d)) return null
  const head = (d.head ?? '').slice(0, 1500)
  const amendingType = AMENDING_KINDS.has(d.docType) || (d.docType === 'gazette' && /amend|संशोधन/i.test(`${d.fileName} ${head}`))
  if (amendingType) {
    if (AMEND_NAME.test(d.fileName)) return (BYLAW_WORDS.test(`${d.fileName}
${head}`) || amendedKind(d) !== 'bylaws') ? 'amendment' : null
    return BYLAW_WORDS.test(d.fileName) ? 'base' : null
  }
  return BASE_KINDS[d.docType] ? 'base' : null
}

/** What an amendment names as the thing it amends. */
function amendedKind(d: FamilyInput): string {
  const t = `${d.fileName}\n${(d.head ?? '').slice(0, 1500)}`
  if (/master\s*plan|महायोजना/i.test(t)) return 'master plan'
  if (/zonal|zoning|क्षेत्रीय\s*योजना/i.test(t)) return 'zoning'
  return 'bylaws'
}

/** Propose families and links for a set of registry rows (one organisation, one collection). */
export function proposeFamilies(docs: FamilyInput[]): { families: FamilyProposal[]; links: FamilyLink[] } {
  const links = new Map<string, FamilyLink>()
  const link = (d: FamilyInput) => {
    if (!links.has(d.id)) links.set(d.id, { id: d.id, familyId: null, supersedesId: null, amendsId: null, status: d.status as VersionStatus, evidence: '' })
    return links.get(d.id)!
  }
  const note = (d: FamilyInput, why: string) => {
    const l = link(d)
    l.evidence = l.evidence ? `${l.evidence}; ${why}` : why
  }

  // 1. Editions, grouped.
  const bases = docs.filter((d) => roleOf(d) === 'base')
  const kindOf = (d: FamilyInput) => BASE_KINDS[d.docType] ?? 'bylaws'
  const groups: FamilyInput[][] = []
  const keyOf = new Map(bases.map((d) => [d.id, nameKey(d.fileName, d.authority)]))
  for (const d of bases) {
    const g = groups.find((members) => {
      const m = members[0]!
      return m.jurisdictionState === d.jurisdictionState && (m.authority ?? '') === (d.authority ?? '') &&
        kindOf(m) === kindOf(d) && sameName(keyOf.get(m.id)!, keyOf.get(d.id)!)
    })
    if (g) g.push(d)
    else groups.push([d])
  }

  const families: FamilyProposal[] = []
  for (const g of groups) {
    const sorted = [...g].sort((a, b) => (dateOf(b) ?? '').localeCompare(dateOf(a) ?? '') || a.fileName.localeCompare(b.fileName) || a.id.localeCompare(b.id))
    const familyId = `fam-${[...g].sort((a, b) => a.id.localeCompare(b.id))[0]!.id}`
    const dated = sorted.filter((d) => dateOf(d))
    const latest = dated[0] ?? null
    families.push({ familyId, editions: sorted.map((d) => d.id), amendments: [], latestId: g.length > 1 ? latest?.id ?? null : g[0]!.id })
    if (g.length === 1) continue
    const kind = kindOf(g[0]!)
    const where = [g[0]!.jurisdictionState ?? 'national', g[0]!.authority].filter(Boolean).join(', ')
    for (const d of g) {
      link(d).familyId = familyId
      note(d, `family: ${kind} of ${where} with the same name (${(keyOf.get(d.id) ?? []).join(' ') || 'no other words'}): ${sorted.map(label).join(' > ')}`)
    }
    for (let i = 0; i < dated.length - 1; i++) {
      const newer = dated[i]!, older = dated[i + 1]!
      if (dateOf(newer) === dateOf(older)) {
        note(newer, `same date as ${older.fileName}: possibly two copies; a person decides which is current`)
        continue
      }
      // An estimate (a year in a file or folder name) never retires an edition by itself.
      if (newer.dateSource === 'file_name_estimated' || newer.dateSource === 'folder_estimated') {
        note(older, `possibly superseded by ${label(newer)}, but that date is only estimated from a name: a person decides`)
        continue
      }
      link(newer).supersedesId = older.id
      if (older.status !== 'withdrawn') link(older).status = 'superseded'
      note(older, `superseded by ${label(newer)}, a later edition of the same ${kind}`)
    }
    for (const d of g) if (!dateOf(d)) note(d, 'no date: its place in the family is for a person to decide (not superseded, not latest)')
  }

  // 3. Amendments and G.O.s.
  const famOf = (id: string) => families.find((f) => f.editions.includes(id))!
  const byId = new Map(docs.map((d) => [d.id, d]))
  for (const a of docs.filter((d) => roleOf(d) === 'amendment')) {
    const kind = amendedKind(a)
    const candidates = families.filter((f) => {
      const first = byId.get(f.editions[0]!)!
      return first.jurisdictionState === a.jurisdictionState && first.jurisdictionState !== null && kindOf(first) === kind &&
        (!a.authority || !first.authority || a.authority === first.authority)
    })
    let chosen = candidates
    if (chosen.length > 1) {
      // Prefer the family whose name words the amendment repeats.
      const words = nameKey(`${a.fileName} ${(a.head ?? '').slice(0, 400)}`, a.authority)
      const scored = chosen.map((f) => ({ f, s: nameKey(byId.get(f.editions[0]!)!.fileName, byId.get(f.editions[0]!)!.authority).filter((t) => words.includes(t)).length }))
      const best = Math.max(...scored.map((x) => x.s))
      chosen = scored.filter((x) => x.s === best).map((x) => x.f)
      // It names no special subject (parking, signage, ...): the general bylaws, if there is one family of them.
      if (best === 0 && chosen.length > 1) {
        const general = chosen.filter((f) => nameKey(byId.get(f.editions[0]!)!.fileName, byId.get(f.editions[0]!)!.authority).length === 0)
        if (general.length === 1) chosen = general
      }
    }
    if (chosen.length !== 1) {
      note(a, chosen.length ? `amends ${kind}, but ${chosen.length} families could be the one: ${chosen.map((f) => byId.get(f.editions[0]!)!.fileName).join(', ')}; a person links it` : `amends ${kind}, but no ${kind} of ${a.jurisdictionState ?? 'its state'} is in the library`)
      continue
    }
    const fam = chosen[0]!
    fam.amendments.push(a.id)
    const l = link(a)
    l.familyId = fam.familyId
    for (const id of fam.editions) link(byId.get(id)!).familyId = fam.familyId
    const da = dateOf(a)
    if (!da) {
      note(a, `amends the ${kind} family of ${byId.get(fam.editions[0]!)!.fileName}; its date is not known, so which edition it amends is for a person to decide`)
      continue
    }
    const editions = fam.editions.map((id) => byId.get(id)!).filter((d) => dateOf(d))
    const target = editions.find((d) => dateOf(d)! <= da) ?? null
    const later = editions.find((d) => dateOf(d)! > da) ?? null
    if (target) {
      l.amendsId = target.id
      note(a, `amends ${label(target)} (the edition in force on ${da})`)
      if (!later && link(target).status !== 'superseded' && target.status !== 'withdrawn') {
        link(target).status = 'amended'
        note(target, `amended in part by ${label(a)}`)
      }
    }
    if (later && (later.dateSource === 'file_name_estimated' || later.dateSource === 'folder_estimated')) {
      note(a, `possibly superseded by ${label(later)}, but that date is only estimated from a name: a person decides`)
    } else if (later) {
      l.status = 'superseded'
      note(a, `superseded by ${label(later)}, an edition issued after it`)
    }
  }

  // Only rows the rules changed or linked.
  const out = [...links.values()].filter((l) => l.familyId || l.supersedesId || l.amendsId || l.evidence)
  return { families: families.filter((f) => f.editions.length > 1 || f.amendments.length > 0), links: out }
}
