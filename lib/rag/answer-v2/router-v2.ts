/**
 * Router v2: source AND question class (plan ST5.03.02 arm R / ST5.03.03).
 *
 * The source comes from the trained router (lib/rag/router.ts); a call
 * below its threshold falls back to the bylaws when the question names a
 * bylaw topic (FAR, setback, ...), else to the router's label. The class is
 * decided by rules on the existing query features (analyzeQuery,
 * checkRequirements). This is arm R of experiment E8; arms S, L and H are
 * the E8 bake-off and are not in this file.
 *
 * Pure: no network, no model call. Behind RAG_ANSWER_MODES at its call sites.
 */
import { placesIn } from '../place'
import { analyzeQuery } from '../query-match'
import { checkRequirements, isNumericBylawQuestion } from '../requirements'
import { classifyRoute, sourceOfClass } from '../router'
import type { QuestionClass, RouteSource, RouteV2 } from './route-classes'

const B = String.raw`(?<![\p{L}\p{M}\p{N}])`
const E = String.raw`(?![\p{L}\p{M}\p{N}])`
const words = (list: string[]) => new RegExp(`${B}(?:${list.join('|')})${E}`, 'iu')

/** Editions, amendments, comparisons. */
const VERSION = words([
  'compare', 'comparison', 'difference between (?:the )?(?:(?:19|20)\\d{2}|old|new|previous|current|earlier|draft|notified)', 'differences', 'vs\\.?', 'versus', 'old and new', 'old vs new', 'earlier and (?:the )?current',
  'before and after', 'amended', 'amendment', 'changed? (?:in|from|since)', 'what changed', 'previous (?:edition|version|bylaws?)',
  'superseded', 'which (?:edition|version)', '(?:19|20)\\d{2} and (?:the )?(?:19|20)\\d{2}', 'purana(?: aur| or) naya', 'pehle aur ab',
  'तुलना', 'अंतर', 'पुराने और नए', 'संशोधन',
])

/** Asks for a figure to be worked out, not read. */
const CALC = words([
  'calculate', 'calculation', 'compute', 'work out', 'how much (?:total )?(?:built[- ]?up|construction|floor area|area can)',
  'total (?:built[- ]?up|floor area|construction|ecs|parking)', 'maximum built[- ]?up', 'max(?:imum)? (?:floor area|construction)',
  'built[- ]?up area (?:allowed|permitted|i can|can i|on)', 'how many (?:ecs|car|cars|parking|parkings|floors|storeys|stories)',
  'kitna (?:construction|built[- ]?up|banega|bana sakte|area)', 'kitni (?:parking|ecs|manzil|floors?)', 'kitne (?:floors?|ecs|cars?)',
  'कितना निर्माण', 'कुल निर्मित', 'कितनी पार्किंग', 'कितने तल', 'गणना',
])

/** A yes/no question about what a rule counts or allows: answered in words, not a figure. */
const YES_NO_RULE = /^\s*(?:is|are|does|do|can|should|will|kya)\b.{0,120}\b(?:counted|count|included|include|excluded|exempt(?:ed)?|allowed|permitted|required|mandatory|applicable)\b/iu

/** Several parts joined in one question. */
const PART_SPLIT = /\b(?:and|also|plus|as well as|aur)\b|,|(?:^|\s)(?:तथा|और|एवं)(?=\s|$)/iu

function sourceOf(text: string): { source: RouteSource; confidence: number; reasons: string[] } {
  const r = classifyRoute(text)
  const label = sourceOfClass(r.label)
  if (r.confident) return { source: label, confidence: r.confidence, reasons: [`router:${r.label}`] }
  // Below threshold: a question naming a bylaw topic goes to the bylaws.
  const c = analyzeQuery(text)
  if (c.topics.length) return { source: 'bylaws', confidence: 0.6, reasons: [`router-low:${r.label}`, 'topic-fallback'] }
  return { source: label, confidence: 0.5, reasons: [`router-low:${r.label}`] }
}

export interface RouteOptions {
  /** The state already known (dropdown or conversation): not missing. */
  state?: string | null
}

/** Source, class and confidence of one question. */
export function routeQuestion(text: string, opts: RouteOptions = {}): RouteV2 {
  const q = text.trim()
  const src = sourceOf(q)
  const reasons = [...src.reasons]
  const done = (cls: QuestionClass, confidence: number, why: string): RouteV2 =>
    ({ source: src.source, class: cls, confidence: Math.min(confidence, src.confidence + 0.3), reasons: [...reasons, why] })

  if (!q || src.source === null) return { source: null, class: 'out_of_scope', confidence: src.confidence, reasons: [...reasons, 'no-source'] }
  if (src.source === 'nas') return done('fact', 0.7, 'nas-fact')

  const c = analyzeQuery(q)
  const places = placesIn(q)
  const numericTopics = c.topics.filter((t) => ['far', 'coverage', 'setback', 'height', 'parking'].includes(t))
  if (VERSION.test(q)) return done('multi_part_version', 0.9, 'version-words')
  if (places.states.length > 1) return done('multi_part_version', 0.85, 'several-states')
  if (CALC.test(q) && (numericTopics.length || /built[- ]?up|floor area|ecs|parking|construction|निर्माण|पार्किंग/iu.test(q))) {
    return done('calculation', 0.85, 'calc-words')
  }
  if (numericTopics.length > 1 && PART_SPLIT.test(q)) return done('multi_part_version', 0.75, 'several-topics')
  if (YES_NO_RULE.test(q)) return done('fact', 0.75, 'yes-no-rule')
  if (isNumericBylawQuestion(q, c)) {
    const check = checkRequirements(q, c, opts.state ?? (places.states.length === 1 ? places.states[0]! : null), places.states.length > 1)
    if (check.missing.length) return done('ambiguous', 0.8, `missing:${check.missing.join('+')}`)
    return done('table_rule', 0.85, 'numeric-complete')
  }
  return done('fact', 0.6, 'default-fact')
}
