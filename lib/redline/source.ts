/**
 * Document text for the redline (feature 5): every index passage of a
 * registry document, in order, joined without the overlap. Reads through
 * lib/rag/qdrant listDocumentPassages, so identity numbers are masked the same
 * way as in answers.
 */
import { prisma } from '@/lib/db'
import { BYLAWS_COLLECTION, COLLECTION, listDocumentPassages } from '@/lib/rag/qdrant'
import { getOrgId } from '@/lib/tenant-context'

import { joinPassages } from './diff'

/** Passages read per document. Large codes run to a few thousand passages. */
export const MAX_PASSAGES = 6000

export interface RedlineDoc {
  id: string
  fileName: string
  title: string | null
  status: string
  docType: string
  year: number | null
  jurisdictionState: string | null
  familyId: string | null
  supersedesId: string | null
  amendsId: string | null
  server: string
  path: string
  collection: string
}

const DOC_SELECT = { id: true, fileName: true, title: true, status: true, docType: true, year: true, jurisdictionState: true, familyId: true, supersedesId: true, amendsId: true, server: true, path: true, collection: true } as const

export async function findDoc(id: string): Promise<RedlineDoc | null> {
  return prisma.ragDocument.findFirst({ where: { id }, select: DOC_SELECT })
}

/** Other documents of the same family: drafts, editions, amendments. */
export async function familyOf(doc: RedlineDoc): Promise<RedlineDoc[]> {
  if (!doc.familyId) return []
  return prisma.ragDocument.findMany({ where: { familyId: doc.familyId, id: { not: doc.id } }, select: DOC_SELECT, orderBy: [{ year: 'asc' }, { fileName: 'asc' }] })
}

/** The registry stores the logical collection ('bylaws' | 'nas'); the index has its own names. */
export function indexCollection(registryCollection: string): string {
  return registryCollection === 'nas' ? COLLECTION : BYLAWS_COLLECTION
}

export async function documentText(doc: RedlineDoc): Promise<{ text: string; passages: number }> {
  const rows = await listDocumentPassages(getOrgId(), indexCollection(doc.collection), doc.path, MAX_PASSAGES)
  return { text: joinPassages(rows.map((r) => r.text)), passages: rows.length }
}

/**
 * Which side is older: a draft before its notified text; otherwise by year,
 * then by the supersedes link. Returns [older, newer].
 */
export function orderPair(a: RedlineDoc, b: RedlineDoc): [RedlineDoc, RedlineDoc] {
  if (a.status === 'draft' && b.status !== 'draft') return [a, b]
  if (b.status === 'draft' && a.status !== 'draft') return [b, a]
  if (b.supersedesId === a.id) return [a, b]
  if (a.supersedesId === b.id) return [b, a]
  if (a.year !== null && b.year !== null && a.year !== b.year) return a.year < b.year ? [a, b] : [b, a]
  return [a, b]
}
