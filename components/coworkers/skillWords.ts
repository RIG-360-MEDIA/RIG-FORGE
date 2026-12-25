import type { Blank } from '@/lib/coworkers/blanks'
import type { BroughtIn } from '@/lib/coworkers/skill-pack'
import type { Proposal, Shelf, Version } from '@/lib/coworkers/skill-book'
import type { SkillFile } from '@/lib/coworkers/skill-files'
import type { TrialView } from '@/lib/coworkers/skill-trial'

import type { Sent } from './api'

export type ShelfRow = Sent<Shelf> & { useWhen: string; coworker: string | null; blanks: string[]; fields: Blank[] }
export type Waits = Sent<Proposal> & { trial: Sent<TrialView> | null }
export interface ShelfData { shelf: ShelfRow[]; waiting: Waits[] }
export interface OneSkill { name: string; useWhen: string; steps: string; blanks: string[]; /** Null: built into Forge. */ versions: Sent<Version>[] | null; files: Sent<SkillFile>[] }

const day = (d: string): string => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
/** "Used 12 times · 9 went well · 2 corrected". Only what really happened; nothing when it was never used. */
export function countWords(c: ShelfRow['counts']): string {
  if (c.used === 0) return 'Not used yet'
  return [`Used ${c.used === 1 ? 'once' : `${c.used} times`}`, c.well > 0 && `${c.well} went well`, c.corrected > 0 && `${c.corrected} corrected`, c.failed > 0 && `${c.failed} did not finish`, c.lastUsed && `last on ${day(c.lastUsed)}`].filter(Boolean).join(' · ')
}
export const STATE: Record<ShelfRow['state'], string> = { 'in-use': '', 'on-trial': 'New, on trial', off: 'Put away' }

const REFUSED: Record<NonNullable<BroughtIn['why']>, string> = { empty: 'it is empty', 'no-when': 'it does not say when to use it', 'too-long': 'it is too long', 'holds-a-secret': 'it holds something like a password', 'too-many-notes': 'your list is full', 'not-allowed': 'you cannot change that one' }
export function broughtWords(b: BroughtIn): string {
  const name = b.name || b.file
  if (b.state === 'have-it') return `${name}: you have this already.`
  if (b.state === 'refused') return `${name}: not taken, because ${b.why ? REFUSED[b.why] : 'it cannot be read'}.`
  return `${name}: read it below and accept it.${b.files > 0 ? ` It came with ${b.files === 1 ? 'a file' : `${b.files} files`}. Add ${b.files === 1 ? 'it' : 'them'} yourself afterwards.` : ''}`
}
export { day }
