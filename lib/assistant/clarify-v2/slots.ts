/**
 * Clarify v2 slot model and state (plan ST5.05.01, I-08; owner decision C-12).
 *
 * The details a bylaw answer can depend on are slots. Each filled slot keeps
 * its value, where it came from (user, dropdown, inferred, retrieved) and the
 * turn. Every user turn is parsed for every slot (several in one reply are
 * fine); a new value for a filled slot replaces it and the change is echoed
 * once. A new state clears the slots tied to the old state (city, edition,
 * terrain) and nothing else.
 *
 * The state is stored with the conversation's document turn (message
 * metadata, AssistantMessage.toolCalls[].args.clarify) and carries a scope
 * key of the user and the conversation: a state read back under another
 * scope is ignored (no cross-user leakage).
 */
import { createHash } from 'node:crypto'

import { placesIn } from '@/lib/rag/place'
import { analyzeQuery } from '@/lib/rag/query-match'

export const SLOT_NAMES = ['state', 'city', 'use', 'plot_area', 'road_width', 'height', 'terrain', 'edition_date'] as const
export type SlotName = (typeof SLOT_NAMES)[number]
export type SlotSource = 'user' | 'dropdown' | 'inferred' | 'retrieved'
export type SlotValue = string | number

export interface Slot { value: SlotValue; source: SlotSource; turn: number }

export interface ClarifyState {
  v: 1
  scope: string
  /** User turns seen. */
  turn: number
  /** Bumped on every change; a write based on an older version is a conflict. */
  version: number
  slots: Partial<Record<SlotName, Slot>>
  /** Questions asked, in order. */
  asked: Array<{ slot: SlotName; turn: number }>
  /** Recent turn ids, so a duplicate submit is applied once. */
  seen: string[]
}

/** The scope key: user and conversation (a conversation belongs to one user in one company). */
export function clarifyScope(userId: string, conversationId: string): string {
  return createHash('sha256').update(`${userId}\u0000${conversationId}`).digest('hex').slice(0, 24)
}

export function emptyState(scope: string): ClarifyState {
  return { v: 1, scope, turn: 0, version: 0, slots: {}, asked: [], seen: [] }
}

const isSlotName = (v: unknown): v is SlotName => typeof v === 'string' && (SLOT_NAMES as readonly string[]).includes(v)
const SOURCES: readonly SlotSource[] = ['user', 'dropdown', 'inferred', 'retrieved']

/** A state read back from storage; null when malformed or from another scope (never trusted). */
export function readState(raw: unknown, scope: string): ClarifyState | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (r.v !== 1 || r.scope !== scope) return null
  const slots: ClarifyState['slots'] = {}
  if (r.slots && typeof r.slots === 'object') {
    for (const [k, s] of Object.entries(r.slots as Record<string, unknown>)) {
      if (!isSlotName(k) || !s || typeof s !== 'object') continue
      const x = s as Record<string, unknown>
      const okValue = (typeof x.value === 'string' && x.value.length <= 80) || (typeof x.value === 'number' && Number.isFinite(x.value))
      if (!okValue || !SOURCES.includes(x.source as SlotSource) || typeof x.turn !== 'number') continue
      slots[k] = { value: x.value as SlotValue, source: x.source as SlotSource, turn: x.turn }
    }
  }
  const asked = Array.isArray(r.asked)
    ? (r.asked as Array<Record<string, unknown>>).filter((a) => a && isSlotName(a.slot) && typeof a.turn === 'number').map((a) => ({ slot: a.slot as SlotName, turn: a.turn as number })).slice(-20)
    : []
  const seen = Array.isArray(r.seen) ? (r.seen as unknown[]).filter((x): x is string => typeof x === 'string' && x.length <= 80).slice(-20) : []
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
  return { v: 1, scope, turn: num(r.turn), version: num(r.version), slots, asked, seen }
}

const TERRAIN_HILLS = /(?<![\p{L}])(?:hills?|hilly|pahad(?:i)?|pahaad|पहाड़(?:ी)?|पर्वतीय)(?![\p{L}])/iu
const TERRAIN_PLAINS = /(?<![\p{L}])(?:plains?|maidan(?:i)?|मैदान(?:ी)?)(?![\p{L}])/iu
const EDITION = /(?<![\d])((?:19|20)\d{2})(?![\d])\s*(?:edition|bylaws?|bye-?laws?|version|regulations?|wale|वाले|के बायलॉज़)|(?:edition|bylaws?|bye-?laws?|version|regulations?)\s*(?:of\s*)?((?:19|20)\d{2})(?![\d])/iu

/** The slots one user turn gives. */
export function parseTurn(text: string): Partial<Record<SlotName, SlotValue>> {
  const out: Partial<Record<SlotName, SlotValue>> = {}
  const places = placesIn(text)
  if (places.states.length === 1) {
    out.state = places.states[0]!
    const city = places.matches.find((m) => m.city)?.city
    if (city) out.city = city
  }
  const q = analyzeQuery(text)
  if (q.uses.length) out.use = q.uses[0]!
  if (q.area !== null) out.plot_area = q.area
  if (q.road !== null) out.road_width = q.road
  if (q.height !== null) out.height = q.height
  if (TERRAIN_HILLS.test(text)) out.terrain = 'hills'
  else if (TERRAIN_PLAINS.test(text)) out.terrain = 'plains'
  const e = EDITION.exec(text)
  if (e) out.edition_date = e[1] ?? e[2]!
  return out
}

/** Slots tied to the state: cleared when the state changes. */
const TIED_TO_STATE: readonly SlotName[] = ['city', 'edition_date', 'terrain']

const LABEL: Record<SlotName, [string, string]> = {
  state: ['state', 'राज्य'],
  city: ['city', 'शहर'],
  use: ['use', 'उपयोग'],
  plot_area: ['plot area', 'प्लॉट क्षेत्रफल'],
  road_width: ['road width', 'सड़क की चौड़ाई'],
  height: ['height', 'ऊँचाई'],
  terrain: ['terrain', 'भू-भाग'],
  edition_date: ['edition', 'संस्करण'],
}
export const slotLabel = (s: SlotName, hindi: boolean) => LABEL[s][hindi ? 1 : 0]

export function showValue(s: SlotName, v: SlotValue): string {
  if (s === 'plot_area') return `${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })} sq m`
  if (s === 'road_width' || s === 'height') return `${v} m`
  return String(v).replace(/_/g, ' ')
}

export interface SlotChange { slot: SlotName; from: SlotValue | null; to: SlotValue | null }

export interface ApplyOptions {
  /** The client's id of this turn: a duplicate submit is applied once. */
  turnId?: string
  /** The Bylaws tab's State dropdown: a user-given slot. */
  dropdownState?: string
}

export interface ApplyResult {
  state: ClarifyState
  changes: SlotChange[]
  /** One line naming a replaced value ("Using road width 12 m instead of 9 m."), or ''. */
  echo: string
  duplicate: boolean
}

/** Fill the slots from one user turn. Pure: returns a new state. */
export function applyTurn(prev: ClarifyState, text: string, opts: ApplyOptions = {}, hindi = /\p{Script=Devanagari}/u.test(text)): ApplyResult {
  if (opts.turnId && prev.seen.includes(opts.turnId)) return { state: prev, changes: [], echo: '', duplicate: true }
  const turn = prev.turn + 1
  const slots: ClarifyState['slots'] = { ...prev.slots }
  const changes: SlotChange[] = []
  const parsed = parseTurn(text)
  const given: Array<[SlotName, SlotValue, SlotSource]> = Object.entries(parsed).map(([k, v]) => [k as SlotName, v as SlotValue, 'user'])
  if (opts.dropdownState && parsed.state === undefined) given.unshift(['state', opts.dropdownState, 'dropdown'])
  let asked = prev.asked
  for (const [slot, value, source] of given) {
    const old = slots[slot]
    if (old && old.value === value) continue
    if (slot === 'state' && old && old.value !== value) {
      // A new state: what belonged to the old one goes; nothing else is touched.
      for (const t of TIED_TO_STATE) {
        if (slots[t] && parsed[t] === undefined) {
          changes.push({ slot: t, from: slots[t]!.value, to: null })
          delete slots[t]
        }
      }
      asked = asked.filter((a) => !TIED_TO_STATE.includes(a.slot))
    }
    slots[slot] = { value, source, turn }
    changes.push({ slot, from: old?.value ?? null, to: value })
  }
  const replaced = changes.filter((c) => c.from !== null && c.to !== null)
  const echo = replaced.length
    ? replaced.map((c) => hindi
      ? `${slotLabel(c.slot, true)} ${showValue(c.slot, c.from!)} की जगह ${showValue(c.slot, c.to!)} लिया जा रहा है।`
      : `Using ${slotLabel(c.slot, false)} ${showValue(c.slot, c.to!)} instead of ${showValue(c.slot, c.from!)}.`).join(' ')
    : ''
  const seen = opts.turnId ? [...prev.seen, opts.turnId].slice(-20) : prev.seen
  const state: ClarifyState = { ...prev, turn, version: prev.version + (changes.length ? 1 : 0), slots, asked, seen }
  return { state, changes, echo, duplicate: false }
}

/** Record that a question about `slot` was asked this turn. */
export function recordAsk(s: ClarifyState, slot: SlotName): ClarifyState {
  return { ...s, version: s.version + 1, asked: [...s.asked, { slot, turn: s.turn }] }
}

/** Has the user (or the dropdown) given this slot? Inferred or retrieved values do not count. */
export function knownByUser(s: ClarifyState, slot: SlotName): boolean {
  const x = s.slots[slot]
  return !!x && (x.source === 'user' || x.source === 'dropdown')
}

export type CommitResult = { ok: true; state: ClarifyState } | { ok: false; conflicts: SlotChange[]; stored: ClarifyState }

const valueOf = (s: ClarifyState, k: SlotName) => s.slots[k]?.value ?? null

/**
 * Write `next`, computed from `base`, over what is stored now. Two tabs
 * answering different questions: when the stored state moved on since
 * `base`, slots only one side changed are merged, and a slot both sides
 * changed to different values is a conflict (the user is asked once).
 */
export function commitState(stored: ClarifyState | null, base: ClarifyState, next: ClarifyState): CommitResult {
  if (!stored || stored.version === base.version) return { ok: true, state: next }
  const conflicts: SlotChange[] = []
  const slots: ClarifyState['slots'] = { ...stored.slots }
  for (const k of SLOT_NAMES) {
    const b = valueOf(base, k), mine = valueOf(next, k), theirs = valueOf(stored, k)
    const mineChanged = mine !== b, theirsChanged = theirs !== b
    if (!mineChanged) continue
    if (theirsChanged && theirs !== mine) { conflicts.push({ slot: k, from: theirs, to: mine }); continue }
    if (next.slots[k]) slots[k] = next.slots[k]
    else delete slots[k]
  }
  if (conflicts.length) return { ok: false, conflicts, stored }
  const asked = [...stored.asked, ...next.asked.filter((a) => !stored.asked.some((x) => x.slot === a.slot && x.turn === a.turn))]
  const seen = [...new Set([...stored.seen, ...next.seen])].slice(-20)
  return { ok: true, state: { ...stored, slots, asked, seen, turn: Math.max(stored.turn, next.turn), version: stored.version + 1 } }
}

/** The one question for a conflict: which value to keep. */
export function conflictQuestion(conflicts: SlotChange[], hindi: boolean): string {
  const show = (c: SlotChange, v: SlotValue | null) => (v === null ? (hindi ? 'कुछ नहीं' : 'none') : showValue(c.slot, v))
  const parts = conflicts.map((c) => `${slotLabel(c.slot, hindi)}: ${show(c, c.from)} / ${show(c, c.to)}`)
  return hindi
    ? `दो अलग उत्तर मिले (${parts.join('; ')})। कौन-सा सही है?`
    : `I got two different answers (${parts.join('; ')}). Which one is right?`
}
