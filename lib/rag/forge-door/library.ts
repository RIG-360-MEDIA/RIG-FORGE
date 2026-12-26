/**
 * What the screens and tools of the app say about the new library, and the one
 * rule they share: with the switch on, a library that cannot be reached is said
 * as such. Nothing is ever answered from the old one instead.
 */
import { errorResponse } from '@/lib/api-helpers'

import type { DoorTrouble } from './client'
import type { DoorAccess } from './config'

export const LIBRARY_AWAY = 'The library cannot be reached right now. Please try again in a few minutes.'
export const LIBRARY_BUSY = 'The library is busy. Please try again in a moment.'
export const SORTED_BY_AI = 'The papers were sorted by AI, not checked by a person. Open the page before you rely on a figure.'
/** For the old jobs that fill the old library. */
export const FILLED_ELSEWHERE = 'The new library is on for this firm. It is filled on the office server, not by this job, so this job did nothing.'

/** What must stand beside a table that was not fully held against its page. */
export const TABLE_NOTE = {
  '': '', sure: '',
  partly: 'Some figures of this table could not be read for certain. Open the page before you use one.',
  unchecked: 'This table was not checked against its page yet. Open the page before you use a figure.',
} as const

export const notHeld = (place?: string | null): string =>
  `The library holds no papers ${place ? `for ${place}` : 'for this state'} yet, so there is no rule of its own to show.`

/** An empty library, or not the one that is meant, must never answer "not found". */
export function libraryTrouble(library: { name: string; states: number } | undefined, meant: string | undefined): string | null {
  if (!library) return meant ? 'it did not say which library it holds' : null
  if (library.states === 0) return 'its library is empty'
  return meant && library.name !== meant ? 'it holds another library than the one that is meant' : null
}

/** The trouble as words for a person. The kind of it goes to the log only. */
export function troubleWords(what: string, got: DoorTrouble): string {
  console.warn(`[forge-door] ${what}: ${got.kind}${got.code ? ` (${got.code})` : ''}`)
  return got.kind === 'busy' ? LIBRARY_BUSY : LIBRARY_AWAY
}

export const troubleResponse = (what: string, got: DoorTrouble) => errorResponse(troubleWords(what, got), 503)

/** True: this library may be shown. Otherwise the reason is in the log and the person hears that it is away. */
export function rightLibrary(what: string, library: { name: string; states: number } | undefined, access: DoorAccess): boolean {
  const wrong = libraryTrouble(library, access.library)
  if (wrong) console.warn(`[forge-door] ${what}: ${wrong}`)
  return !wrong
}
