/**
 * Requirement check before a numeric bylaw answer (gap D7, plan S2.5).
 *
 * "What is the FAR for a residential plot?" has no answer until the state
 * and the plot size are known: every state's table is different, and the
 * row depends on the plot area. Answering anyway means picking a state and a
 * row, which is a guess presented as a rule. So a numeric bylaw question
 * (FAR, ground coverage, setback, height, parking) is checked for the
 * state, the plot area with its unit, and the use; when one is missing the
 * reply is ONE clarifying question naming exactly what is missing, in Hindi
 * for a Devanagari question and in English otherwise.
 *
 * Not checked: definitions ("what is FAR?", "how is FAR calculated"), and
 * questions about a national code (NBC, MBBL), which need no state. The user
 * can waive a part in words ("all states", "any plot size", "any use").
 */
import { parseAreas, type ParsedArea } from '@/lib/rules/units'
import type { QueryConstraints, TopicKey } from './query-match'
import { nationalCue, scopeReaderOn } from './scope-reader'

export type Requirement = 'state' | 'area' | 'use'

/** Topics whose answer is a figure that depends on state, plot and use. */
export const NUMERIC_TOPICS: readonly TopicKey[] = ['far', 'coverage', 'setback', 'height', 'parking']

const TOPIC_LABEL: Partial<Record<TopicKey, { en: string; hi: string }>> = {
  far: { en: 'the FAR', hi: 'एफ.ए.आर.' },
  coverage: { en: 'the ground coverage', hi: 'भू-आच्छादन' },
  setback: { en: 'the setbacks', hi: 'सेटबैक' },
  height: { en: 'the permitted height', hi: 'अनुमन्य ऊँचाई' },
  parking: { en: 'the parking requirement', hi: 'पार्किंग की आवश्यकता' },
}

const B = String.raw`(?<![\p{L}\p{M}\p{N}])`
const E = String.raw`(?![\p{L}\p{M}\p{N}])`
const words = (list: string[]) => new RegExp(`${B}(?:${list.join('|')})${E}`, 'iu')

/** A national code or every state: no state needed. */
const STATE_WAIVED = words([
  'nbc', 'national building code', 'mbbl', 'model building bye ?-?laws?', 'national', 'central', 'all states', 'any state',
  'every state', 'across states', 'all over india', 'pan india', 'राष्ट्रीय भवन संहिता', 'सभी राज्य', 'सभी राज्यों', 'हर राज्य',
])
const AREA_WAIVED = words(['any (?:plot )?size', 'all (?:plot )?sizes', 'every (?:plot )?size', 'full table', 'whole table', 'all rows', 'सभी साइज', 'पूरी तालिका', 'पूरी टेबल'])
const USE_WAIVED = words(['any use', 'all uses', 'every use', 'सभी उपयोग'])

/** Asks what a term means or how it is worked out, not for a figure. */
const DEFINITION = words([
  'meaning of', 'what does (?:the )?(?:far|fsi|setback|coverage|ground coverage) mean', 'define', 'definition', 'defined',
  'how (?:is|are|do you|do we|to) (?:calculate|compute|count|measure)[a-z]*', 'calculated', 'formula', 'difference between',
  'मतलब', 'परिभाषा', 'अर्थ', 'kya hota hai', 'kya hoti hai', 'kaise nikal', 'kaise calculate',
])
/** "What is FAR?" on its own: the term, not a figure. */
const BARE_TERM = /^\s*(?:what(?:'s| is| are)|explain)\s+(?:the\s+|a\s+)?(?:far|fsi|f\.a\.r\.?|floor area ratio|floor space index|setbacks?|ground coverage|coverage)\s*\??\s*$/iu

export interface RequirementCheck {
  /** A numeric bylaw question: the check applies. */
  numeric: boolean
  /** What the answer still needs, in the order asked. Empty: answer. */
  missing: Requirement[]
  /** A regional unit the area was given in ("2 bigha"): cannot be converted without a verified table. */
  regionalUnit?: ParsedArea
}

/** A bylaw question asking for a figure (FAR, coverage, setback, height, parking). */
export function isNumericBylawQuestion(question: string, c: QueryConstraints): boolean {
  if (!c.topics.some((t) => NUMERIC_TOPICS.includes(t))) return false
  if (BARE_TERM.test(question)) return false
  if (DEFINITION.test(question) && c.area === null && c.uses.length === 0) return false
  return true
}

/**
 * What a numeric bylaw question still needs. `state`: the state the search
 * will be limited to (from the question or the conversation), or null.
 * `severalStates`: the question names more than one (a comparison), which
 * needs no single state.
 */
export function checkRequirements(question: string, c: QueryConstraints, state: string | null, severalStates = false): RequirementCheck {
  if (!isNumericBylawQuestion(question, c)) return { numeric: false, missing: [] }
  const missing: Requirement[] = []
  // RAG_SCOPE_READER=1: a question on a national instrument (SP 73, IRC:46, CEA rules ...) needs no state either.
  const national = scopeReaderOn() && nationalCue(question) !== null
  if (!state && !severalStates && !national && !STATE_WAIVED.test(question)) missing.push('state')
  const regional = parseAreas(question).find((a) => a.needsRegion)
  // Height rules are keyed on road width as often as on plot area.
  const sized = c.area !== null || (c.topics.includes('height') && c.road !== null)
  if (!sized && !AREA_WAIVED.test(question)) missing.push('area')
  if (c.uses.length === 0 && !USE_WAIVED.test(question)) missing.push('use')
  return { numeric: true, missing, ...(regional && !sized ? { regionalUnit: regional } : {}) }
}

const listJoin = (parts: string[], and: string) =>
  parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} ${and} ${parts[parts.length - 1]}`

/**
 * One clarifying question naming exactly what is missing. Hindi for a
 * question in Devanagari, English otherwise.
 */
export function clarifyingQuestion(question: string, c: QueryConstraints, check: RequirementCheck): string {
  const hindi = /\p{Script=Devanagari}/u.test(question)
  const topic = c.topics.find((t) => TOPIC_LABEL[t])
  const label = topic ? TOPIC_LABEL[topic]! : { en: 'this figure', hi: 'यह आँकड़ा' }
  const unit = check.regionalUnit?.raw
  const parts = check.missing.map((m) => {
    if (m === 'state') return hindi ? 'प्लॉट किस राज्य या शहर में है' : 'which state or city the plot is in'
    if (m === 'area') {
      if (unit) return hindi
        ? `प्लॉट का क्षेत्रफल वर्ग मीटर या वर्ग फुट में ("${unit}" हर राज्य और जिले में अलग होता है, इसलिए मैं इसे अपने आप नहीं बदलता)`
        : `the plot area in sq m or sq ft ("${unit}" differs by state and district, so I do not convert it myself)`
      return hindi ? 'प्लॉट का क्षेत्रफल इकाई के साथ (जैसे 200 वर्ग मीटर)' : 'the plot area with its unit (for example 200 sq m)'
    }
    return hindi ? 'भवन का उपयोग (आवासीय, व्यावसायिक, होटल आदि)' : 'the use of the building (residential, commercial, hotel, ...)'
  })
  return hindi
    ? `सही बायलॉज़ से ${label.hi} बताने के लिए, क्या आप बता सकते हैं ${listJoin(parts, 'और')}?`
    : `To give ${label.en} from the right bylaws, could you tell me ${listJoin(parts, 'and')}?`
}

/** The reply when the state named has no bylaws of its own in the library. */
export function stateNotIndexedMessage(question: string, state: string, available: string[]): string {
  const hindi = /\p{Script=Devanagari}/u.test(question)
  const list = available.length ? available.join(', ') : hindi ? 'कोई नहीं' : 'none'
  return hindi
    ? `फर्म की लाइब्रेरी में ${state} के बायलॉज़ अभी नहीं हैं, इसलिए मैं इसका उत्तर दस्तावेज़ों से नहीं दे सकता। जिन राज्यों के बायलॉज़ हैं: ${list}। ${state} के बायलॉज़ अपलोड करें, या इनमें से किसी राज्य के बारे में पूछें।`
    : `The firm's library has no ${state} bylaws yet, so I cannot answer this from the documents. States with bylaws: ${list}. Upload the ${state} bylaws, or ask about one of these states.`
}
