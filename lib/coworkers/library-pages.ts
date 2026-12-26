/**
 * The pages of learned documents that fit a question best, with the lines that made them fit. A figure stands on a page,
 * not in a chapter: this leads straight to it, also where the short rules of a chapter left it out.
 */
import type { Query } from './db'
import { cutParts, PartSearch, stems, type FileText } from './file-parts'
import { MAY_USE } from './library'
import type { Person } from './passkeys'
import { sameMeaning } from './skill-words'

export interface PageHit { file: number; page: number; passage: string }
const PASSAGE = 320

/** Words of laws and conditions that mean the same, as people ask them and as the paper says them. */
const LAW = [
  'day days din dino दिन दिनों दिवस', 'month months mahina mahine maah माह महीना महीने मास', 'year years saal varsh baras वर्ष वर्षों साल',
  'valid validity duration period avadhi vaidh अवधि वैध वैधता', 'renewal renew renewed navinikaran navikaran नवीनीकरण नवीकरण', 'certificate praman pramanpatra noc प्रमाण पत्र प्रमाणपत्र',
  'fine penalty punishable punishment imprisonment jurmana saja saza dand kaid जुर्माना शास्ति दंड दण्ड दंडनीय सजा कारावास अर्थदण्ड', 'appeal appellate apeal अपील अपीलीय', 'compound compounded compounding settle settled शमन',
  'fire aag agni आग अग्नि अग्निशमन', 'safety suraksha सुरक्षा', 'officer adhikari अधिकारी', 'appoint appointed appointment niyukt niyukti नियुक्त नियुक्ति', 'building buildings premises bhavan imarat makan भवन भवनों इमारत परिसर',
  'height unchai ऊंचाई ऊँचाई', 'rule rules niyam prescribed नियम नियमों विहित', 'fee fees charge charges shulk फीस शुल्क प्रभार', 'owner malik swami स्वामी मालिक', 'false jhoothi jhuti मिथ्या झूठी झूठा', 'means meaning matlab arth मतलब अर्थ तात्पर्य',
  'deposit security earnest emd jamanat धरोहर जमानत अग्रिम', 'deadline last antim date tithi अंतिम अन्तिम तिथि दिनांक', 'bidder tenderer contractor nividadata thekedar निविदादाता बोलीदाता ठेकेदार', 'payment bhugtan भुगतान', 'warranty defect liability maintenance guarantee गारंटी',
].map((l) => { const words = l.split(' '); return { words, stems: new Set(words.flatMap(stems)) } })
const otherWords = (question: string): string[] => { const asked = stems(question); return [...sameMeaning(question), ...LAW.filter((g) => asked.some((w) => g.stems.has(w))).flatMap((g) => g.words)] }

/** What the question is about: for each of its words, all words that say the same. */
const ideasOf = (question: string): Array<Set<string>> => [...new Set(question.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])].flatMap((w) => { const own = stems(w); return own.length === 0 ? [] : [new Set([...own, ...otherWords(w).flatMap(stems)])] })
/** A page that speaks of all of it goes before one that says a single word of it often. */
const ALL_OF_IT = 0.5

/** A list of contents names every subject without saying anything about it. */
function isContents(text: string, page: number): boolean {
  const lines = text.split('\n').filter((l) => l.trim() !== '')
  return page <= 12 && lines.filter((l) => /(?:\S\s+|\.{2,}|…)\d{1,3}\s*$/.test(l)).length >= Math.max(8, lines.length * 0.25)
}

/** The lines of a piece that hold the most of the question. */
function linesFor(text: string, want: ReadonlySet<string>): string {
  const clean = text.replace(/^\[page \d+\]$/gm, '').replace(/\s+/g, ' ').trim()
  const said = clean.match(/[^.;।:]+[.;।:]*\s*/gu) ?? [clean]
  let best = { n: -1, text: clean.slice(0, PASSAGE) }
  for (let i = 0; i < said.length; i++) {
    let t = said[i]!
    for (let k = i + 1; k < said.length && t.length + said[k]!.length <= PASSAGE; k++) t += said[k]
    const n = new Set(stems(t).filter((w) => want.has(w))).size
    if (n > best.n) best = { n, text: t.trim().slice(0, PASSAGE) }
  }
  return best.text
}

/** Up to `most` pages, the best first; each page once. The words asked count twice as much as others that mean the same. */
export function rankPages(files: readonly FileText[], question: string, most = 5): PageHit[] {
  const parts = cutParts(files)
  const search = new PartSearch(files, parts)
  const asked = new Set(stems(question))
  const score = new Map<number, number>()
  for (const words of [[], otherWords(question)]) for (const r of search.best(question, words)) score.set(r.part, (score.get(r.part) ?? 0) + r.score)
  const named = files.map((f) => 1 + 0.3 * new Set(stems(f.name).filter((w) => asked.has(w) && /\p{L}/u.test(w))).size)
  const ideas = ideasOf(question)
  const covers = (text: string): number => { const has = new Set(stems(text)); return ideas.filter((i) => [...i].some((w) => has.has(w))).length / Math.max(1, ideas.length) }
  const pages = new Map<string, { file: number; page: number; part: number; score: number }>()
  for (const [i, s] of score) {
    const p = parts[i]!
    const page = Number(/^page (\d+)$/.exec(p.place)?.[1] ?? 0)
    if (page === 0) continue
    const at = `${p.file} ${page}`
    const now = s * named[p.file]! * (1 - ALL_OF_IT + ALL_OF_IT * covers(files[p.file]!.text.slice(p.from, p.to)))
    if (now > (pages.get(at)?.score ?? 0)) pages.set(at, { file: p.file, page, part: i, score: now })
  }
  const wholePage = (file: number, page: number): string => parts.filter((p) => p.file === file && p.place === `page ${page}`).map((p) => files[file]!.text.slice(p.from, p.to)).join('\n')
  const want = new Set([...asked, ...otherWords(question).flatMap(stems)])
  return [...pages.values()].sort((a, b) => b.score - a.score).slice(0, most * 3)
    .map((h) => (isContents(wholePage(h.file, h.page), h.page) ? { ...h, score: h.score / 2 } : h)).sort((a, b) => b.score - a.score || a.file - b.file || a.page - b.page).slice(0, most)
    .map(({ file, page, part }) => ({ file, page, passage: linesFor(files[file]!.text.slice(parts[part]!.from, parts[part]!.to), want) }))
}

/** Read at most this much of all documents for one question: the parts that hold the most of its words. */
const PARTS_READ = 200
export interface BookPageHit { book: string; name: string; page: number; passage: string }
interface StoredPart { book: string; name: string; from: number; to: number; text: string }
/** The pages of a stored chapter. A mark that is not the next page of this chapter is something the paper says itself. */
function pagesOf(p: StoredPart): Array<{ page: number; text: string }> {
  const out = [{ page: p.from, text: '' }]
  let at = 0
  for (const m of p.text.matchAll(/^\[(?:page|piece) (\d+)\]$/gm)) {
    const [page, last] = [Number(m[1]), out[out.length - 1]!]
    if (page > p.to || page < last.page || (page === last.page && last.text + p.text.slice(at, m.index).trim() !== '')) continue
    last.text += p.text.slice(at, m.index)
    if (page > last.page) out.push({ page, text: '' })
    at = m.index + m[0].length
  }
  out[out.length - 1]!.text += p.text.slice(at)
  return out
}
/** Only some chapters of a document are read, so its pages have gaps: they are counted anew here, and `real` says which is which. */
function asFile(id: string, parts: readonly StoredPart[]): { file: FileText; real: number[] } {
  const pages = new Map<number, string>()
  for (const p of parts.flatMap(pagesOf)) if (p.text.trim() !== '') pages.set(p.page, `${pages.get(p.page) ?? ''}${p.text}\n`)
  const real = [...pages.keys()].sort((a, b) => a - b)
  return { file: { id, name: parts[0]!.name, type: 'pdf', text: real.map((n, i) => `[page ${i + 1}]\n${pages.get(n)!}`).join('') }, real }
}

/** Over the exact words of every document this person may use. */
export async function pagesInBooks(q: Query, who: Person, question: string, only: string | null = null): Promise<BookPageHit[]> {
  const asked = [...new Set(stems(question))].filter((w) => w.length > 1).slice(0, 20)
  const more = [...new Set(otherWords(question).flatMap(stems))].filter((w) => w.length > 2 && !asked.includes(w)).slice(0, 60)
  if (asked.length === 0) return []
  const rows = await q<StoredPart>(
    `SELECT b."id" AS "book", b."name", p."from", p."to", p."text" FROM "CoworkerBookPart" p JOIN "CoworkerBook" b ON b."id" = p."bookId"
       CROSS JOIN LATERAL (SELECT lower(p."text") AS "t") l
       CROSS JOIN LATERAL (SELECT (SELECT 2 * count(*) FROM unnest($4::text[]) w WHERE position(w IN l."t") > 0) + (SELECT count(*) FROM unnest($5::text[]) w WHERE position(w IN l."t") > 0) AS "n") k
     WHERE ${MAY_USE} AND ($3::text IS NULL OR b."id" = $3) AND k."n" > 0 ORDER BY k."n" DESC, b."id", p."no" LIMIT ${PARTS_READ}`, who.orgId, who.userId, only, asked, more)
  const books = [...new Set(rows.map((r) => r.book))].map((id) => asFile(id, rows.filter((r) => r.book === id)))
  return rankPages(books.map((b) => b.file), question).map((h) => { const b = books[h.file]!; return { book: b.file.id, name: b.file.name, page: b.real[h.page - 1]!, passage: h.passage } })
}
