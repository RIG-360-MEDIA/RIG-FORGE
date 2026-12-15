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
export const V2_DOCUMENT_KEYS = ['workId', 'validFrom', 'validTo', 'instrumentKind', 'copyClusterId', 'docIds', 'states'] as const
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
  }
}

const short = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`)

/** "[title | state | kind | year | clause > path]" from approved fields and the clause path only. */
export function contextPrefix(doc: ProjectionDoc, clausePath: string[]): string {
  const a = doc.approved
  const title = a.titleEn?.trim() || a.title?.trim() || null
  const parts = [
    title ? short(title, 70) : null,
    a.jurisdictionState?.trim() || null,
    a.instrumentKind?.trim() || null,
    a.year ? String(a.year) : null,
    clausePath.length ? clausePath.slice(-3).map((c) => short(c.trim(), 50)).join(' > ') : null,
  ].filter((x): x is string => !!x)
  return parts.length ? `[${parts.join(' | ')}]` : ''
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
