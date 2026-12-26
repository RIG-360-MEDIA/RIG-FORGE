/**
 * The search tools of the assistant and the coworkers, answered by the new
 * library. Same names and nearly the same shape as with the old one, so the
 * model needs no new instructions; the page behind a rule comes as a link.
 */
import type { ToolSet } from 'ai'

import type { FolderAccess } from '@/lib/nas/folder-access'
import { wrapUntrusted } from '@/lib/security/untrusted'

import { openDoor, type Door } from './client'
import type { DoorAccess } from './config'
import type { Passage } from './library-reply'
import { notHeld, rightLibrary, SORTED_BY_AI, troubleWords, TABLE_NOTE } from './library'
import { showable } from './office'
import { pageLink } from './pages'
import { officeReaders, readerFor, type FoldersOf } from './readers'

/** Searches of the app itself, for example by a job without a person. The rules are open to everybody of the firm. */
export const APP_READER = 'forge-app'

const COUNTS = new Set(['latest', 'change'])
const pageOf = (p: Passage): { page?: number; link?: string } => ({
  ...(p.page ? { page: p.page } : {}),
  ...(typeof p.piece === 'number' ? { link: pageLink({ origin: 'law', piece: p.piece, page: p.page }) } : {}),
})

export async function rulesForTool(access: DoorAccess, userId: string, query: string, limit: number, door: Door = openDoor(access)): Promise<Record<string, unknown>> {
  const got = await door.search({ readers: [readerFor({ id: userId })], question: query, how_many: limit })
  if (got.kind === 'missing') return { query, matches: [], hint: 'No bylaws passage matched this question. Say so; do not answer from general knowledge.' }
  if (got.kind !== 'got') return { error: troubleWords('bylaws_search', got) }
  if (!rightLibrary('bylaws_search', got.library, access)) return { error: troubleWords('bylaws_search', { kind: 'failed' }) }
  const matches = got.passages.filter((p) => COUNTS.has(p.code))
  if (matches.length === 0) return { query, matches: [], hint: `${got.held ? 'No bylaws passage matched this question.' : notHeld(got.place)} Say so; do not answer from general knowledge.` }
  return {
    query,
    note: `Passages of the rules that count today. Name the paper and its page, give the link, and say: ${SORTED_BY_AI}${got.held ? '' : ` Also say: ${notHeld(got.place)}`}`,
    matches: matches.map((p) => ({
      fileName: p.paper, place: p.place, ...(p.only_in ? { countsOnlyIn: p.only_in } : {}), ...(p.dated ? { dated: p.dated } : {}), standing: p.standing,
      ...(p.changed ? { changed: 'A later paper changes this or may change it. Look for it among the passages, and say so.' } : {}),
      ...(TABLE_NOTE[p.table] ? { table: `${TABLE_NOTE[p.table]} Do not give a figure from it as sure.` } : {}),
      ...pageOf(p), ...(p.clause ? { section: p.clause } : {}), excerpt: wrapUntrusted(`${p.heading}\n${p.body}`.trim(), p.paper),
    })),
  }
}

/** folders: the app's own rules for the drive, checked once more on what the engine lets through. */
export async function filesForTool(access: DoorAccess, userId: string, query: string, limit: number, folders: FolderAccess, door: Door = openDoor(access), foldersOf?: FoldersOf): Promise<Record<string, unknown>> {
  const got = await door.files({ readers: await officeReaders([{ id: userId }], foldersOf), question: query, how_many: limit })
  if (got.kind === 'missing') return { error: troubleWords('nas_semantic_search', { kind: 'failed', code: 404 }) }
  if (got.kind !== 'got') return { error: troubleWords('nas_semantic_search', got) }
  const hits = showable(got.files, folders)
  if (hits.length === 0) return { query, matches: [], hint: 'No passage in the office files matched — try nas_search for a filename match instead.' }
  return {
    query,
    matches: hits.map((f) => ({
      server: f.file.server, path: f.file.path, fileName: f.paper, ...(f.page ? { page: f.page } : {}), ...(f.dated ? { dated: f.dated } : {}),
      excerpt: wrapUntrusted(f.body, f.paper), ...(f.clause ? { section: f.clause } : {}),
    })),
  }
}

/** For an answer that others read along, whose rights nobody has checked: the office files are not searched for it. */
export function withoutOfficeSearch<T extends ToolSet>(tools: T, on: boolean): ToolSet {
  if (!on) return tools
  const { nas_semantic_search: _left, ...rest } = tools as ToolSet
  return rest
}
