/** Learned documents as tools: look a rule up, open its page; and the two calls of a job that learns one. */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { all, list, maybe, N, T, YES } from './gives'
import { labelRank } from './labels'
import { bookLabel, bookPage, chapterOf, findInBooks, type Point } from './library'
import { pagesInBooks } from './library-pages'
import { learnDocument, MAX_POINTS, nextPart, writePart, type LearnFault } from './library-learn'
import { ours } from './planted'
import { defineAction, NotDoneError, type ToolDef } from './tools'

const book = z.string().min(1).max(60).describe('Id of the document, from library__find')
/** The short rules only show where to look. A figure comes from the page itself, so it is left out here. */
export const noFigures = (say: string): string => say.replace(/[\d०-९][\d०-९,]*(?:[./:-][\d०-९]+)*/g, '…')
const shown = (p: readonly Point[]): Array<{ rule: string; page: number }> => p.map((x) => ({ rule: noFigures(x.say), page: x.page }))
const FAULT: Readonly<Record<LearnFault, string>> = { empty: 'give it a name and one line about when to look in it', 'no-such-file': 'no-such-file', 'no-words-in-it': 'this kind of file has no words to learn', 'too-many': 'too many documents are being read already: try again later', 'no-such-model': 'the model of this job is switched off' }
const HOW = ours('Figures are left out here on purpose. Open the page with library__page before you state one.')

export function libraryTools(db: CoworkerDb, now: () => number = Date.now): ToolDef[] {
  return [{
    id: 'library', name: 'Learned documents', about: 'look up rules in documents the firm has learned, and learn a new one',
    actions: {
      find: defineAction({
        returns: all({ found: list({ document: T, name: T, chapter: N, title: T, pages: T, rules: list({ rule: T, page: N }) }), pages: list({ document: T, name: T, page: N, words: T }), note: T }),
        risk: 'R', describe: 'Find where learned documents (bylaws, standards, tender conditions) deal with something: the pages that fit best come first in `pages`, and the chapters in `found`. Ask it as a whole question. Open the page for the exact words.',
        args: z.strictObject({ words: z.string().trim().min(2).max(300).describe('The question, or what to look for'), document: book.optional().describe('Only in this one') }), summary: (a) => `Look up: ${a.words}`,
        run: async (a, c) => {
          const found = await db.tx((q) => findInBooks(q, c, a.words, a.document ?? null))
          const pages = await db.tx((q) => pagesInBooks(q, c, a.words, a.document ?? null))
          const labels = await db.tx((q) => Promise.all([...new Set([...found, ...pages].map((f) => f.book))].map((b) => bookLabel(q, c.orgId, b))))
          return { result: { found: found.map((f) => ({ document: f.book, name: f.name, chapter: f.chapter, title: f.title, pages: f.pages, rules: shown(f.points) })), pages: pages.map((p) => ({ document: p.book, name: p.name, page: p.page, words: noFigures(p.passage) })), note: found.length + pages.length > 0 ? HOW : 'Nothing was found. Try other words, or say that it was not found in the documents.' }, label: labels.some((l) => labelRank(l) > labelRank('work')) ? 'private' : 'work', outsideText: true }
        },
      }),
      chapter: defineAction({
        returns: all({ name: T, title: T, pages: T, about: T, rules: list({ rule: T, page: N }), note: T }),
        risk: 'R', describe: 'The short rules of one chapter with their pages. Open the page for the exact words.', args: z.strictObject({ document: book, chapter: z.number().int().min(1).max(1000).describe('Number from library__find') }), summary: (a) => `Look at chapter ${a.chapter}`,
        run: async (a, c) => {
          const r = await db.tx((q) => chapterOf(q, c, a.document, a.chapter))
          if (!r) throw new NotDoneError('not-found')
          return { result: { name: r.name, title: r.title, pages: r.pages, about: noFigures(r.about), rules: shown(r.points), note: r.skipped ? 'This chapter was not learned. Read its pages one by one with library__page.' : HOW }, label: await db.tx((q) => bookLabel(q, c.orgId, a.document)), outsideText: true }
        },
      }),
      page: defineAction({
        returns: all({ name: T, page: N, pages: N, text: T }),
        risk: 'R', describe: 'The exact words of one page of a learned document. Take every rule and figure from here, and name the page.', args: z.strictObject({ document: book, page: z.number().int().min(1).max(100_000) }), summary: (a) => `Open page ${a.page}`,
        run: async (a, c) => {
          const r = await db.tx((q) => bookPage(q, c, a.document, a.page))
          if (!r) throw new NotDoneError('this page is not in the document, or it is empty')
          return { result: { ...r }, label: await db.tx((q) => bookLabel(q, c.orgId, a.document)), outsideText: true }
        },
      }),
      learn: defineAction({
        returns: all({ started: YES, document: T }),
        risk: 'C', describe: 'Learn a long document the person gave in this job, such as bylaws, a CAD standard or tender conditions, so that coworkers can look things up in it later. It is read by itself afterwards, chapter by chapter; the person accepts it at the end. Only when the person wants it kept for later.',
        args: z.strictObject({ file: z.string().max(60).describe('f1, f2 …'), name: z.string().trim().min(2).max(120).describe('What people call it'), useWhen: z.string().trim().min(3).max(300).describe('One line: which questions it answers'), forFirm: z.boolean().default(false).describe('True if the whole firm shall use it; an admin then decides') }),
        summary: (a) => `Read the document "${a.name}" chapter by chapter and keep it ${a.forFirm ? 'for the firm' : 'for you'}, to look things up in it later`,
        run: async (a, c) => ({ result: { started: true, document: await db.tx(async (q) => {
          const [f] = await q<{ id: string; jobId: string; modelId: string }>(`WITH RECURSIVE up AS (SELECT "id","parentJobId","modelId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 UNION SELECT p."id", p."parentJobId", p."modelId" FROM "CoworkerJob" p JOIN up ON up."parentJobId" = p."id" WHERE p."organizationId" = $1)
            SELECT f."id", f."jobId", (SELECT "modelId" FROM "CoworkerJob" WHERE "id" = $2) AS "modelId" FROM "CoworkerFile" f JOIN up ON up."id" = f."jobId" AND up."parentJobId" IS NULL WHERE f."organizationId" = $1 AND (f."id" = $3 OR 'f' || f."no" = $3)`, c.orgId, c.jobId, a.file)
          if (!f) throw new NotDoneError(FAULT['no-such-file'])
          const r = await learnDocument(q, c, { fileId: f.id, name: a.name, useWhen: a.useWhen, scope: a.forFirm ? 'firm' : 'me', modelId: f.modelId }, new Date(now()), f.jobId)
          if (!r.ok) throw new NotDoneError(FAULT[r.why])
          return r.id
        }) }, label: 'work', outsideText: false }),
        check: async (a, c) => ({ happened: (await db.tx((q) => q(`SELECT 1 AS x FROM "CoworkerBook" WHERE "organizationId" = $1 AND "userId" = $2 AND lower("name") = lower($3) AND "at" >= $4::timestamptz LIMIT 1`, c.orgId, c.userId, a.name, c.startedAt.toISOString()))).length > 0 ? 'yes' : 'no' }),
      }),
      next: defineAction({
        returns: all({ left: N, chapter: maybe(N), title: maybe(T), pages: maybe(T), text: maybe(T) }),
        risk: 'D', planFirst: 'open', describe: 'Take the next chapter of the document to learn. `left` 0 means that all are done.', args: z.strictObject({ after: z.number().int().min(0).max(1000).describe('Number of the chapter you have just written; 0 at the start') }), summary: (a) => (a.after === 0 ? 'Take the first chapter' : `Take the chapter after ${a.after}`),
        run: async (_a, c) => ({ result: { ...(await db.tx((q) => nextPart(q, c, new Date(now())))) }, label: 'private', outsideText: true }),
      }),
      write: defineAction({
        returns: all({ kept: N, leftOut: N, left: N }), longText: true,
        risk: 'D', planFirst: 'open', describe: 'Hand in the rules of one chapter. Forge checks every page and figure against the document.',
        args: z.strictObject({
          chapter: z.number().int().min(1).max(1000), about: z.string().trim().min(3).max(200).describe('One line: what this chapter is about'),
          points: z.array(z.strictObject({ say: z.string().trim().min(5).max(300).describe('One rule in a short sentence, with its figures, units and conditions'), page: z.number().int().min(1).max(100_000) })).max(MAX_POINTS).describe('Empty if there is no rule in it'),
        }),
        summary: (a) => `Rules of chapter ${a.chapter}: ${a.points.length}`,
        run: async (a, c) => ({ result: { ...(await db.tx((q) => writePart(q, a, c, new Date(now())))) }, label: 'private', outsideText: false }),
      }),
    },
  }]
}
