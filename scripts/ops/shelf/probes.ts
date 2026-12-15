/**
 * SHELF-PROBE generation (plan ST0.11.03 (1); 05 SHELF-PROBE; RT2-17, RT3-08, RT4-15).
 *
 * For every shelf entry: paraphrases (expected: served) and near-misses that
 * change EXACTLY ONE of state, edition, parameter (plot area / road width /
 * band) or use (expected: NOT served). Paraphrases are written by a Claude
 * agent session and passed in (`paraphrases`); near-misses are built here,
 * deterministically, from the entry's annotated slots: the slot's surface
 * text in the question is replaced by another value, or, when the question
 * does not name that slot, a phrase naming a different value is appended.
 * Every near-miss records the one slot it changed (from -> to), so the test
 * "differs in exactly one perturbation field" is a property of the output.
 *
 * Minimum per entry before it may serve (RT4-15): >= 8 near-misses and >= 2
 * per axis. The generator makes NEAR_MISS_PER_AXIS (3) per axis = 12.
 */
import { createHash } from 'node:crypto'

export const AXES = ['state', 'edition', 'parameter', 'use'] as const
export type Axis = (typeof AXES)[number]

export const MIN_NEAR_MISS_PER_ENTRY = 8
export const MIN_PER_AXIS = 2
export const NEAR_MISS_PER_AXIS = 3

export interface Slot {
  /** Canonical value, e.g. "Uttarakhand", "2016", "200 sq m", "residential". */
  value: string
  /** The exact text in the question that names it; absent when the question does not name it. */
  surface?: string
}

export interface AnnotatedEntry {
  entryId: string
  question: string
  slots: Partial<Record<Axis, Slot>>
  paraphrases?: string[]
}

export interface Probe {
  probeId: string
  entryId: string
  kind: 'paraphrase' | 'near_miss'
  question: string
  /** The slot values this probe asks about. */
  slots: Partial<Record<Axis, string>>
  axis?: Axis
  from?: string
  to?: string
}

const STATES = ['Uttarakhand', 'Uttar Pradesh', 'Himachal Pradesh', 'Delhi', 'Haryana', 'Punjab', 'Rajasthan', 'Madhya Pradesh', 'Maharashtra', 'Bihar']
const USES = ['residential', 'commercial', 'industrial', 'institutional', 'mixed use', 'group housing']

/** Seeded PRNG (mulberry32): same seed, same probes. */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function seedOf(text: string): number {
  return parseInt(createHash('sha256').update(text).digest('hex').slice(0, 8), 16)
}

/** Other values for one axis, deterministic, never equal to the current value. */
export function alternatives(axis: Axis, current: string | undefined, count: number, rand: () => number): string[] {
  const cur = (current ?? '').trim()
  let pool: string[]
  if (axis === 'state') pool = STATES.filter((s) => s.toLowerCase() !== cur.toLowerCase())
  else if (axis === 'use') pool = USES.filter((u) => u.toLowerCase() !== cur.toLowerCase())
  else if (axis === 'edition') {
    const y = Number(cur.match(/\d{4}/)?.[0] ?? 2016)
    pool = [y - 8, y - 5, y - 3, y + 2, y + 4].map(String).filter((v) => !cur.includes(v))
  } else {
    const m = cur.match(/(\d+(?:\.\d+)?)\s*(.*)$/)
    const n = m ? Number(m[1]) : 200
    const unit = m && m[2] ? m[2] : 'sq m'
    pool = [0.25, 0.5, 2, 3.5, 6].map((f) => `${Number((n * f).toFixed(2))} ${unit}`.trim()).filter((v) => v !== cur)
  }
  const shuffled = [...pool].sort(() => rand() - 0.5)
  return shuffled.slice(0, count)
}

function phraseFor(axis: Axis, value: string): string {
  if (axis === 'state') return ` in ${value}`
  if (axis === 'edition') return ` as per the ${value} edition`
  if (axis === 'use') return ` for ${value} use`
  return ` for a ${value} plot`
}

function withSlot(entry: AnnotatedEntry, axis: Axis, to: string): string {
  const slot = entry.slots[axis]
  if (slot?.surface && entry.question.includes(slot.surface)) return entry.question.replace(slot.surface, to)
  const q = entry.question.replace(/\s*\?\s*$/, '')
  return `${q}${phraseFor(axis, to)}?`
}

const baseSlots = (e: AnnotatedEntry): Partial<Record<Axis, string>> =>
  Object.fromEntries(AXES.filter((a) => e.slots[a]).map((a) => [a, e.slots[a]!.value]))

export function generateProbes(entry: AnnotatedEntry, seed = 1, perAxis = NEAR_MISS_PER_AXIS): Probe[] {
  const rand = rng(seed ^ seedOf(entry.entryId))
  const slots = baseSlots(entry)
  const out: Probe[] = []
  const seen = new Set<string>([entry.question.trim().toLowerCase()])
  ;(entry.paraphrases ?? []).forEach((p, i) => {
    const key = p.trim().toLowerCase()
    if (!key || seen.has(key)) return
    seen.add(key)
    out.push({ probeId: `${entry.entryId}:p${i + 1}`, entryId: entry.entryId, kind: 'paraphrase', question: p.trim(), slots })
  })
  for (const axis of AXES) {
    const from = entry.slots[axis]?.value
    let k = 0
    for (const to of alternatives(axis, from, perAxis + 2, rand)) {
      if (k >= perAxis) break
      const q = withSlot(entry, axis, to)
      const key = q.trim().toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      k++
      out.push({ probeId: `${entry.entryId}:${axis}${k}`, entryId: entry.entryId, kind: 'near_miss', question: q, slots: { ...slots, [axis]: to }, axis, from: from ?? '(unstated)', to })
    }
  }
  return out
}

/** Which slots two probes' slot maps differ in. */
export function changedAxes(a: Partial<Record<Axis, string>>, b: Partial<Record<Axis, string>>): Axis[] {
  return AXES.filter((x) => (a[x] ?? '').toLowerCase() !== (b[x] ?? '').toLowerCase())
}

export interface EntryCoverage {
  nearMiss: number
  paraphrase: number
  perAxis: Record<Axis, number>
  /** True when the entry has enough near-misses to be allowed to serve. */
  servable: boolean
}

/** Per-entry coverage; an entry below the minimum is "not served" (RT4-15). */
export function coverage(entryIds: string[], probes: Probe[]): Map<string, EntryCoverage> {
  const out = new Map<string, EntryCoverage>()
  for (const id of entryIds) {
    const mine = probes.filter((p) => p.entryId === id)
    const perAxis = Object.fromEntries(AXES.map((a) => [a, mine.filter((p) => p.kind === 'near_miss' && p.axis === a).length])) as Record<Axis, number>
    const nearMiss = mine.filter((p) => p.kind === 'near_miss').length
    out.set(id, {
      nearMiss, paraphrase: mine.filter((p) => p.kind === 'paraphrase').length, perAxis,
      servable: nearMiss >= MIN_NEAR_MISS_PER_ENTRY && AXES.every((a) => perAxis[a] >= MIN_PER_AXIS),
    })
  }
  return out
}

/** Seeded 10% sample for the architect's spot check (at least 1 probe). */
export function spotCheckSample(probes: Probe[], seed: number, share = 0.1): Probe[] {
  const rand = rng(seed)
  const n = Math.max(1, Math.ceil(probes.length * share))
  return [...probes].map((p) => ({ p, r: rand() })).sort((a, b) => a.r - b.r).slice(0, n).map((x) => x.p)
}
