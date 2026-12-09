/**
 * Store for the bylaws source watcher (steps 1-4): source checks, the review
 * queue (RagDocument rows with server "watch", reviewStatus "proposed"), what
 * an approval does to the older version, and promotion of an approved file
 * to the NAS (after which the normal bylaws indexing picks it up).
 *
 * Invariants:
 *   - A watched file is a proposal until a person accepts it in the registry
 *     review screen (I-5). Nothing here approves anything.
 *   - An older version changes (superseded / amended) only when the new one
 *     is accepted (applyApprovedWatchLink, inside the accept transaction).
 *   - The page text is data: kept to the first pages, masked, never shown as
 *     instructions; the registry stores the proposal and its evidence only.
 */
import { randomUUID } from 'node:crypto'

import { type Prisma } from '@prisma/client'

import { prisma } from '@/lib/db'
import { maskSensitive } from '@/lib/privacy/sensitive'

import { type SourceCheck, stateCheckedAt } from './freshness'
import { type RegistryCandidate, type WatchItem, type WatchProposal, proposeFromWatch } from './watch'

export const WATCH_SERVER = 'watch'
const COLLECTION = 'bylaws'
const MAX_TEXT = 20_000

/** One source check as the box reports it. */
export interface CheckReport {
  sourceId: string
  state: string
  authority: string | null
  listingUrl: string
  checkedAt: string
  ok: boolean
  error: string | null
  linkCount: number | null
  newItems: number
}

const SOURCE_ID = /^[a-z0-9][a-z0-9-]{1,60}$/
const SHA = /^[0-9a-f]{64}$/
const isHttpUrl = (u: unknown): u is string => {
  if (typeof u !== 'string' || u.length > 2000) return false
  try { const p = new URL(u); return p.protocol === 'https:' || p.protocol === 'http:' } catch { return false }
}
const text = (v: unknown, max: number): string | null => (typeof v === 'string' ? v.slice(0, max) : null)
const validIso = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v))

/** Check a report from the box; null when it is not one. */
export function parseCheck(raw: unknown): CheckReport | null {
  const r = raw as Record<string, unknown> | null
  if (!r || typeof r !== 'object') return null
  if (typeof r.sourceId !== 'string' || !SOURCE_ID.test(r.sourceId)) return null
  if (typeof r.state !== 'string' || r.state.length > 60 || !isHttpUrl(r.listingUrl) || !validIso(r.checkedAt) || typeof r.ok !== 'boolean') return null
  const n = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) < 1e6 ? (v as number) : null)
  return {
    sourceId: r.sourceId, state: r.state, authority: text(r.authority, 100), listingUrl: r.listingUrl, checkedAt: r.checkedAt, ok: r.ok,
    error: r.ok ? null : text(r.error, 300) ?? 'unknown error', linkCount: n(r.linkCount), newItems: n(r.newItems) ?? 0,
  }
}

/** Check a queued file from the box; null when it is not one. */
export function parseItem(raw: unknown): WatchItem | null {
  const r = raw as Record<string, unknown> | null
  if (!r || typeof r !== 'object') return null
  if (typeof r.sourceId !== 'string' || !SOURCE_ID.test(r.sourceId)) return null
  if (typeof r.sha256 !== 'string' || !SHA.test(r.sha256)) return null
  if (!isHttpUrl(r.url) || !isHttpUrl(r.listingUrl) || !validIso(r.foundAt)) return null
  if (typeof r.state !== 'string' || r.state.length > 60 || typeof r.fileName !== 'string' || !r.fileName.trim()) return null
  return {
    sourceId: r.sourceId, state: r.state, authority: text(r.authority, 100), url: r.url, listingUrl: r.listingUrl,
    anchorText: text(r.anchorText, 500) ?? '', sha256: r.sha256, fileName: r.fileName.slice(0, 200), foundAt: r.foundAt,
    text: text(r.text, MAX_TEXT) ?? '', previousSha256: typeof r.previousSha256 === 'string' && SHA.test(r.previousSha256) ? r.previousSha256 : null,
    listedDate: typeof r.listedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.listedDate) && !Number.isNaN(Date.parse(r.listedDate)) ? r.listedDate : null,
  }
}

/** Record the box's checks: failures counted, the best link count kept. */
export async function recordChecks(reports: CheckReport[]): Promise<number> {
  let n = 0
  for (const r of reports) {
    const at = new Date(r.checkedAt)
    const prev = await prisma.bylawsSourceCheck.findFirst({ where: { sourceId: r.sourceId } })
    const data = r.ok
      ? { lastCheckedAt: at, lastOkAt: at, consecutiveFailures: 0, lastError: null, linkCount: r.linkCount, maxLinkCount: Math.max(prev?.maxLinkCount ?? 0, r.linkCount ?? 0), newItems: r.newItems }
      : { lastCheckedAt: at, consecutiveFailures: (prev?.consecutiveFailures ?? 0) + 1, lastError: r.error, newItems: 0 }
    const meta = { state: r.state, authority: r.authority, listingUrl: r.listingUrl }
    if (prev) await prisma.bylawsSourceCheck.update({ where: { id: prev.id }, data: { ...meta, ...data } })
    else await prisma.bylawsSourceCheck.create({ data: { id: randomUUID(), sourceId: r.sourceId, ...meta, ...data } as Prisma.BylawsSourceCheckUncheckedCreateInput })
    n++
  }
  return n
}

export async function listChecks(): Promise<SourceCheck[]> {
  const rows = await prisma.bylawsSourceCheck.findMany({ orderBy: [{ state: 'asc' }, { sourceId: 'asc' }] })
  return rows.map((r) => ({ sourceId: r.sourceId, state: r.state, lastCheckedAt: r.lastCheckedAt, lastOkAt: r.lastOkAt, consecutiveFailures: r.consecutiveFailures, lastError: r.lastError, linkCount: r.linkCount, maxLinkCount: r.maxLinkCount }))
}

/**
 * When the library was last checked for a state. `table` false: the
 * source-check table is not in this database yet (an answer then says
 * nothing about freshness). `at` null: no good check of that state's sources.
 */
export async function lastCheckedFor(state: string): Promise<{ table: boolean; at: Date | null }> {
  try {
    const rows = await prisma.bylawsSourceCheck.findMany({ where: { state }, select: { sourceId: true, state: true, lastOkAt: true } })
    return { table: true, at: stateCheckedAt(rows.map((r) => ({ ...r, lastCheckedAt: null, consecutiveFailures: 0, lastError: null, linkCount: null, maxLinkCount: null })), state) }
  } catch (e) {
    const code = (e as { code?: string }).code
    if (code === 'P2021' || code === 'P2022') return { table: false, at: null }
    throw e
  }
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null)

async function candidatesFor(state: string): Promise<RegistryCandidate[]> {
  const rows = await prisma.ragDocument.findMany({
    where: { collection: COLLECTION, reviewStatus: 'approved', ...(state ? { jurisdictionState: state } : {}) },
    select: { id: true, fileName: true, title: true, jurisdictionState: true, authority: true, docType: true, status: true, notificationNo: true, effectiveFrom: true, year: true, dateSource: true },
  })
  return rows.map((r) => ({ ...r, effectiveFrom: iso(r.effectiveFrom) }))
}

export type QueueOutcome =
  | { sha256: string; queued: true; id: string; link: WatchProposal['link'] }
  | { sha256: string; queued: false; reason: 'in_library' | 'already_queued' }

/** Turn quarantined files into registry proposals for review. */
export async function queueItems(items: WatchItem[]): Promise<QueueOutcome[]> {
  const out: QueueOutcome[] = []
  const byState = new Map<string, RegistryCandidate[]>()
  for (const item of items) {
    const inLibrary = await prisma.ragDocument.findFirst({ where: { collection: COLLECTION, sha256: item.sha256 }, select: { id: true, server: true } })
    if (inLibrary) { out.push({ sha256: item.sha256, queued: false, reason: inLibrary.server === WATCH_SERVER ? 'already_queued' : 'in_library' }); continue }
    if (!byState.has(item.state)) byState.set(item.state, await candidatesFor(item.state))
    const masked = { ...item, text: maskSensitive(item.text).text, anchorText: maskSensitive(item.anchorText).text }
    const p = proposeFromWatch(masked, byState.get(item.state)!)
    const id = randomUUID()
    const evidence = {
      ...p.evidence,
      watch: {
        sourceId: item.sourceId, url: item.url, listingUrl: item.listingUrl, anchorText: masked.anchorText.slice(0, 300), foundAt: item.foundAt,
        cited: p.cited.slice(0, 10), link: p.link, noLinkReason: p.noLinkReason, previousSha256: item.previousSha256 ?? null,
        // The first lines only, to help the reviewer; the PDF stays in quarantine on the box.
        titlePage: masked.text.slice(0, 1500),
      },
    }
    await prisma.ragDocument.create({
      data: {
        id, collection: COLLECTION, server: WATCH_SERVER, path: p.path, fileName: p.fileName, sha256: item.sha256, title: p.title,
        jurisdictionState: p.jurisdictionState, authority: p.authority, docType: p.docType, status: p.status,
        notificationNo: p.notificationNo, gazetteDate: p.gazetteDate ? new Date(`${p.gazetteDate}T00:00:00Z`) : null,
        effectiveFrom: p.effectiveFrom ? new Date(`${p.effectiveFrom}T00:00:00Z`) : null, year: p.year, dateSource: p.dateSource,
        supersedesId: p.link?.kind === 'supersedes' ? p.link.targetId : null, amendsId: p.link?.kind === 'amends' ? p.link.targetId : null,
        sourceUrl: item.url, downloadedAt: new Date(item.foundAt), publishedOn: item.listedDate ? new Date(`${item.listedDate}T00:00:00Z`) : null, languages: p.languages, evidence: evidence as Prisma.InputJsonValue,
        reviewStatus: 'proposed',
      } as Prisma.RagDocumentUncheckedCreateInput,
    })
    await prisma.ragDocumentHistory.create({
      data: { id: randomUUID(), documentId: id, changedBy: 'watcher', change: { created: [null, { docType: p.docType, status: p.status, effectiveFrom: p.effectiveFrom, link: p.link }] } as Prisma.InputJsonValue, reason: `found on ${item.sourceId}: machine proposal for review` },
    })
    out.push({ sha256: item.sha256, queued: true, id, link: p.link })
  }
  return out
}

/** The accept transaction's client (only what this needs). */
type Tx = { ragDocument: Pick<typeof prisma.ragDocument, 'findFirst' | 'update'>; ragDocumentHistory: Pick<typeof prisma.ragDocumentHistory, 'create'> }

/**
 * Inside the accept transaction of a watcher row: the older version it
 * supersedes becomes "superseded", the one it amends "amended" (or keeps its
 * status with a note where the versions SQL is not in). One history row on
 * the older version names the approved row and who approved it.
 */
export async function applyApprovedWatchLink(tx: Tx, row: { id: string; server: string; fileName: string; supersedesId?: string | null; amendsId?: string | null; effectiveFrom?: Date | null }, userId: string, versioned: boolean): Promise<string | null> {
  if (row.server !== WATCH_SERVER) return null
  const targetId = row.supersedesId ?? row.amendsId ?? null
  if (!targetId) return null
  const kind = row.supersedesId ? 'superseded' : 'amended'
  const target = await tx.ragDocument.findFirst({ where: { id: targetId }, select: { id: true, status: true, version: true, effectiveTo: true } })
  if (!target) return null
  const newStatus = kind === 'superseded' ? 'superseded' : versioned ? 'amended' : target.status
  // An amended edition stays in force; a superseded one ends the day before the new one starts.
  const endDay = kind === 'superseded' && row.effectiveFrom && !target.effectiveTo ? new Date(row.effectiveFrom.getTime() - 86_400_000) : null
  const change: Record<string, [unknown, unknown]> = {}
  if (newStatus !== target.status) change.status = [target.status, newStatus]
  if (endDay) change.effectiveTo = [null, iso(endDay)]
  if (!Object.keys(change).length) return null
  await tx.ragDocument.update({ where: { id: target.id }, data: { status: newStatus, ...(endDay ? { effectiveTo: endDay } : {}), version: { increment: 1 } } })
  await tx.ragDocumentHistory.create({
    data: { id: randomUUID(), documentId: target.id, changedBy: userId, change: change as Prisma.InputJsonValue, reason: `${kind} by ${row.fileName} (${row.id}), approved in registry review` },
  })
  return target.id
}

/** Where an approved file goes on the NAS: the state's own bylaws folder, subfolder official-updates. */
export async function nasTargetFor(state: string): Promise<{ server: string; folder: string } | null> {
  const rows = await prisma.ragDocument.findMany({ where: { collection: COLLECTION, jurisdictionState: state || null, NOT: { server: WATCH_SERVER } }, select: { server: true, path: true }, take: 500 })
  const counts = new Map<string, number>()
  for (const r of rows) {
    const m = /^(\/[^/]+\/bye laws\/[^/]+)\//i.exec(r.path)
    if (m) counts.set(`${r.server}\u0000${m[1]}`, (counts.get(`${r.server}\u0000${m[1]}`) ?? 0) + 1)
  }
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]
  if (!best) return null
  const [server, folder] = best[0].split('\u0000') as [string, string]
  return { server, folder: `${folder}/official-updates` }
}

/** Approved watcher rows still waiting to be copied to the NAS. */
export async function approvedToPromote(): Promise<Array<{ id: string; sha256: string | null; fileName: string; state: string | null; target: { server: string; folder: string } | null }>> {
  const rows = await prisma.ragDocument.findMany({ where: { collection: COLLECTION, server: WATCH_SERVER, reviewStatus: 'approved' }, select: { id: true, sha256: true, fileName: true, jurisdictionState: true } })
  const out = []
  for (const r of rows) out.push({ id: r.id, sha256: r.sha256, fileName: r.fileName, state: r.jurisdictionState, target: await nasTargetFor(r.jurisdictionState ?? '') })
  return out
}

/** The box copied the file to the NAS: the row now names that file, so indexing finds it approved. */
export async function markPromoted(id: string, server: string, path: string): Promise<boolean> {
  if (!server || server === WATCH_SERVER || !path.startsWith('/') || path.length > 1000 || path.includes('..')) return false
  return prisma.$transaction(async (tx) => {
    const row = await tx.ragDocument.findFirst({ where: { id, server: WATCH_SERVER, reviewStatus: 'approved' }, select: { id: true, path: true, evidence: true } })
    if (!row) return false
    const evidence = { ...((row.evidence as Record<string, unknown> | null) ?? {}), promoted: { at: new Date().toISOString(), from: row.path } }
    await tx.ragDocument.update({ where: { id }, data: { server, path, fileName: path.split('/').pop()!, evidence: evidence as Prisma.InputJsonValue, version: { increment: 1 } } })
    await tx.ragDocumentHistory.create({ data: { id: randomUUID(), documentId: id, changedBy: 'watcher', change: { server: [WATCH_SERVER, server], path: [row.path, path] } as Prisma.InputJsonValue, reason: 'approved file copied from quarantine to the NAS for indexing' } })
    return true
  })
}
