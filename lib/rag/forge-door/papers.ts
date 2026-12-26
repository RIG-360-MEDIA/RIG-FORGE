/** The papers of the new library as the document list and "Compare versions" know them. */
import type { NextResponse } from 'next/server'

import { errorResponse, successResponse } from '@/lib/api-helpers'
import { joinPassages, compactSame, redline } from '@/lib/redline/diff'
import { orderPair, type RedlineDoc } from '@/lib/redline/source'

import { openDoor, type Door, type DoorTrouble } from './client'
import type { DoorAccess } from './config'
import { LIBRARY_AWAY, rightLibrary, troubleResponse } from './library'
import type { Paper } from './library-reply'
import { readerFor, type DoorReader } from './readers'

const COUNTRY = 'India'
const PAGES_AT_ONCE = 40 // the door gives no more in one call
const CALLS_AT_ONCE = 3
const MOST_VERSIONS = 40
/** Share of the title words two papers must have in common to be shown as versions of one rule. */
const ALIKE = 0.5

export const isCountry = (p: Paper): boolean => p.state === COUNTRY
const yearOf = (p: Paper): number | null => (p.dated ? Number(p.dated.slice(0, 4)) : null)

/** A paper stands once for each place it is a rule of, so both are in its name. */
export const paperId = (p: Pick<Paper, 'paper' | 'place'>): string => `law-${p.paper}-${p.place}`
export function idOf(text: string): { paper: number; place: number } | null {
  const m = /^law-(\d{1,12})-(\d{1,12})$/.exec(text)
  return m ? { paper: Number(m[1]), place: Number(m[2]) } : null
}

/** The title of the paper that replaced it, as the library words it: "replaced by: <title>; ...". */
const replacedBy = (p: Paper): string | null => (p.code === 'replaced' ? /^replaced by: ([^;]+)/i.exec(p.standing)?.[1]?.trim() || null : null)

/** For the list of the Bylaws and Central tabs, newest first. */
export function documentsFrom(papers: readonly Paper[]) {
  return papers.map((p) => ({
    id: paperId(p), path: paperId(p), fileName: p.of_place && !p.title.includes(p.of_place) ? `${p.title} (${p.of_place})` : p.title,
    date: p.dated?.slice(0, 10) ?? null, year: yearOf(p), dateSource: null, estimated: false,
    status: p.code, superseded: p.code === 'replaced' || p.code === 'stopped', supersededBy: replacedBy(p), amendedBy: [], latest: p.code === 'latest',
    ...(p.code !== 'latest' && p.standing ? { note: p.standing } : {}),
  })).sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.fileName.localeCompare(b.fileName))
}

const STATUS: Record<string, string> = { draft: 'draft', replaced: 'superseded', stopped: 'superseded' }

function docsFrom(papers: readonly Paper[]): RedlineDoc[] {
  const old = new Map(papers.flatMap((p) => { const by = replacedBy(p); return by ? [[by, paperId(p)] as const] : [] }))
  return papers.map((p) => ({
    id: paperId(p), fileName: p.title, title: p.title, status: STATUS[p.code] ?? 'notified', docType: p.role, year: yearOf(p), jurisdictionState: p.state,
    familyId: null, supersedesId: old.get(p.title) ?? null, amendsId: null, server: '', path: paperId(p), collection: 'bylaws',
  }))
}

const wordsOf = (title: string): Set<string> => new Set(title.toLowerCase().match(/\p{L}{3,}/gu) ?? [])
function alike(a: string, b: string): number {
  const [x, y] = [wordsOf(a), wordsOf(b)]
  const both = [...x].filter((w) => y.has(w)).length
  return both === 0 ? 0 : both / (x.size + y.size - both)
}

/** Other versions: a paper that replaced it or that it replaced, then papers of the same place with nearly the same name. */
export function versionsOf(doc: RedlineDoc, all: readonly RedlineDoc[]): RedlineDoc[] {
  const tied = (d: RedlineDoc) => d.supersedesId === doc.id || doc.supersedesId === d.id
  return all.filter((d) => d.id !== doc.id)
    .map((d) => ({ d, near: tied(d) ? 2 : alike(doc.fileName, d.fileName) }))
    .filter(({ near }) => near >= ALIKE)
    .sort((a, b) => b.near - a.near || (b.d.year ?? 0) - (a.d.year ?? 0))
    .slice(0, MOST_VERSIONS).map(({ d }) => d)
}

type Shelf = { docs: RedlineDoc[]; papers: Paper[] }

async function shelfOf(door: Door, access: DoorAccess, readers: DoorReader[], place: number): Promise<Shelf | NextResponse> {
  const got = await door.papers(readers, { number: place })
  if (got.kind === 'missing') return errorResponse('Document not found', 404)
  if (got.kind !== 'got') return troubleResponse('redline', got)
  return rightLibrary('redline', got.library, access) ? { docs: docsFrom(got.papers), papers: got.papers } : errorResponse(LIBRARY_AWAY, 503)
}

export async function familyScreen(access: DoorAccess, userId: string, id: string): Promise<NextResponse> {
  const asked = idOf(id)
  if (!asked) return errorResponse('Document not found', 404)
  const shelf = await shelfOf(openDoor(access), access, [readerFor({ id: userId })], asked.place)
  if (!('docs' in shelf)) return shelf
  const doc = shelf.docs.find((d) => d.id === id)
  return doc ? successResponse({ document: doc, family: versionsOf(doc, shelf.docs) }) : errorResponse('Document not found', 404)
}

/** cut: a page held more than the door gives at once, so some of its text is missing here. */
interface Text { text: string; passages: number; cut: boolean }

/** The whole text of a paper, read some pages at a time, a few calls side by side. */
async function textOf(door: Door, readers: DoorReader[], p: Paper): Promise<Text | DoorTrouble> {
  const starts = Array.from({ length: Math.max(1, Math.ceil((p.last - p.first + 1) / PAGES_AT_ONCE)) }, (_, i) => p.first + i * PAGES_AT_ONCE)
  const seen = new Set<number>()
  const bodies: string[] = []
  let cut = false
  for (let i = 0; i < starts.length; i += CALLS_AT_ONCE) {
    const got = await Promise.all(starts.slice(i, i + CALLS_AT_ONCE).map((first) =>
      door.paper({ readers, paper: p.paper, place: p.place, first, last: Math.min(p.last, first + PAGES_AT_ONCE - 1) })))
    for (const one of got) {
      if (one.kind === 'missing') return { kind: 'failed', code: 404 }
      if (one.kind !== 'got') return one
      cut ||= one.cut
      for (const passage of one.passages) {
        if (typeof passage.piece !== 'number' || seen.has(passage.piece)) continue // a passage over two pages comes twice
        seen.add(passage.piece)
        bodies.push(passage.body)
      }
    }
  }
  return { text: joinPassages(bodies), passages: bodies.length, cut }
}

export async function redlineScreen(access: DoorAccess, userId: string, a: string, b: string): Promise<NextResponse> {
  const [ia, ib] = [idOf(a), idOf(b)]
  if (!ia || !ib) return errorResponse('Document not found', 404)
  const [door, readers] = [openDoor(access), [readerFor({ id: userId })]]
  const sa = await shelfOf(door, access, readers, ia.place)
  if (!('docs' in sa)) return sa
  const sb = ib.place === ia.place ? sa : await shelfOf(door, access, readers, ib.place)
  if (!('docs' in sb)) return sb
  const [da, db] = [sa.docs.find((d) => d.id === a), sb.docs.find((d) => d.id === b)]
  if (!da || !db) return errorResponse('Document not found', 404)
  const [older, newer] = orderPair(da, db)
  const papers = new Map([...sa.papers, ...sb.papers].map((p) => [paperId(p), p]))
  const ta = await textOf(door, readers, papers.get(older.id)!)
  if ('kind' in ta) return troubleResponse('redline', ta)
  const tb = await textOf(door, readers, papers.get(newer.id)!)
  if ('kind' in tb) return troubleResponse('redline', tb)
  if (!ta.text || !tb.text) return errorResponse(`${!ta.text ? older.fileName : newer.fileName} has no text in the library yet`, 409)
  const r = redline(ta.text, tb.text)
  return successResponse({ older, newer, passages: [ta.passages, tb.passages], ...(ta.cut || tb.cut ? { incomplete: true } : {}), ...r, segments: compactSame(r.segments, 2, r.rewritten) })
}
