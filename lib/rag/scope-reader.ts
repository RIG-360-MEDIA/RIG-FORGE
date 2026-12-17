/**
 * Which documents a bylaws question should search (plan item 1).
 *
 * Reads the question, in this order:
 *   1. it names one state, city or authority  -> that state;
 *   2. it names several ("Haryana vs Punjab") -> those states;
 *   3. it is about a national code (NBC, BIS, IS 456, ECBC ...) -> the national documents;
 *   4. the chat already knows the state       -> that state (remembered);
 *   5. otherwise                              -> ask, instead of searching every state
 *                                                and saying "not found".
 * Pure: no search, no network. The caller acts on the answer (RAG_SCOPE_READER=1).
 */
import { STATES } from './regions'
import { placesIn } from './place'

export type ScopeDecision =
  | { kind: 'state'; state: string; via: 'named' | 'remembered'; text?: string }
  | { kind: 'states'; states: string[] }
  | { kind: 'central'; via: string }
  | { kind: 'ask'; question: string; options: string[] }

const B = String.raw`(?<![\p{L}\p{M}\p{N}])`
const E = String.raw`(?![\p{L}\p{M}\p{N}])`
/** Words that make a question a national-instrument question whatever the state. Case-blind. */
const NATIONAL_ANY = new RegExp(
  `${B}(?:nbc|n\\.b\\.c\\.?|national\\s+building\\s+code|bureau\\s+of\\s+indian\\s+standards|national\\s+electrical\\s+code|energy\\s+conservation(?:\\s+and\\s+sustainable)?\\s+building\\s+code|ecbc|ecsbc|model\\s+building\\s+bye[\\s-]?laws|model\\s+bye[\\s-]?laws|mbbl|urdpfi|udpfi|cpwd|mohua|cpheeo|irc[\\s:-]?\\d+|central\\s+electricity\\s+authority|cea\\s+(?:safety\\s+)?regulations?|solid\\s+waste\\s+management\\s+rules|swm\\s+rules|neufert|sp[\\s-]?73|एनबीसी|राष्ट्रीय\\s+भवन\\s+संहिता)${E}`,
  'iu',
)
/** Capitals only: "BIS", "IS 456", "SP 7" (never "is 100" in "what is 100 sq m"). */
const NATIONAL_CAPS = new RegExp(`${B}(?:BIS|IS[\\s:-]?\\d{3,5}|SP[\\s-]?7)${E}`, 'u')

export function nationalCue(question: string): string | null {
  const m = question.match(NATIONAL_ANY) ?? question.match(NATIONAL_CAPS)
  return m ? m[0] : null
}

/** RAG_SCOPE_READER=1: a national-instrument question with no state is answered from the national documents (default off). */
export function scopeReaderOn(raw: string | undefined = process.env.RAG_SCOPE_READER): boolean {
  return raw?.trim() === '1'
}

export const ASK_QUESTION = 'Which state or city is this for? The rules differ by state.'

export function resolveScope(question: string, remembered?: string | null): ScopeDecision {
  const p = placesIn(question)
  if (p.states.length === 1) return { kind: 'state', state: p.states[0]!, via: 'named', text: p.matches[0]?.text }
  if (p.states.length > 1) return { kind: 'states', states: p.states }
  const cue = nationalCue(question)
  if (cue) return { kind: 'central', via: cue }
  if (remembered) return { kind: 'state', state: remembered, via: 'remembered' }
  return { kind: 'ask', question: ASK_QUESTION, options: STATES.map(([s]) => s) }
}
