/**
 * Clarify v2 ask policy (plan ST5.05.02-03; C-12; M-ABS-05, M-ABS-07, M-ABS-08).
 *
 * - "show all cases" (button or words, any turn): the next reply is a case
 *   table for every unresolved parameter;
 * - "don't know" to a question: the case table for that parameter;
 * - ask only about a slot nobody gave and, when the retrieved cases are
 *   known, only about one the cases actually differ by (corpus-grounded);
 *   exactly one parameter per turn: the one that splits the cases most;
 *   options only values the corpus prints;
 * - never ask about a slot the user or the dropdown gave (HARD, M-ABS-07),
 *   never ask the same slot twice;
 * - stop as soon as the cases collapse to one;
 * - loop bound: at most (required parameters) questions, so a dialogue ends
 *   within required + 1 turns (M-ABS-08); then the case table.
 */
import { wantsAllCases } from '@/lib/rag/answer-v2/answer-modes'
import type { QuestionClass } from '@/lib/rag/answer-v2/route-classes'

import { knownByUser, slotLabel, type ClarifyState, type SlotName } from './slots'

/** A retrieved case: the parameter values its row is for. */
export interface CaseOption {
  label: string
  slots: Partial<Record<SlotName, string>>
}

export type ClarifyDecision =
  | { kind: 'answer' }
  | { kind: 'ask'; slot: SlotName; options: string[]; text: string }
  | { kind: 'all_cases'; unresolved: SlotName[]; reason: 'asked' | 'dont_know' | 'loop_bound' | 'unanswered' }

const DONT_KNOW = /(?<![\p{L}])(?:(?:i )?(?:don'?t|do not) know|not sure|no idea|pata nahi|nahi pata|maloom nahi|पता नहीं|नहीं पता|मालूम नहीं)(?![\p{L}])/iu
export const saysDontKnow = (text: string) => DONT_KNOW.test(text.normalize('NFC'))

/** Asking order when nothing else decides. */
const PRIORITY: readonly SlotName[] = ['state', 'use', 'plot_area', 'road_width', 'height', 'terrain', 'city', 'edition_date']

export interface PolicyInput {
  state: ClarifyState
  /** The latest user turn. */
  text: string
  /** The slots the answer needs (requirements.ts, per question family). */
  required: SlotName[]
  questionClass?: QuestionClass
  /** Cases from retrieval, when known (rows grouped by the parameters they vary by). */
  cases?: CaseOption[]
  hindi: boolean
}

const distinct = (cases: CaseOption[], slot: SlotName) => [...new Set(cases.map((c) => c.slots[slot]).filter((v): v is string => !!v))]

/** The cases still possible given what the user said. */
export function narrowCases(cases: CaseOption[], s: ClarifyState): CaseOption[] {
  return cases.filter((c) => Object.entries(c.slots).every(([k, v]) => {
    const known = s.slots[k as SlotName]
    return !known || v === undefined || String(known.value).toLowerCase() === v.toLowerCase()
  }))
}

export function decide(p: PolicyInput): ClarifyDecision {
  const missing = p.required.filter((s) => !p.state.slots[s])
  if (wantsAllCases(p.text)) return { kind: 'all_cases', unresolved: missing, reason: 'asked' }
  const last = p.state.asked[p.state.asked.length - 1]
  if (last && saysDontKnow(p.text) && missing.includes(last.slot)) return { kind: 'all_cases', unresolved: [last.slot], reason: 'dont_know' }

  let varying = missing
  if (p.cases) {
    const live = narrowCases(p.cases, p.state)
    // Stop rule: one case left (or none to choose between): answer.
    if (live.length <= 1) return { kind: 'answer' }
    varying = missing.filter((s) => distinct(live, s).length > 1)
    if (!varying.length) return { kind: 'answer' }
  } else if (!varying.length) {
    return { kind: 'answer' }
  }
  // Loop bound (M-ABS-08): no more than `required` questions in a dialogue.
  if (p.state.asked.length >= Math.max(1, p.required.length)) return { kind: 'all_cases', unresolved: varying, reason: 'loop_bound' }
  // Never ask the same slot twice: an unanswered question becomes the table.
  const askable = varying.filter((s) => !p.state.asked.some((a) => a.slot === s) && !knownByUser(p.state, s))
  if (!askable.length) return { kind: 'all_cases', unresolved: varying, reason: 'unanswered' }

  const live = p.cases ? narrowCases(p.cases, p.state) : []
  const pivot = [...askable].sort((a, b) =>
    (live.length ? distinct(live, b).length - distinct(live, a).length : 0) || PRIORITY.indexOf(a) - PRIORITY.indexOf(b))[0]!
  const options = live.length ? distinct(live, pivot).slice(0, 8) : []
  return { kind: 'ask', slot: pivot, options, text: askText(pivot, options, p.hindi) }
}

const ASK: Record<SlotName, [string, string]> = {
  state: ['Which state or city is the plot in?', 'प्लॉट किस राज्य या शहर में है?'],
  city: ['Which city or development authority is it under?', 'यह किस शहर या विकास प्राधिकरण के अंतर्गत है?'],
  use: ['What is the building used for (residential, commercial, hotel, ...)?', 'भवन का उपयोग क्या है (आवासीय, व्यावसायिक, होटल आदि)?'],
  plot_area: ['What is the plot area, with its unit (for example 200 sq m)?', 'प्लॉट का क्षेत्रफल इकाई के साथ क्या है (जैसे 200 वर्ग मीटर)?'],
  road_width: ['How wide is the road in front of the plot (in metres)?', 'प्लॉट के सामने की सड़क कितनी चौड़ी है (मीटर में)?'],
  height: ['What is the building height (in metres)?', 'भवन की ऊँचाई कितनी है (मीटर में)?'],
  terrain: ['Is the site in the plains or in the hills?', 'साइट मैदानी क्षेत्र में है या पर्वतीय क्षेत्र में?'],
  edition_date: ['Which edition of the bylaws (year) do you need?', 'बायलॉज़ का कौन-सा संस्करण (वर्ष) चाहिए?'],
}

/** One question, in the user's language, with corpus options and the all-cases way out. */
export function askText(slot: SlotName, options: string[], hindi: boolean): string {
  const q = ASK[slot][hindi ? 1 : 0]
  const opts = options.length ? (hindi ? ` विकल्प: ${options.join(' / ')}।` : ` Options in the documents: ${options.join(' / ')}.`) : ''
  const out = hindi ? ' या "सभी स्थितियाँ" लिखें और मैं हर स्थिति की तालिका दूँगा।' : ' Or say "show all cases" for a table of every case.'
  return `${q}${opts}${out}`
}

export { slotLabel }
