/**
 * The client's acceptance checks for "answers from the latest document"
 * (issue brief 30 Nov 2026, section 4), as code, so scripts/eval-run.ts
 * scores every acceptance item the same way:
 *
 *   1. Answer taken from the latest applicable document      100% of items
 *      (retrieval: the first passage given to the model is from it;
 *       answer: the document it cites first is it, and the figure is right)
 *   2. Figures not present in any cited passage               zero
 *   3. Document name and date stated in the answer            every answer
 *   4. Older version shown only when asked, or marked "Superseded"   every case
 *
 * Pure functions on the answer text and the passages the model was shown.
 */
import { scoreNumeric, type GoldUnit } from './scorers'
import { unverifiedFigures, type NumberSource } from '@/lib/rag/verify-numbers'

export interface AcceptanceItem {
  question: string
  /** The latest applicable document and its figure. */
  latestFile: string
  expectedValue?: string
  unit?: GoldUnit
  /** The older document that disagrees. */
  olderFile?: string
  /** The question asks for history / comparison: the older one may be shown. */
  asksHistory?: boolean
  /**
   * The same document under other names (byte-identical copies in the
   * library, e.g. one PDF in two folders under two names). A passage or
   * citation of a copy is a passage or citation of the document itself.
   */
  latestCopies?: string[]
  olderCopies?: string[]
}

export interface ShownPassage extends NumberSource {
  fileName: string
  superseded?: boolean
  /** The documents that amend this one, as labelled for the model ("AMENDED by ..."). */
  amendedBy?: string[]
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The file is the latest document or a same-content copy of it. */
export function isLatestDocument(fileName: string, item: AcceptanceItem): boolean {
  return [item.latestFile, ...(item.latestCopies ?? [])].some((f) => same(fileName, f))
}

/** The file is the older document or a same-content copy of it. */
export function isOlderDocument(fileName: string, item: AcceptanceItem): boolean {
  return !!item.olderFile && [item.olderFile, ...(item.olderCopies ?? [])].some((f) => same(fileName, f))
}

/**
 * Same-content copies of `fileName` by the registry's duplicate links
 * (evidence.review.duplicateOf: the path of the copy kept as the original),
 * followed both ways and transitively. The file itself is not in the result.
 */
export function sameContentCopies(rows: Array<{ path: string; fileName: string; duplicateOf: string | null }>, fileName: string): string[] {
  const byPath = new Map(rows.map((r) => [r.path, r]))
  const links = new Map<string, Set<string>>()
  const link = (a: string, b: string) => { links.set(a, (links.get(a) ?? new Set()).add(b)); links.set(b, (links.get(b) ?? new Set()).add(a)) }
  for (const r of rows) if (r.duplicateOf && byPath.has(r.duplicateOf)) link(r.path, r.duplicateOf)
  const seen = new Set(rows.filter((r) => same(r.fileName, fileName)).map((r) => r.path))
  const queue = [...seen]
  while (queue.length) {
    for (const next of links.get(queue.pop()!) ?? []) if (!seen.has(next)) { seen.add(next); queue.push(next) }
  }
  const names = new Set([...seen].map((p) => byPath.get(p)!.fileName).filter((n) => !same(n, fileName)))
  return [...names].sort()
}

/** Check 1, retrieval half: the first passage the model is given is from the latest document. */
export function firstPassageIsLatest(passages: ShownPassage[], item: AcceptanceItem): boolean {
  return !!passages[0] && isLatestDocument(passages[0].fileName, item)
}

/** The [n]s an answer cites, in order, within the passages shown. */
function citedIn(answer: string, shown: number): number[] {
  const out: number[] = []
  for (const m of answer.matchAll(/\[(\d{1,2})\]/g)) {
    const n = Number(m[1])
    if (n >= 1 && n <= shown && !out.includes(n)) out.push(n)
  }
  return out
}

/** The answer without its code-built source lines (they are checked by statesDocumentAndDate). */
export function answerBody(answer: string): string {
  return answer.replace(/^\*\*(?:Source|स्रोत):\*\*[^\n]*\n(?:\*\*(?:Older version cited|पुराना संस्करण):\*\*[^\n]*\n)*\n?/u, '')
}

/** Check 1, answer half: the document the answer cites first is the latest one, and its figure is the expected one. */
export function answeredFromLatest(answer: string, passages: ShownPassage[], item: AcceptanceItem): boolean {
  const first = citedIn(answerBody(answer), passages.length)[0]
  if (!first || !isLatestDocument(passages[first - 1]!.fileName, item)) return false
  if (!item.expectedValue) return true
  return scoreNumeric(answerBody(answer), { value: item.expectedValue, unit: item.unit ?? 'none' }).verdict === 'correct'
}

/** Check 2: figures in the answer not found in the passages their sentences cite (must be none). */
export function figuresNotInCitedPassages(answer: string, passages: ShownPassage[], question: string): string[] {
  return unverifiedFigures({ answer: answerBody(answer), passages, question }).map((f) => f.figure)
}

const DATE_IN_LINE = /\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(?:19|20)\d{2}\b|\b(?:19|20)\d{2}\b|\d{1,2}\s+\p{Script=Devanagari}+\s+(?:19|20)\d{2}/u

/** Check 3: the first line names the document the answer cites first and a date. */
export function statesDocumentAndDate(answer: string, passages: ShownPassage[]): boolean {
  const firstLine = answer.split('\n')[0] ?? ''
  const cited = citedIn(answerBody(answer), passages.length)[0] ?? 1
  const doc = passages[cited - 1]
  return !!doc && firstLine.includes(doc.fileName) && DATE_IN_LINE.test(firstLine.replace(doc.fileName, ''))
}

/** Check 4: an older document cited or named is asked for, or marked Superseded. */
export function olderShownOnlyIfAskedOrMarked(answer: string, passages: ShownPassage[], item: AcceptanceItem): boolean {
  if (item.asksHistory) return true
  const older = passages
    .map((p, i) => ({ p, n: i + 1 }))
    .filter(({ p }) => p.superseded || isOlderDocument(p.fileName, item))
  const cites = new Set(citedIn(answer, passages.length))
  const shown = older.filter(({ p, n }) => cites.has(n) || answer.includes(p.fileName))
  return shown.every(({ p }) => new RegExp(`${p.fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\n]*Superseded|Superseded[^\\n]*${p.fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(answer))
}

/** Check 4, retrieval half: no older-version passage reaches the model unmarked unless history was asked. */
export function olderPassagesMarked(passages: ShownPassage[], item: AcceptanceItem): boolean {
  if (item.asksHistory || !item.olderFile) return true
  // Marked: Superseded, or (an edition still in force where not amended) AMENDED by the latest document itself.
  return passages.filter((p) => isOlderDocument(p.fileName, item))
    .every((p) => p.superseded === true || (p.amendedBy ?? []).some((name) => isLatestDocument(name, item)))
}
