/**
 * The projection builder (plan P2 ST2.04.01, AR2-06; RC-S3, MC-25): every
 * index payload is a function of the registry and the document's units, built
 * here and nowhere else. The struct pipeline (services/ingest, through
 * scripts/registry-project.ts) and the drift checker (scripts/registry-drift.ts)
 * both use it, so a payload can always be recomputed and compared.
 *
 * Contract (I-05): PROJECTION_KEYS, mirrored in projection-contract.json for
 * the Python side. Invariants: every point has docId, status, lang and
 * textHash; a document with 0 units is a build failure; status is the
 * registry's own value (never defaulted to "notified"); the context prefix
 * names only APPROVED field values (RagFieldValue), never a raw title.
 *
 * Pure: registry rows and units in, payloads out.
 */
import { createHash } from 'node:crypto'

import { garbled } from './garble'
import { REGISTRY_PAYLOAD_KEYS, registryPayloads, type RegistryPayload, type RegistryRow } from './payload'

export class ProjectionInvariantError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProjectionInvariantError'
  }
}

/**
 * Whitespace, listed explicitly so the TS and Python hashes agree
 * (services/ingest/forge_ingest/projection.py uses the same class).
 */
const WHITESPACE = /[\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\u001c-\u001f]+/g

/** NFKC, whitespace runs to one space, trimmed: the text a copy is compared by. */
export function normaliseText(text: string): string {
  return text.normalize('NFKC').replace(WHITESPACE, ' ').trim()
}

/** sha256 of the normalised text (exact copy clusters, S2.05). */
export function textHash(text: string): string {
  return createHash('sha256').update(normaliseText(text), 'utf8').digest('hex')
}

/** Field values a person approved (RagFieldValue): the only facts a context prefix may state. */
export interface ApprovedFields {
  titleEn?: string | null
  title?: string | null
  jurisdictionState?: string | null
  instrumentKind?: string | null
  year?: number | null
}

/** A registry row with the v2 columns (2026-12-15-rag-registry-v2.sql). */
export interface RegistryRowV2 extends RegistryRow {
  workId: string | null
  /** lower(validDuring), YYYY-MM-DD. */
  validFrom: string | null
  /** upper(validDuring): the first day it is NO LONGER in force (exclusive); null = open. */
  validTo: string | null
  instrumentKind: string | null
  copyClusterId: string | null
  approved: ApprovedFields
}

/** What the projection knows about one document. */
export interface ProjectionDoc {
  payload: RegistryPayload
  workId: string | null
  validFrom: string | null
  validTo: string | null
  instrumentKind: string | null
  copyClusterId: string | null
  approved: ApprovedFields
}

/** One unit of a document as the chunker made it. */
export interface ProjectionUnit {
  chunkIndex: number
  text: string
  /** text | table_row | table */
  kind: string
  page: number | null
  pageEnd: number | null
  clausePath: string[]
  tableId: string | null
  parentId: string | null
  lang: string
  script: string | null
  quality: string | null
  rowIndex?: number | null
  rowText?: string | null
}

/** Where the document is and how it was built. */
export interface ProjectionBase {
  organizationId: string
  server: string
  path: string
  fileName: string
  build?: { sha256?: string | null; parserVersion?: string | null; chunker?: string | null; collection?: string | null; ingestedAt?: string | null }
}

const BASE_KEYS = ['organizationId', 'server', 'path', 'fileName', 'chunkIndex', 'text'] as const
const BUILD_KEYS = ['sha256', 'parserVersion', 'chunker', 'collection', 'ingestedAt'] as const
/** Document-level keys beyond the v1 registry payload. */
export const V2_DOCUMENT_KEYS = ['workId', 'validFrom', 'validTo', 'instrumentKind', 'copyClusterId', 'docIds', 'states', 'isModelCopy', 'adoptedBy'] as const
const UNIT_KEYS = ['page', 'pageEnd', 'clausePath', 'kind', 'tableId', 'parentId', 'rowIndex', 'rowText', 'lang', 'script', 'quality', 'textHash', 'contextPrefix'] as const

/** Every key of a projected payload, in order (the contract). */
export const PROJECTION_KEYS = [...BASE_KEYS, ...BUILD_KEYS, ...REGISTRY_PAYLOAD_KEYS, ...V2_DOCUMENT_KEYS, ...UNIT_KEYS] as const
export type ProjectionKey = (typeof PROJECTION_KEYS)[number]
export type ProjectedPayload = Record<ProjectionKey, unknown>

/** Keys the drift checker recomputes per document (registry-derived, not per unit). */
export const DOCUMENT_KEYS: readonly string[] = [...REGISTRY_PAYLOAD_KEYS, ...V2_DOCUMENT_KEYS]

/** Projection facts for every row, by row id (family, latest and copies computed over all rows given). */
export function projectionDocs(rows: RegistryRowV2[]): Map<string, ProjectionDoc> {
  const v1 = registryPayloads(rows)
  const out = new Map<string, ProjectionDoc>()
  for (const r of rows) {
    out.set(r.id, {
      payload: v1.get(r.id)!,
      workId: r.workId,
      validFrom: r.validFrom,
      validTo: r.validTo,
      instrumentKind: r.instrumentKind,
      copyClusterId: r.copyClusterId,
      approved: r.approved,
    })
  }
  return out
}

/** The document-level part of every payload of `doc`. */
export function documentPayload(doc: ProjectionDoc): Record<string, unknown> {
  const p = doc.payload
  return {
    ...Object.fromEntries(REGISTRY_PAYLOAD_KEYS.map((k) => [k, p[k] ?? null])),
    workId: doc.workId,
    validFrom: doc.validFrom,
    validTo: doc.validTo,
    instrumentKind: doc.instrumentKind,
    copyClusterId: doc.copyClusterId,
    docIds: [p.docId],
    states: p.jurisdictionState ? [p.jurisdictionState] : [],
    isModelCopy: isModelText(doc),
    adoptedBy: adopts(doc) ? [p.jurisdictionState] : [],
  }
}

/** A model text (BIS SP 73, an MoUD model): not law by itself, wherever it is filed. */
export function isModelText(doc: ProjectionDoc): boolean {
  return doc.instrumentKind === 'model' || doc.payload.docType === 'model_regulation' || doc.payload.status === 'model'
}

const IN_FORCE = new Set(['notified', 'amended'])

/** The document is its state's own law in force (so a text it carries is adopted by that state). */
function adopts(doc: ProjectionDoc): boolean {
  return !isModelText(doc) && IN_FORCE.has(doc.payload.status) && !!doc.payload.jurisdictionState
}

/**
 * One point per distinct text (plan ST2.05.02; RC-S2): points of DIFFERENT
 * documents with the same textHash (an exact copy cluster) become one point
 * listing every document (docIds) and state (states) that holds the text.
 * isModelCopy: a member is a model text. adoptedBy: states whose own
 * in-force, non-model document carries it (a BIS copy filed in a state
 * folder for reference is not adoption, gold defect G3). The kept point is a
 * member in force in its state, else one that is not a model text, then the
 * lowest docId.
 * Order: first occurrence. Near (MinHash) copies are never collapsed here.
 */
export function collapseCopies(points: ProjectedPayload[], docs: Map<string, ProjectionDoc>): ProjectedPayload[] {
  const groups = new Map<string, ProjectedPayload[]>()
  for (const p of points) groups.set(String(p.textHash), [...(groups.get(String(p.textHash)) ?? []), p])
  const out: ProjectedPayload[] = []
  for (const [hash, members] of groups) {
    const ids = [...new Set(members.map((m) => String(m.docId)))].sort()
    if (ids.length < 2) { out.push(...members); continue }
    const memberDocs = ids.map((id) => docs.get(id)).filter((d): d is ProjectionDoc => !!d)
    const rank = (m: ProjectedPayload) => {
      const d = docs.get(String(m.docId))
      return `${!d ? 3 : adopts(d) ? 0 : isModelText(d) ? 2 : 1}:${String(m.docId)}`
    }
    const keep = [...members].sort((a, b) => rank(a).localeCompare(rank(b)) || Number(a.chunkIndex) - Number(b.chunkIndex))[0]!
    const states = [...new Set(memberDocs.map((d) => d.payload.jurisdictionState).filter((s): s is string => !!s))].sort()
    out.push({
      ...keep,
      docIds: ids,
      states,
      isModelCopy: memberDocs.some(isModelText),
      adoptedBy: [...new Set(memberDocs.filter(adopts).map((d) => d.payload.jurisdictionState!))].sort(),
      copyClusterId: `cc-x-${hash.slice(0, 32)}`,
    })
  }
  return out
}

const short = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`)

/**
 * "[title | state | kind | year | clause > path]" from approved fields and the clause path only.
 * A garbled value or clause-path segment (garble.ts) is left out, never embedded
 * (ST2.06.02 "garbled title input -> prefix without it"): in the S2.06 build the
 * garbled BIS SP 73 Hindi title was a heading in 17 state copies' clause paths.
 * The clause path itself keeps the source text.
 */
export function contextPrefix(doc: ProjectionDoc, clausePath: string[]): string {
  const a = doc.approved
  const clean = (v: string | null | undefined) => {
    const t = v?.trim()
    return t && !garbled(t) ? t : null
  }
  const title = clean(a.titleEn) || clean(a.title)
  const path = clausePath.filter((c) => !garbled(c)).slice(-3)
  const fields = [title ? short(title, 70) : null, clean(a.jurisdictionState), clean(a.instrumentKind), a.year ? String(a.year) : null]
  const render = (parts: Array<string | null>) => {
    const kept = parts.filter((x): x is string => !!x)
    return kept.length ? `[${kept.join(' | ')}]` : ''
  }
  const full = render([...fields, path.length ? path.map((c) => short(c.trim(), 50)).join(' > ') : null])
  // Segments clean one by one can still read as garbled together (a repeated run in two segments): then no clause path.
  if (!garbled(full)) return full
  const noPath = render(fields)
  return garbled(noPath) ? '' : noPath
}

function check(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new ProjectionInvariantError(msg)
}

/** The payloads of one document's units, in unit order. Throws ProjectionInvariantError on any broken invariant. */
export function project(base: ProjectionBase, doc: ProjectionDoc, units: ProjectionUnit[]): ProjectedPayload[] {
  const docId = doc.payload.docId
  check(typeof docId === 'string' && docId.trim(), `${base.path}: no docId (the document is not in the registry)`)
  check(typeof doc.payload.status === 'string' && doc.payload.status.trim(), `${docId}: no status`)
  check(units.length > 0, `${docId}: 0 units (a document with no unit is a build failure, gap E6)`)
  const docPart = documentPayload(doc)
  const build = base.build ?? {}
  return units.map((u) => {
    check(typeof u.text === 'string' && normaliseText(u.text), `${docId} unit ${u.chunkIndex}: empty text`)
    check(typeof u.lang === 'string' && u.lang.trim(), `${docId} unit ${u.chunkIndex}: no lang`)
    const payload: Record<string, unknown> = {
      organizationId: base.organizationId, server: base.server, path: base.path, fileName: base.fileName,
      chunkIndex: u.chunkIndex, text: u.text,
      ...Object.fromEntries(BUILD_KEYS.map((k) => [k, build[k] ?? null])),
      ...docPart,
      page: u.page, pageEnd: u.pageEnd, clausePath: u.clausePath, kind: u.kind, tableId: u.tableId, parentId: u.parentId,
      rowIndex: u.rowIndex ?? null, rowText: u.rowText ?? null, lang: u.lang, script: u.script, quality: u.quality,
      textHash: textHash(u.text), contextPrefix: contextPrefix(doc, u.clausePath),
    }
    return Object.fromEntries(PROJECTION_KEYS.map((k) => [k, payload[k] ?? null])) as ProjectedPayload
  })
}
