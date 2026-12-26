/**
 * Calls the door: start a question, look how far it is, open a page, say if an
 * answer was good. Never throws and never logs; every trouble comes back as
 * one of four kinds, so the caller can decide what to do.
 */
import type { ZodType } from 'zod'

import { accessHeaders } from '@/lib/nas/client'

import type { DoorAccess } from './config'
import type { DoorReader } from './readers'
import { type DoorSource, parseChanges, parseHolder, parseReply, parseState, parseStates, parseTicket, type Change, type DoorPlace, type DoorReply, type PageOrigin, type StateRow } from './reply'
import { FILES, FOUND, PAGES, PAPERS, type LibraryIs, type OfficeFile, type Paper, type Passage } from './library-reply'
import { signedHeaders } from './sign'

export type DoorFetch = (url: string, init?: RequestInit) => Promise<Response>

/** unreachable: nobody answered. refused: not let in. busy: too much to do. failed: anything else. */
export interface DoorTrouble {
  kind: 'unreachable' | 'refused' | 'busy' | 'failed'
  code?: number
}

/** A part of the engine was down while it looked. It says so itself; this must never read as "not found". */
export interface Broken { kind: 'broken' }

/** A place as the app knows it, or the rules of the whole country alone. */
export type PlaceAsked = { name: string } | { number: number } | { country: true }

export interface Spoken { question: string; answer: string }

export interface DoorQuestion {
  /** Everyone who will see the answer; the first one asks. */
  readers: DoorReader[]
  question: string
  before: Spoken[]
  place?: DoorPlace | PlaceAsked
  /** The app's permission slip for app facts (./facts/grant). The engine only hands it back. */
  grant?: string
  /** Answer only if app facts answer it; otherwise say "no_model" and the chat goes on as always. */
  app_only?: boolean
  /** Only the rules: no office files, no pictures, no app facts. */
  rules_only?: boolean
}

export interface PageAsk { readers: DoorReader[]; origin: PageOrigin; piece: number; page?: number }
export interface PictureAsk { readers: DoorReader[]; picture: number }
export interface MarkGiven { reader: DoorReader; answer: number; good: boolean; why?: string }

export type StartResult = { kind: 'started'; ticket: string } | DoorTrouble
/** lost: the door does not know this ticket (any more), for example after a restart. */
export type LookResult = { kind: 'waiting'; steps: string[]; pages?: DoorSource[] } | { kind: 'done'; reply: DoorReply } | { kind: 'lost' } | Broken | DoorTrouble
/** file: the original stays on the office drive; the app opens it there, with its own rules for folders. */
export type PageResult = { kind: 'page'; picture: ReadableStream<Uint8Array> } | { kind: 'file'; server: string; path: string; page: number | null } | { kind: 'missing' } | DoorTrouble
export interface SearchAsk { readers: DoorReader[]; question: string; place?: PlaceAsked; how_many?: number }
export interface PaperPages { readers: DoorReader[]; paper: number; place: number; first: number; last: number }
/** missing: the door does not know this place, paper or passage, or it is not open to the person. */
export type LibraryResult<T> = ({ kind: 'got' } & T) | { kind: 'missing' } | DoorTrouble
export type MarkResult = { kind: 'kept' } | DoorTrouble

export interface Door {
  start(question: DoorQuestion): Promise<StartResult>
  look(user: string, ticket: string): Promise<LookResult>
  page(ask: PageAsk): Promise<PageResult>
  picture(ask: PictureAsk): Promise<PageResult>
  mark(given: MarkGiven): Promise<MarkResult>
  /** The words on an attached picture; "" when it has none. */
  words(picture: string): Promise<{ kind: 'words'; text: string } | DoorTrouble>
  states(readers: DoorReader[]): Promise<{ kind: 'states'; states: StateRow[]; library?: LibraryIs } | DoorTrouble>
  /** Passages of the rules, without an answer. */
  search(ask: SearchAsk): Promise<LibraryResult<{ library: LibraryIs; place: string; held: boolean; passages: Passage[] }>>
  /** The papers of a state, of the country, or all of them. */
  papers(readers: DoorReader[], place?: PlaceAsked): Promise<LibraryResult<{ library: LibraryIs; place: string; papers: Paper[] }>>
  /** The words of some pages of one paper, whatever its standing. */
  paper(ask: PaperPages): Promise<LibraryResult<{ first: number; last: number; cut: boolean; passages: Passage[] }>>
  /** Passages of the firm's own files that every reader may see. */
  files(ask: SearchAsk): Promise<LibraryResult<{ files: OfficeFile[] }>>
  changed(readers: DoorReader[], pieces: number[]): Promise<{ kind: 'changes'; changes: Change[] } | DoorTrouble>
}

// Longest wait for one call. A page may have to be drawn first; the connector gives up after 90 s.
const LIMIT_MS = { start: 20_000, look: 15_000, page: 90_000, picture: 20_000, mark: 15_000, states: 20_000, changed: 30_000, words: 90_000, search: 45_000, papers: 45_000, paper: 45_000, files: 45_000 } as const
const FAILED: DoorTrouble = { kind: 'failed' }

function fileOf(raw: unknown): PageResult | null {
  const file = (raw as { file?: { server?: unknown; path?: unknown; page?: unknown } } | null)?.file
  if (!file || typeof file.server !== 'string' || !file.server || typeof file.path !== 'string' || !file.path.startsWith('/')) return null
  return { kind: 'file', server: file.server, path: file.path, page: typeof file.page === 'number' && file.page > 0 ? Math.floor(file.page) : null }
}

function troubleOf(code: number): DoorTrouble {
  // 3xx: the tunnel sends somebody without access to a login page.
  if (code === 401 || code === 403 || (code >= 300 && code < 400)) return { kind: 'refused', code }
  if (code === 429) return { kind: 'busy', code }
  // 52x and 530: the tunnel is up, the office box behind it is not.
  if ([502, 503, 504, 530].includes(code) || (code >= 520 && code < 530)) return { kind: 'unreachable', code }
  return { kind: 'failed', code }
}

async function bodyOf(res: Response): Promise<unknown> {
  try { return await res.json() } catch { return null }
}

export function openDoor(access: DoorAccess, fetchFn: DoorFetch = fetch): Door {
  async function send(what: keyof typeof LIMIT_MS, given: unknown): Promise<Response | DoorTrouble> {
    const path = `/v1/${what}`
    const body = JSON.stringify(given)
    try {
      const res = await fetchFn(`${access.base}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...accessHeaders(), ...signedHeaders(access.key, access.firm, path, body) },
        body,
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(LIMIT_MS[what]),
      })
      return res.ok ? res : troubleOf(res.status)
    } catch {
      return { kind: 'unreachable' }
    }
  }
  const isResponse = (r: Response | DoorTrouble): r is Response => !('kind' in r)

  async function ask<T extends object>(what: keyof typeof LIMIT_MS, given: unknown, shape: ZodType<T>): Promise<LibraryResult<T>> {
    const res = await send(what, given)
    if (!isResponse(res)) return res.code === 404 ? { kind: 'missing' } : res
    const parsed = shape.safeParse(await bodyOf(res))
    return parsed.success ? { ...parsed.data, kind: 'got' as const } : FAILED
  }

  return {
    async start(question) {
      const res = await send('start', question)
      if (!isResponse(res)) return res
      const ticket = parseTicket(await bodyOf(res))
      return ticket ? { kind: 'started', ticket } : FAILED
    },

    async look(user, ticket) {
      const res = await send('look', { user, ticket })
      if (!isResponse(res)) return res.code === 404 ? { kind: 'lost' } : res
      const state = parseState(await bodyOf(res))
      if (!state) return FAILED
      if (state.state === 'failed') return state.code === 'broken' ? { kind: 'broken' } : typeof state.code === 'number' ? troubleOf(state.code) : FAILED
      if (state.state !== 'done') return { kind: 'waiting', steps: state.steps, ...(state.pages.length ? { pages: state.pages } : {}) }
      const reply = parseReply(state.reply)
      return reply ? { kind: 'done', reply } : FAILED
    },

    async page(ask) {
      const res = await send('page', ask)
      if (!isResponse(res)) return res.code === 404 ? { kind: 'missing' } : res
      if (res.headers.get('content-type')?.startsWith('application/json')) return fileOf(await res.json().catch(() => null)) ?? FAILED
      if (!res.body || !res.headers.get('content-type')?.startsWith('image/png')) return FAILED
      return { kind: 'page', picture: res.body }
    },

    async picture(ask) {
      const res = await send('picture', ask)
      if (!isResponse(res)) return res.code === 404 ? { kind: 'missing' } : res
      if (!res.body || !res.headers.get('content-type')?.startsWith('image/jpeg')) return FAILED
      return { kind: 'page', picture: res.body }
    },

    async words(picture) {
      const res = await send('words', { picture })
      if (!isResponse(res)) return res
      const body = (await bodyOf(res)) as { text?: unknown } | null
      return typeof body?.text === 'string' ? { kind: 'words', text: body.text.slice(0, 3000) } : FAILED
    },

    async states(readers) {
      const res = await send('states', { readers })
      if (!isResponse(res)) return res
      const body = await bodyOf(res)
      const states = parseStates(body)
      const library = parseHolder(body)
      return states ? { kind: 'states', states, ...(library ? { library } : {}) } : FAILED
    },

    search: (given) => ask('search', given, FOUND),
    papers: (readers, place) => ask('papers', { readers, ...(place ? { place } : {}) }, PAPERS),
    paper: (given) => ask('paper', given, PAGES),
    files: (given) => ask('files', given, FILES),

    async changed(readers, pieces) {
      const res = await send('changed', { readers, pieces })
      if (!isResponse(res)) return res
      const changes = parseChanges(await bodyOf(res))
      return changes ? { kind: 'changes', changes } : FAILED
    },

    async mark(given) {
      const res = await send('mark', given)
      return isResponse(res) ? { kind: 'kept' } : res
    },
  }
}
