/** The Bylaws and Central tabs on the new library: states, papers, passages and the written answer. */
import type { NextResponse } from 'next/server'

import { errorResponse, successResponse } from '@/lib/api-helpers'
import { logRagQuery, type QueryOutcome } from '@/lib/rag/query-log'
import { getOrgId } from '@/lib/tenant-context'

import { NOT_WORKING } from './chat'
import { openDoor, type PlaceAsked } from './client'
import type { DoorAccess } from './config'
import { formatReply, proofsOf } from './format'
import { LIBRARY_AWAY, libraryTrouble, notHeld, rightLibrary, troubleResponse, troubleWords, TABLE_NOTE } from './library'
import type { Passage } from './library-reply'
import { pageLink } from './pages'
import { documentsFrom, isCountry } from './papers'
import { readerFor } from './readers'
import type { DoorReply } from './reply'
import { askAndWait } from './wait'

const NO_SUCH_STATE = 'No bylaws are indexed for that state'
const MATCHES = 12
/** A silent line may be cut on the way: say something at least this often. */
const ALIVE_MS = 15_000

export interface TabAsk { state?: string; central?: boolean }
const placeOf = (ask: TabAsk): PlaceAsked | undefined => ask.central ? { country: true } : ask.state ? { name: ask.state } : undefined

export async function statesScreen(access: DoorAccess, userId: string): Promise<NextResponse> {
  const got = await openDoor(access).states([readerFor({ id: userId })])
  if (got.kind !== 'states') return troubleResponse('bylaws/states', got)
  const held = got.states.filter((s) => s.papers > 0)
  if (held.length === 0 || (got.library && !rightLibrary('bylaws/states', got.library, access))) return errorResponse(LIBRARY_AWAY, 503)
  return successResponse({ states: got.states.map((s) => s.name), withBylaws: held.map((s) => s.name) })
}

export async function documentsScreen(access: DoorAccess, userId: string, ask: TabAsk & { statesOnly?: boolean }): Promise<NextResponse> {
  const got = await openDoor(access).papers([readerFor({ id: userId })], placeOf(ask))
  if (got.kind === 'missing') return errorResponse('Unknown state', 400)
  if (got.kind !== 'got') return troubleResponse('bylaws/documents', got)
  if (!rightLibrary('bylaws/documents', got.library, access)) return errorResponse(LIBRARY_AWAY, 503)
  return successResponse({ documents: documentsFrom(ask.statesOnly ? got.papers.filter((p) => !isCountry(p)) : got.papers) })
}

function noteOf(p: Passage): { note?: string } {
  const note = [p.changed && p.standing ? `${p.standing}; a later paper changes it or may change it` : p.standing, TABLE_NOTE[p.table]].filter(Boolean).join('. ')
  return note ? { note } : {}
}

/** A passage as the Bylaws tab shows one. No score: the order is the engine's. */
function matchOf(p: Passage) {
  return {
    server: '', path: p.paper, fileName: p.paper, excerpt: `${p.heading ? `${p.heading}\n` : ''}${p.body}`,
    stateName: p.only_in ? `${p.place} (only in ${p.only_in})` : p.place,
    ...(typeof p.piece === 'number' ? { pageUrl: pageLink({ origin: 'law', piece: p.piece, page: p.page }) } : {}),
    ...(p.page ? { page: p.page } : {}), ...(p.clause ? { section: p.clause } : {}),
    ...(p.dated ? { docDate: p.dated.slice(0, 10), year: Number(p.dated.slice(0, 4)) } : {}),
    ...(p.code === 'replaced' || p.code === 'stopped' ? { superseded: true } : {}),
    ...noteOf(p),
  }
}

type Matches = { requirement: null; allMatched: true; held: boolean; matches: ReturnType<typeof matchOf>[] }

async function matchesFor(access: DoorAccess, userId: string, query: string, ask: TabAsk, howMany: number): Promise<Matches | NextResponse> {
  const place = placeOf(ask)
  const got = await openDoor(access).search({ readers: [readerFor({ id: userId })], question: query, how_many: howMany, ...(place ? { place } : {}) })
  if (got.kind === 'missing') return errorResponse(NO_SUCH_STATE, 400)
  if (got.kind !== 'got') return troubleResponse('bylaws search', got)
  if (!rightLibrary('bylaws search', got.library, access)) return errorResponse(LIBRARY_AWAY, 503)
  return { requirement: null, allMatched: true, held: got.held, matches: got.passages.map(matchOf) }
}

export async function searchScreen(access: DoorAccess, userId: string, query: string, howMany: number): Promise<NextResponse> {
  const found = await matchesFor(access, userId, query, {}, howMany)
  return 'matches' in found ? successResponse({ query, ...found }) : found
}

type Write = (frame: Record<string, unknown>) => void

/** The pages behind an answer, for the list under it. */
const sourcesOf = (reply: DoorReply) => proofsOf(reply).map(({ source: s, words }, i) => ({
  n: i + 1, fileName: `${s.paper}${s.page ? `, page ${s.page}` : ''}`, path: s.paper, quote: words.join('\n'), pdfUrl: pageLink(s),
  ...(s.clause ? { section: s.clause } : {}), ...(s.dated ? { year: Number(s.dated.slice(0, 4)) } : {}),
}))

const TEXT_ONLY = /\n\n\*\*Sources\*\*\n[\s\S]*$/

interface Written { text: string; outcome: QueryOutcome; reply?: DoorReply }

/** What the person reads for this end of the question. Never "not found" when nobody could look. */
function wordsFor(got: Awaited<ReturnType<typeof askAndWait>>, access: DoorAccess): Written {
  if (got.kind === 'broken') return { text: NOT_WORKING, outcome: 'unavailable' }
  if (got.kind !== 'done') return { text: troubleWords('bylaws/answer', got), outcome: 'unavailable' }
  const { reply } = got
  const askedBack = reply.status === 'ask' && reply.answer === null && reply.parts.length === 0
  const wrong = askedBack ? null : libraryTrouble(reply.library, access.library)
  if (wrong) {
    console.warn(`[forge-door] bylaws/answer: ${wrong}`)
    return { text: LIBRARY_AWAY, outcome: 'unavailable' }
  }
  if (reply.status === 'no_model') return { text: NOT_WORKING, outcome: 'unavailable' }
  const missing = reply.held ? '' : notHeld(reply.place?.name)
  if (missing && reply.parts.length === 0) return { text: missing, outcome: 'not_found' }
  const shown = missing ? { ...reply, warnings: [missing, ...reply.warnings] } : reply
  return {
    text: formatReply(shown).replace(TEXT_ONLY, ''),
    outcome: reply.status === 'not_found' ? 'not_found' : reply.status === 'ask' ? 'clarify' : 'answered',
    reply: shown,
  }
}

/** Says what the engine is doing now, when that changes and often enough to keep the line open. */
function statusLine(write: Write): (steps: string[]) => void {
  let [last, at] = ['', 0]
  return (steps) => {
    const now = steps.at(-1) ?? 'Reading the rules…'
    if (now === last && Date.now() - at < ALIVE_MS) return
    ;[last, at] = [now, Date.now()]
    write({ type: 'status', text: now })
  }
}

async function writeAnswer(access: DoorAccess, userId: string, query: string, ask: TabAsk, write: Write): Promise<void> {
  const startedAt = Date.now()
  const place = placeOf(ask)
  const got = await askAndWait(
    openDoor(access),
    { readers: [readerFor({ id: userId })], question: query, before: [], rules_only: true, ...(place ? { place } : {}) },
    { onSteps: statusLine(write) },
  )
  const { text, outcome, reply } = wordsFor(got, access)
  if (outcome === 'not_found') write({ type: 'notfound' })
  write({ type: 'text', delta: text })
  const sources = reply ? sourcesOf(reply) : []
  if (sources.length > 0) write({ type: 'sources', sources })
  const latencyMs = Date.now() - startedAt
  const logId = logRagQuery({ organizationId: getOrgId(), userId, route: 'bylaws_tab', source: 'bylaws', question: query, outcome, cited: sources.length, provider: 'door', model: 'forge-door', latencyMs })
  // "Try again" and a question back cannot be rated.
  write({ type: 'done', provider: 'door', model: 'forge-door', queryLogId: outcome === 'answered' || outcome === 'not_found' ? logId : null })
}

/** The same lines of JSON as with the old library (app/api/nas/bylaws/answer): matches, status, text, sources, done. */
export async function answerScreen(access: DoorAccess, userId: string, query: string, ask: TabAsk, withAnswer: boolean): Promise<Response> {
  const found = await matchesFor(access, userId, query, ask, MATCHES)
  if (!('matches' in found)) {
    if (found.status === 503) logRagQuery({ organizationId: getOrgId(), userId, route: 'bylaws_tab', source: 'bylaws', question: query, outcome: 'unavailable' })
    return found
  }
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true
      // The person may close the page while the answer is written: nothing more to say then.
      const write: Write = (frame) => { if (open) try { controller.enqueue(encoder.encode(JSON.stringify(frame) + '\n')) } catch { open = false } }
      try {
        write({ type: 'matches', state: ask.state ?? null, area: ask.central ? 'central' : null, ...found })
        if (withAnswer) await writeAnswer(access, userId, query, ask, write)
        else write({ type: 'done', provider: null, model: null, queryLogId: null })
      } catch (error) {
        console.error('[POST /api/nas/bylaws/answer] stream:', error instanceof Error ? error.name : 'failed')
        write({ type: 'error', error: 'Could not write an answer. The passages above are still from the bylaws.' })
      } finally {
        try { controller.close() } catch { /* the reader is gone already */ }
      }
    },
  })
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' } })
}
