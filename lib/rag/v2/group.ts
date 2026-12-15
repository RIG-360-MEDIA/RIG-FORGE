/**
 * Copies count once (plan ST1.03.02; RC-S2: duplicates crowded the top 8 for
 * 59% of questions).
 *
 * Candidates are grouped by `textHash` (the build's NFKC-normalised SHA-256;
 * computed here the same way for points built before the field existed),
 * then near-copies a hash misses (a copy cut a few words earlier or later,
 * copies.ts from PR-B) join the group they copy. A group keeps one
 * representative, chosen by:
 *   1. the document of the state the user chose (dropdown or conversation);
 *   2. the document of the state the question names;
 *   3. in force (notified, amended) over unknown, over draft / model / guide;
 *   4. the newest in its family (year).
 * The group carries every member's docId and state ("same text also in").
 */
import { createHash } from 'crypto'

import { documentPriority } from '../query-match'
import { documentYear } from '../years'
import { copyOf, words } from './copies'
import type { Candidate, RetrievedUnit, UnitPayload } from './types'

/** Same definition as services/rag-core/rag_core/collection_build.py text_hash. */
export function textHashOf(text: string): string {
  const t = (text ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()
  return createHash('sha256').update(t, 'utf8').digest('hex')
}

export interface GroupContext {
  /** The state the user chose (dropdown or a previous turn). */
  chosenState?: string
  /** States the question names. */
  namedStates?: string[]
}

const NOT_IN_FORCE = new Set(['superseded', 'withdrawn'])
const PROPOSED = new Set(['draft', 'model', 'guidance'])

/** 3 in force, 2 unknown, 1 draft / model / guide, 0 superseded or withdrawn. */
export function statusRank(p: UnitPayload): number {
  const s = (p.status ?? 'unknown').toLowerCase()
  if (NOT_IN_FORCE.has(s) || p.superseded) return 0
  if (PROPOSED.has(s) || p.docType === 'model_regulation' || p.docType === 'guidance') return 1
  // Without a registry status the file name decides (models, drafts, guides rank low).
  if (s === 'unknown') return documentPriority(p.fileName) <= 1 ? 1 : 2
  return 3
}

const yearOf = (p: UnitPayload) => p.year ?? documentYear(p.path) ?? 0

/** < 0 when `a` should represent the group rather than `b`. */
export function compareRepresentative(a: UnitPayload, b: UnitPayload, ctx: GroupContext): number {
  const chosen = (p: UnitPayload) => (ctx.chosenState && p.jurisdictionState === ctx.chosenState ? 1 : 0)
  const named = (p: UnitPayload) => (p.jurisdictionState && ctx.namedStates?.includes(p.jurisdictionState) ? 1 : 0)
  return chosen(b) - chosen(a) || named(b) - named(a) || statusRank(b) - statusRank(a) || yearOf(b) - yearOf(a)
}

export interface Scored {
  candidate: Candidate
  fused: number
  passes: Array<'scoped' | 'unscoped'>
}

const SIZE_SLACK = 6 // copies.ts allows a length difference of 2 x EDGE words

/**
 * Group a fused, best-first list. A group's rank is its best member's; its
 * representative follows the rule above. `nearCopies` (default on) also
 * merges copies whose hashes differ.
 */
export function groupCandidates(ordered: Scored[], ctx: GroupContext, nearCopies = true): RetrievedUnit[] {
  const groups: Array<{ hash: string; words: string[]; members: Scored[] }> = []
  const byHash = new Map<string, number>()
  for (const s of ordered) {
    const p = s.candidate.payload
    const hash = p.textHash || textHashOf(p.text)
    let at = byHash.get(hash)
    let w: string[] | null = null
    if (at === undefined && nearCopies) {
      w = words(p.text)
      at = groups.findIndex((g) => Math.abs(g.words.length - w!.length) <= SIZE_SLACK && copyOf(w!, g.words))
      if (at < 0) at = undefined
    }
    if (at === undefined) {
      at = groups.length
      groups.push({ hash, words: w ?? words(p.text), members: [] })
    }
    byHash.set(hash, at)
    groups[at]!.members.push(s)
  }
  return groups.map((g, i) => {
    const members = [...g.members].sort((a, b) => compareRepresentative(a.candidate.payload, b.candidate.payload, ctx))
    const rep = members[0]!
    const best = g.members[0]!
    const passes = [...new Set(g.members.flatMap((m) => m.passes))]
    return {
      pointId: rep.candidate.pointId,
      payload: rep.candidate.payload,
      textHash: g.hash,
      docIds: [...new Set(members.map((m) => m.candidate.payload.docId ?? m.candidate.payload.path))],
      states: [...new Set(members.map((m) => m.candidate.payload.jurisdictionState).filter((x): x is string => !!x))],
      members: members.map((m) => m.candidate.payload),
      passes,
      scores: {
        ...(best.candidate.dense !== undefined ? { dense: best.candidate.dense } : {}),
        ...(best.candidate.sparse !== undefined ? { sparse: best.candidate.sparse } : {}),
        fused: best.fused,
        final: best.fused,
      },
      fusedRank: i + 1,
    }
  })
}

/** Duplicate share among the first n units (M-RET-05): units whose text repeats an earlier one. */
export function duplicateShare(units: Array<{ textHash: string }>, n = 10): number {
  const top = units.slice(0, n)
  if (!top.length) return 0
  const seen = new Set<string>()
  let dup = 0
  for (const u of top) {
    if (seen.has(u.textHash)) dup++
    seen.add(u.textHash)
  }
  return dup / top.length
}
