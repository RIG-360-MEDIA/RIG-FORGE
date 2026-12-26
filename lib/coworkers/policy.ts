/** The gate's decision, as a pure function: allow, ask or refuse. No input combination may fall through to allow. */
import type { HeldBack } from './job-mode'
import { labelRank, type Label } from './labels'
import type { RefusalId } from './refusals'
import { RISKS, type Risk } from './tools'

export interface PolicyInput {
  risk: Risk
  refusal: RefusalId | null
  label: Label
  sawOutsideText: boolean
  outsideFirm: boolean
  /** Outgoing values the person did not give and search did not return. */
  unknownOutgoing: number
  /** Of those, the ones that are more than words to search for: addresses, files, messages. */
  unknownPlaces: number
  /** All unknown ones are short searches made only of words the person typed, and this job has not used up its few of those. */
  ownWords?: boolean
  /** All that leaves is words to search for, and the program saw that none of them is private. */
  nothingPrivate?: boolean
  /** An admin's live allow rule matches this person, tool, action and place. */
  allowRule: boolean
  /** The same change or send was already asked for, done, or may have been done, in this job. */
  repeat: boolean
  /** Another send to one of the same people was already asked for in this job. */
  samePerson?: boolean
  seniorUserId: string | null
  /** The person's own rule fits: "always ask me before this". It only turns going on by itself into asking. */
  askFirst?: boolean
}

export type PolicyDecision =
  | { kind: 'allow'; why: 'read' | 'draft' | 'allow-rule' | 'own-words' | 'nothing-private' }
  /** `question` and `plan` come from the gate itself: the coworker asks the person something, or shows the plan first. */
  | { kind: 'ask'; why: 'change' | 'send' | 'delete' | 'leaving-check' | 'senior' | 'repeat' | 'same-person' | 'own-rule' | 'question' | 'plan'; needsStepUp: boolean; seniorUserId: string | null }
  | { kind: 'refuse'; why: RefusalId | 'unknown-risk' | 'plan-first' | 'only-for-helpers' | 'does-not-fit' | 'said-no' | 'no-web-now' | 'done-already' | 'waits-already' | 'done-by-person' | 'site-resting' | 'own-browser-first' | 'page-stands-still' | 'person-did-this' | HeldBack }

export function decide(i: PolicyInput): PolicyDecision {
  if (i.refusal) return { kind: 'refuse', why: i.refusal }
  if (!RISKS.includes(i.risk)) return { kind: 'refuse', why: 'unknown-risk' }
  const senior = i.seniorUserId
  if (i.risk === 'S' || i.risk === 'X') return { kind: 'ask', why: i.repeat ? 'repeat' : i.risk === 'X' ? 'delete' : i.samePerson ? 'same-person' : 'send', needsStepUp: true, seniorUserId: senior }
  // Something leaves for outside the firm: treated as a send whatever the tool's label says.
  if (i.risk === 'C' && i.outsideFirm) return { kind: 'ask', why: i.repeat ? 'repeat' : 'send', needsStepUp: true, seniorUserId: senior }
  if (senior) return { kind: 'ask', why: 'senior', needsStepUp: true, seniorUserId: senior }
  // Work data may be searched for in plain words. An address, file or message it did not get from anywhere is asked about.
  const unknown = i.sawOutsideText && labelRank(i.label) >= labelRank('private') && i.unknownOutgoing > 0
  const leaving = (unknown && !((i.ownWords || i.nothingPrivate) && i.risk === 'R' && i.label === 'private')) || (i.sawOutsideText && labelRank(i.label) >= labelRank('work') && i.unknownPlaces > 0)
  if (leaving) return { kind: 'ask', why: 'leaving-check', needsStepUp: true, seniorUserId: null }
  if (i.risk === 'C') {
    if (i.repeat) return { kind: 'ask', why: 'repeat', needsStepUp: false, seniorUserId: null }
    if (!i.allowRule || i.sawOutsideText) return { kind: 'ask', why: 'change', needsStepUp: false, seniorUserId: null }
    if (!i.askFirst) return { kind: 'allow', why: 'allow-rule' }
  }
  if (i.askFirst) return { kind: 'ask', why: 'own-rule', needsStepUp: false, seniorUserId: null }
  return { kind: 'allow', why: unknown ? (i.nothingPrivate ? 'nothing-private' : 'own-words') : i.risk === 'R' ? 'read' : 'draft' }
}
