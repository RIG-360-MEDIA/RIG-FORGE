/**
 * Real dates at ingest (client brief step 1; gap B7): when a bylaws file is
 * indexed, its registry row gets the date its title page prints
 * (lib/registry/dates.ts), with where the date came from. A new file gets a
 * machine proposal (lib/registry/propose.ts) to review; a row still in
 * review gets the new date; a row a person approved, or a date a person set
 * (dateSource manual), is never changed. One history row per change.
 *
 * Best effort: indexing never fails because of this. Where the registry
 * tables are not there yet (production before its SQL), it says so once.
 */
import { prisma } from '@/lib/db'
import { maskSensitive } from '@/lib/privacy/sensitive'

import { documentDate } from './dates'
import { proposeRegistryEntry } from './propose'

let warnedMissing = false

const iso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null)
const asDate = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`) : null)

export async function recordIngestDate(organizationId: string, server: string, path: string, titlePage: string, collection = 'bylaws'): Promise<void> {
  try {
    const page = maskSensitive(titlePage).text
    const d = documentDate(path, page)
    const dates = { effectiveFrom: asDate(d.effectiveFrom), gazetteDate: asDate(d.gazetteDate), notificationNo: d.notificationNo, year: d.year, dateSource: d.dateSource }
    const key = { organizationId, collection, server, path }
    const row = await prisma.ragDocument.findUnique({
      where: { organizationId_collection_server_path: key },
      select: { id: true, reviewStatus: true, dateSource: true, effectiveFrom: true, year: true, evidence: true },
    })
    if (!row) {
      const p = proposeRegistryEntry(path, page)
      const made = await prisma.ragDocument.create({
        data: {
          ...key, fileName: p.fileName, title: p.title, jurisdictionState: p.jurisdictionState, authority: p.authority, docType: p.docType,
          status: p.status, languages: p.languages, ...dates, evidence: { ...p.evidence, date: d.evidence },
        },
        select: { id: true },
      })
      await prisma.ragDocumentHistory.create({ data: { organizationId, documentId: made.id, changedBy: 'ingest', change: { created: [null, { ...dates, docType: p.docType, status: p.status }] } as never, reason: 'indexed: machine proposal with the title-page date' } })
      return
    }
    if (row.reviewStatus !== 'proposed' || row.dateSource === 'manual') return
    if (iso(row.effectiveFrom) === d.effectiveFrom && row.year === d.year && row.dateSource === d.dateSource) return
    await prisma.ragDocument.update({
      where: { id: row.id },
      data: { ...dates, evidence: { ...((row.evidence as Record<string, unknown> | null) ?? {}), date: d.evidence }, version: { increment: 1 } },
    })
    await prisma.ragDocumentHistory.create({
      data: { organizationId, documentId: row.id, changedBy: 'ingest', change: { effectiveFrom: [iso(row.effectiveFrom), d.effectiveFrom], year: [row.year, d.year], dateSource: [row.dateSource, d.dateSource] } as never, reason: 're-indexed: title-page date' },
    })
  } catch (e) {
    const code = (e as { code?: string }).code
    if (code === 'P2021' || code === 'P2022') {
      if (!warnedMissing) console.warn('[registry] tables not in this database yet; document dates are not recorded at ingest')
      warnedMissing = true
      return
    }
    console.warn('[registry] document date not recorded at ingest:', (e as Error).message.slice(0, 200))
  }
}
