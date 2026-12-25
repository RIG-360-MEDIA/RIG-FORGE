/**
 * What a job may do at most when nobody watches it. The gate asks this before anything else, for the job and for every
 * helper under it, so no rule, no yes and no text from outside can widen it.
 */
import type { Risk } from './tools'

/** look: reads, and puts cards. watch: reads and reports. prepare: makes drafts too. trial: a try-out, nothing lasts. */
export type JobMode = 'look' | 'watch' | 'prepare' | 'trial'
export type HeldBack = 'only-looking' | 'only-watching' | 'only-preparing' | 'only-a-trial' | 'nobody-there'

export const SUGGEST = 'person.suggest'
export const HAND_ON = 'standing.notes'
/** Only in a job Forge started to find better words for a repeating one. Its only effect is a card. */
export const WORDING = 'standing.wording'
/** Only the coworker the person talks to lays out a board, and a card never makes another board. */
const PROPOSE_BOARD = 'board.propose'
/** Only in a job that learns a document. */
const BOOK: readonly string[] = ['library.next', 'library.write']
/** Its own plan, its own helpers and its own notes: nothing the person would see change. */
const INSIDE = ['plan.', 'team.', 'standing.']
/** The person's own lists: a repeating job that finds new tenders writes them down. It adds rows and nothing else; to change one it asks (see register-care.ts). */
const OWN_LIST: readonly string[] = ['registers.make', 'registers.put']
/** The way to ask for such a change. Always a card, and in these jobs only for the person's own register. */
const ASK_LIST = 'registers.putshared'
/** Drafts that stay in the job. Anything not named here is held back in a trial. */
const TRIAL_MAKES = ['plan.', 'team.', 'docs.', 'pdf.', 'math.']
const among = (name: string, list: readonly string[]): boolean => list.some((x) => name.startsWith(x))

/** A repeating job in its first two weeks: it only writes what it would do. */
export const isTrying = (standing: unknown): boolean => typeof standing === 'object' && standing !== null && 'trying' in standing && standing.trying === true

/** null: this mode does not mind; the usual rules decide. `trying`: see `isTrying`. */
export function heldBack(mode: JobMode | null, risk: Risk, name: string, trying = false): HeldBack | null {
  if (mode === null || risk === 'R') return null
  if (trying && name.startsWith('registers.')) return 'only-a-trial'
  if (mode === 'look') return name === SUGGEST || name === WORDING ? null : 'only-looking'
  if (mode === 'watch') return name === SUGGEST || name === ASK_LIST || (risk === 'D' && (among(name, INSIDE) || OWN_LIST.includes(name))) ? null : 'only-watching'
  if (mode === 'prepare') return risk === 'D' || name === ASK_LIST ? null : 'only-preparing'
  if (mode === 'trial') return risk === 'D' && among(name, TRIAL_MAKES) ? null : 'only-a-trial'
  return 'only-looking'
}

/** What the coworker hears, so that it goes on instead of trying another way. */
export const HELD_WORDS: Readonly<Record<HeldBack, string>> = {
  'only-looking': 'Not in this job: it only reads. Nothing was done. If the person should do this, put it on a card with person__suggest.',
  'only-watching': 'Not in this job: it only reads and reports. Nothing was done. Say in your report what you would do.',
  'only-preparing': 'Not in this job: it only prepares. Nothing was sent or changed. Put the finished text in your report, so the person can send it.',
  'only-a-trial': 'This is a trial, so nothing is sent, changed or kept. Go on as if it had been asked, and say in your answer what you would have done.',
  'nobody-there': 'Nobody is there to answer now. Go on with your best guess, say what you guessed, and write the question at the end of your report.',
}

export interface ModeJob { mode: JobMode | null; scheduleId: string | null; parentJobId: string | null; standing?: unknown }
const isKind = (s: unknown, kind: string): boolean => typeof s === 'object' && s !== null && 'kind' in s && s.kind === kind
const looksAtWords = (s: unknown): boolean => isKind(s, 'wording')
/** Tools that could never run in this job, or make no sense in it, are not shown. The gate would refuse them anyway. */
export function fits(job: ModeJob, name: string, risk: Risk | undefined): boolean {
  if (job.parentJobId) return !name.startsWith('standing.') && name !== PROPOSE_BOARD && name !== SUGGEST && !BOOK.includes(name)
  // Learning a document needs these two and nothing else.
  if (BOOK.includes(name) || isKind(job.standing, 'book')) return BOOK.includes(name) && isKind(job.standing, 'book')
  if (name === WORDING || (name === SUGGEST && looksAtWords(job.standing))) return name === WORDING && looksAtWords(job.standing)
  if (name === PROPOSE_BOARD && (job.scheduleId !== null || isKind(job.standing, 'board'))) return false
  // In a trial it may reach for a send: that it would do so is part of what is tried out.
  if (job.mode !== 'trial' && heldBack(job.mode, risk ?? 'X', name) !== null) return false
  if (name === HAND_ON) return job.scheduleId !== null
  return (job.scheduleId === null && job.mode === null) || !ASKS.includes(name)
}
/** Questions that wait for the person. */
export const ASKS: readonly string[] = ['person.ask', 'person.help']
