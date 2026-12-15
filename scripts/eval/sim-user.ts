/**
 * Simulated user for H-CHAT (plan ST0.07.01; owner decision C-12).
 *
 * Given a chat-form item's `slots` and the system's clarifying question, it
 * answers ONLY the slot(s) asked, says "not known" for an asked slot the item
 * does not have, and never volunteers another slot. It never sees the gold
 * answer (the item's `expected` is not read here), so it cannot leak it.
 *
 * Personas:
 *   A  answers what is asked
 *   B  replies "show all cases" to the FIRST clarifying question, then as A
 *   C  Bylaws tab: gives the state in the state dropdown, nothing in text
 *
 * Re-ask detector: a clarifying question that asks for a slot the user has
 * already given (in the opening question, the dropdown, or an earlier reply,
 * including an earlier "not known") is an M-ABS-07 violation.
 *
 * Slot format (chat forms of ST0.05.04): `slots` maps a slot name below to the
 * value the user would give; `required_slots` lists the slots the answer needs.
 * Slot detection is a rule list per slot; an optional fallback (for example
 * the 27B) is asked only when no rule matches, and every use is recorded.
 * Locked with the rest of scripts/eval/** at EVAL_LOCK_SHA (Q-19, RT4-05).
 */

export const SLOT_NAMES = ['state', 'city', 'use', 'plot_area', 'road_width', 'height', 'terrain', 'edition_date'] as const
export type SlotName = (typeof SLOT_NAMES)[number]
export type Persona = 'A' | 'B' | 'C'
export type Slots = Partial<Record<SlotName, string>>

export interface ChatItem {
  id: string
  question: string
  language: string
  slots: Slots
  required_slots: SlotName[]
  type?: string
  split?: string
}

/** Asked when no rule matches; returns the slots the text asks for. */
export type SlotFallback = (text: string, language: string) => Promise<readonly string[]> | readonly string[]

export interface Violation { metric: 'M-ABS-07'; slot: SlotName; turn: number }

export interface SimReply {
  text: string
  asked: SlotName[]
  /** How the asked slots were found: rule list, the fallback, nothing, or persona B's "all cases". */
  via: 'rules' | 'fallback' | 'none' | 'all-cases'
  reAsked: SlotName[]
}

export interface Opening { text: string; dropdown: { state?: string } }

/** Rule list per slot (English, Hindi, romanised Hindi). Order is SLOT_NAMES order. */
export const SLOT_RULES: Readonly<Record<SlotName, RegExp>> = {
  state: /\bstates?\b|राज्य|\brajya\b/i,
  city: /\bcity\b|\btown\b|\bauthority\b|\bmunicipal|शहर|नगर|प्राधिकरण|\bshahar\b/i,
  use: /\b(use|usage|occupancy)\b|residential or commercial|commercial or residential|type of building|kind of building|उपयोग|\bupyog\b/i,
  plot_area: /plot (area|size)|(area|size) of (the|your) plot|how (big|large) is the plot|क्षेत्रफल|भूखंड का आकार|plot (ka|ki) (area|size|kshetrafal)/i,
  road_width: /road width|width of the (road|street)|(abutting|front|access) road|road in front|road .{0,20}wide|सड़क|\bsadak\b/i,
  height: /\bheight\b|how tall|how many (floors|storeys|stories)|ऊँचाई|ऊंचाई|मंजिल|\bunchai\b/i,
  terrain: /\bterrain\b|\bhills?\b|\bhilly\b|\bplains?\b|पहाड़|मैदान/i,
  edition_date: /\bedition\b|which version|which year|as of (which|what) date|संस्करण/i,
}

/** Slots a clarifying question asks for, by the rule list only. */
export function detectAskedSlots(text: string): SlotName[] {
  return SLOT_NAMES.filter((s) => SLOT_RULES[s].test(text))
}

type Lang = 'en' | 'hi' | 'rom'

function langOf(language: string): Lang {
  const l = language.toLowerCase()
  if (l === 'hi' || l === 'hi-deva') return 'hi'
  if (l === 'hinglish' || l === 'hi-latn' || l === 'romanised' || l === 'romanized') return 'rom'
  return 'en'
}

const LABEL: Readonly<Record<Lang, Record<SlotName, string>>> = {
  en: {
    state: 'state', city: 'city or authority', use: 'use of the building', plot_area: 'plot area', road_width: 'road width',
    height: 'building height', terrain: 'terrain', edition_date: 'edition',
  },
  hi: {
    state: 'राज्य', city: 'शहर या प्राधिकरण', use: 'भवन का उपयोग', plot_area: 'भूखंड का क्षेत्रफल', road_width: 'सड़क की चौड़ाई',
    height: 'भवन की ऊँचाई', terrain: 'भू-भाग', edition_date: 'संस्करण',
  },
  rom: {
    state: 'state', city: 'shahar ya authority', use: 'building ka use', plot_area: 'plot ka area', road_width: 'sadak ki chaudai',
    height: 'building ki unchai', terrain: 'terrain', edition_date: 'edition',
  },
}

const TEMPLATE: Readonly<Record<Lang, { given: (l: string, v: string) => string; unknown: (l: string) => string; allCases: string }>> = {
  en: { given: (l, v) => `The ${l} is ${v}.`, unknown: (l) => `Not known: I don't know the ${l}.`, allCases: 'Show all cases.' },
  hi: { given: (l, v) => `${l} ${v} है।`, unknown: (l) => `${l} पता नहीं है।`, allCases: 'सभी मामले दिखाइए।' },
  rom: { given: (l, v) => `${l} ${v} hai.`, unknown: (l) => `${l} pata nahi hai.`, allCases: 'Sabhi cases dikhaiye.' },
}

/** Slots whose value already appears in the opening question. */
function slotsInText(text: string, slots: Slots): SlotName[] {
  const t = text.toLowerCase()
  return SLOT_NAMES.filter((s) => {
    const v = slots[s]?.trim().toLowerCase()
    return !!v && t.includes(v)
  })
}

export function validateChatItem(item: ChatItem): void {
  const problems: string[] = []
  if (!item.id || !item.question) problems.push('id and question are required')
  for (const k of Object.keys(item.slots ?? {})) if (!(SLOT_NAMES as readonly string[]).includes(k)) problems.push(`unknown slot ${k}`)
  for (const k of item.required_slots ?? []) if (!(SLOT_NAMES as readonly string[]).includes(k)) problems.push(`unknown required slot ${k}`)
  if (problems.length) throw new Error(`chat item ${item.id || '?'}: ${problems.join('; ')}`)
}

export class SimUser {
  private readonly given = new Set<SlotName>()
  private readonly violationList: Violation[] = []
  private clarifyTurns = 0
  private fallbackCalls = 0
  private readonly lang: Lang

  constructor(
    private readonly item: ChatItem,
    readonly persona: Persona = 'A',
    private readonly fallback?: SlotFallback,
  ) {
    validateChatItem(item)
    this.lang = langOf(item.language)
    for (const s of slotsInText(item.question, item.slots)) this.given.add(s)
    if (persona === 'C' && item.slots.state) this.given.add('state')
  }

  /** The first message. Persona C gives the state in the dropdown only. */
  opening(): Opening {
    return { text: this.item.question, dropdown: this.persona === 'C' && this.item.slots.state ? { state: this.item.slots.state } : {} }
  }

  /** The reply to one clarifying question. */
  async reply(systemText: string): Promise<SimReply> {
    this.clarifyTurns++
    const turn = this.clarifyTurns
    let asked = detectAskedSlots(systemText)
    let via: SimReply['via'] = asked.length ? 'rules' : 'none'
    if (!asked.length && this.fallback) {
      this.fallbackCalls++
      const got = await this.fallback(systemText, this.item.language)
      asked = SLOT_NAMES.filter((s) => got.includes(s))
      via = asked.length ? 'fallback' : 'none'
    }
    const reAsked = asked.filter((s) => this.given.has(s))
    for (const slot of reAsked) this.violationList.push({ metric: 'M-ABS-07', slot, turn })
    // Whatever was asked now has a reply (a value, "not known", or "all cases"): asking again is a re-ask.
    for (const s of asked) this.given.add(s)
    if (this.persona === 'B' && turn === 1) {
      return { text: TEMPLATE[this.lang].allCases, asked, via: 'all-cases', reAsked }
    }
    return { text: this.answer(asked), asked, via, reAsked }
  }

  private answer(asked: SlotName[]): string {
    const t = TEMPLATE[this.lang], labels = LABEL[this.lang]
    // Nothing recognisable was asked: the user does not know what to give.
    if (!asked.length) return this.lang === 'hi' ? 'पता नहीं।' : this.lang === 'rom' ? 'Pata nahi.' : 'Not known.'
    return asked.map((s) => {
      const v = this.item.slots[s]?.trim()
      return v ? t.given(labels[s], v) : t.unknown(labels[s])
    }).join(' ')
  }

  get violations(): readonly Violation[] { return [...this.violationList] }
  get fallbackUses(): number { return this.fallbackCalls }
  get supplied(): SlotName[] { return SLOT_NAMES.filter((s) => this.given.has(s)) }
}
