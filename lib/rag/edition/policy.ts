/**
 * Edition awareness (T4, quality-fix program; plan ST2.05 version resolver,
 * first step), behind RAG_EDITION_POLICY (default off = behaviour on main).
 *
 * Diagnosis (program\evidence\QUALITY-FIX\T4\diagnosis.md, 172 BY-DEV
 * version items): when the registry marks the older edition superseded the
 * search already keeps it out; the losses are
 *   - an AMENDMENT (G.O., notification, amendment rules) that changes a base
 *     edition still in force: the long base text outranks the short slip
 *     (68 items), and retrieval v2 even halves the amendment's score because
 *     the registry projection never makes an amendment "latest in family"
 *     (79 gold documents);
 *   - a question naming an edition's year that is not read as asking for it.
 *
 * Policy, when on:
 *   1. older edition = superseded in the registry, nothing else ("not latest"
 *      is how the projection marks an amendment in force, lib/registry/payload.ts);
 *   2. amendment pull-in: a base edition among the hits whose amending
 *      documents have no hit gets their best passage (one extra search scoped
 *      to them, same question, same score floor) right before its own first
 *      passage; the list keeps its length;
 *   3. a year in the question that is a superseded edition's year in scope
 *      makes it a history question (both editions searched, labelled);
 *   4. an amendment's passages and source line say what they amend and that
 *      they are in force.
 * Pure functions; the hooks are in lib/rag/versions.ts and lib/rag/v2/versions-v2.ts.
 */
import { parseSwitch } from '@/lib/config/flags'

import type { VersionIndex } from '../versions'

export type Env = Record<string, string | undefined>

let reportedBadValue: string | undefined

/** RAG_EDITION_POLICY by the flag grammar; a value outside it is logged (once per value) and read as off. */
export function editionPolicyEnabled(env: Env = process.env): boolean {
  try {
    return parseSwitch(env.RAG_EDITION_POLICY, 'RAG_EDITION_POLICY')
  } catch (e) {
    if (reportedBadValue !== env.RAG_EDITION_POLICY) {
      reportedBadValue = env.RAG_EDITION_POLICY
      console.error(`[rag] ${(e as Error).message}; edition policy off`)
    }
    return false
  }
}

/** Under the policy an older edition is one the registry says is superseded. */
export function isSupersededEdition(p: { superseded?: boolean | null }): boolean {
  return p.superseded === true
}

type Doc = NonNullable<ReturnType<VersionIndex['get']>>

const dateKey = (v: Doc): string => v.effectiveFrom ?? (v.year ? `${v.year}-01-01` : '')

/**
 * Documents in force that change `path`: those named in its amendedByNames,
 * and newer members of its family that are not superseded. Copies and the
 * document itself are left out. Nothing for a superseded document.
 */
export function amendersOf(index: VersionIndex, path: string): Set<string> {
  const base = index.get(path)
  const out = new Set<string>()
  if (!base || base.superseded) return out
  const named = new Set(base.amendedByNames)
  const mine = dateKey(base)
  for (const [p, v] of index) {
    if (p === path || v.copyOf || v.superseded) continue
    const newerInFamily = v.familyId === base.familyId && !!mine && dateKey(v) > mine
    if (named.has(v.fileName) || newerInFamily) out.add(p)
  }
  return out
}

/** File names of the editions in force that `path` changes (the family's edition, or a document naming it), for labels. */
export function amendsOf(index: VersionIndex, path: string): string[] {
  const me = index.get(path)
  if (!me || me.superseded || me.latestInFamily) return []
  const out: string[] = []
  for (const [p, v] of index) {
    if (p === path || v.copyOf || out.includes(v.fileName)) continue
    // The edition (or a document naming it as its amendment), not every earlier amendment of the family.
    if (!v.latestInFamily && !v.amendedByNames.includes(me.fileName)) continue
    if (amendersOf(index, p).has(path)) out.push(v.fileName)
  }
  return out
}

/** Amending documents (inside `scope` when given) of the bases among `hits` that have no hit of their own. */
export function pullTargets(index: VersionIndex, hits: Array<{ path: string }>, scope: Set<string> | undefined): Set<string> {
  const present = new Set(hits.map((h) => h.path))
  const out = new Set<string>()
  for (const path of present) {
    const amenders = [...amendersOf(index, path)].filter((p) => !scope || scope.has(p))
    if (!amenders.length || amenders.some((p) => present.has(p))) continue
    for (const p of amenders) out.add(p)
  }
  return out
}

/** Most amending passages one search may add. */
export const MAX_PULLED = 2

/**
 * `found` (hits of the amending documents, best first) put into `hits`: for
 * each base in hit order, the best found passage of one of its amenders right
 * before the base's first passage. The list keeps its length (the tail goes).
 */
export function insertAmendments<T extends { path: string; chunkIndex: number }>(hits: T[], found: T[], index: VersionIndex, max = MAX_PULLED): T[] {
  if (!found.length || !hits.length) return hits
  const out = [...hits]
  const used = new Set<string>()
  const bases = [...new Set(hits.map((h) => h.path))]
  let added = 0
  for (const base of bases) {
    if (added >= max) break
    const amenders = amendersOf(index, base)
    if (!amenders.size || out.some((h) => amenders.has(h.path))) continue
    const pick = found.find((f) => amenders.has(f.path) && !used.has(`${f.path}\u0000${f.chunkIndex}`))
    if (!pick) continue
    used.add(`${pick.path}\u0000${pick.chunkIndex}`)
    out.splice(out.findIndex((h) => h.path === base), 0, pick)
    added++
  }
  return out.slice(0, hits.length)
}

const YEAR = /(?<![\d.])(19[5-9]\d|20[0-4]\d)(?![\d.])/g

/** Four-digit years (1950-2049) the question names, in order, once each. */
export function namedYears(question: string): number[] {
  return [...new Set([...question.normalize('NFKC').matchAll(YEAR)].map((m) => Number(m[1])))]
}

/** The question names the year of a superseded edition among `paths` (then both editions are searched). */
export function namesOlderEdition(question: string, index: VersionIndex, paths: string[]): boolean {
  const years = new Set(namedYears(question))
  if (!years.size) return false
  return paths.some((p) => {
    const v = index.get(p)
    if (!v?.superseded) return false
    const y = v.year ?? (v.effectiveFrom ? Number(v.effectiveFrom.slice(0, 4)) : null)
    return y !== null && years.has(y)
  })
}
