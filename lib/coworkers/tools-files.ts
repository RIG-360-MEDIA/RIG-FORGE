/**
 * Files in the job, and making Word, Excel, PowerPoint and PDF files (F13). The model names files by id and never holds
 * their bytes. Everything here is a draft inside the job: nothing leaves Forge and no file is ever changed; each piece of
 * work makes a new one.
 */
import { z } from 'zod'

import { askFiles, notReadable } from './ask-files'
import type { CoworkerDb } from './db'
import { checkBook, checkDoc, checkSlides, layoutFaults, workedOut, type Checked, type DocSpec, type SlidesSpec } from './file-check'
import type { FileText } from './file-parts'
import { jobFiles, keepText, openFile, type OpenFile, shortName } from './files'
import type { Office, OfficeWork } from './office'
import { noHidden } from './letters'
import { all, ANY, list, maybe, N, T, YES } from './gives'
import { giveMade, MADE, type ReadBack } from './made-files'
import { PLANTED_NOTE } from './planted'
import type { AskReader } from './reader'
import { named, RIGHT_WHEN, unmet, type CheckedFile } from './right-when'
import { Fault, type Sheet } from './sheet-math'
import { shaped, worked, type RawTable } from './table-parts'
import { meetingAction } from './tools-meeting'
import { partEnd } from './words'
import { defineAction, NotDoneError, type ToolContext, type ToolDef, type ToolOutcome } from './tools'

/** One answer to the model; longer texts are read in parts. */
const PART = 11_000
/** The lines around a text: its name, its length, warnings. */
const AROUND = 700
/** Totals, dates and signatures stand at the end, so a long file shows it at once: the same share as the engine gives the end of any long result. */
const END_SHARE = 0.2
const MAX_CHANGES = 200
const fileId = z.string().max(60).describe('A file of this job, such as f1')
const name = z.string().min(1).max(120).describe('Name for the new file')
const text = z.string().max(20_000)
const rows = z.array(z.array(z.string().max(4000)).min(1).max(20)).min(1).max(500).describe('The first row is the heading')
const block = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('heading'), level: z.union([z.literal(1), z.literal(2), z.literal(3)]), text: z.string().max(300) }),
  z.strictObject({ kind: z.literal('text'), text }),
  z.strictObject({ kind: z.literal('list'), numbered: z.boolean(), items: z.array(z.string().max(4000)).min(1).max(200) }),
  z.strictObject({ kind: z.literal('table'), rows }),
  z.strictObject({ kind: z.literal('page-break') }),
])
const docArgs = z.strictObject({
  name, title: z.string().max(300).describe('Big title on the first page, or empty'),
  letterhead: z.strictObject({ top: z.string().max(500), bottom: z.string().max(500) }).nullable().describe('Text at the top and bottom of each page, or null'),
  blocks: z.array(block).min(1).max(1000),
}).refine((a) => a.blocks.every((b) => b.kind !== 'table' || b.rows.every((r) => r.length === b.rows[0]!.length)), 'every row of a table needs the same number of cells')
const cell = z.union([z.string().max(4000), z.number(), z.boolean(), z.null(), z.strictObject({ formula: z.string().min(1).max(1000) })])
const sheetName = z.string().min(1).max(31).regex(/^[^:\\/?*[\]]+$/)
const excelArgs = z.strictObject({ name, sheets: z.array(z.strictObject({ name: sheetName, rows: z.array(z.array(cell).max(100)).min(1).max(5000) })).min(1).max(20) })
  .refine((a) => new Set(a.sheets.map((s) => s.name.toLowerCase())).size === a.sheets.length, 'two sheets have the same name')
const slidesArgs = z.strictObject({
  name, title: z.string().min(1).max(200),
  slides: z.array(z.strictObject({ title: z.string().min(1).max(200), points: z.array(z.string().max(500)).max(12), table: rows.nullable(), notes: z.string().max(4000) })).min(1).max(60),
}).refine((a) => a.slides.every((s) => !s.table || s.table.every((r) => r.length === s.table![0]!.length)), 'every row of a table needs the same number of cells')
const page = z.number().int().min(1).max(5000)

/** `ask`: the reader without tools, through the model door. Without it `files.ask` says that no model is there. */
export interface FileToolsConfig { db: CoworkerDb; office: Office; ask?: AskReader; now?: () => number }

/** Each formula with its answer, so a phone or a mail preview shows figures too. What this program cannot work out stays open. */
export function withAnswers(sheets: readonly Sheet[]): Array<{ name: string; rows: unknown[][] }> {
  const { values } = workedOut(sheets)
  return sheets.map((s, n) => ({ name: s.name, rows: s.rows.map((r, i) => r.map((c, k) => { const v = values[n]![i]![k]!; return typeof c === 'object' && c !== null && !(v instanceof Fault) && v !== null ? { ...c, value: v } : c })) }))
}

/** Where the last lines begin: whole ones, and never what the first part already shows. */
function lastLines(text: string, after: number, most: number): number {
  const from = Math.max(after, text.length - most)
  if (from === after) return from
  const line = text.indexOf('\n', from - 1)
  return line >= 0 && line + 1 < text.length - 40 ? line + 1 : from
}

/** The words of a file, taken out once and kept. */
async function takeWords(cfg: FileToolsConfig, ctx: ToolContext, f: OpenFile): Promise<{ text: string; notes: string[] }> {
  if (f.text !== null) return { text: f.text, notes: f.notes }
  if (f.type === 'png' || f.type === 'jpg') throw new NotDoneError('a-picture-has-no-text')
  const r = await cfg.office.open({ do: 'read', type: ['csv', 'md', 'json', 'xml'].includes(f.type) ? 'txt' : (f.type as 'pdf'), bytes: f.bytes }, ctx.signal)
  if (!r.ok) throw new NotDoneError(r.why)
  const got = { text: noHidden(String(r.value.text)), notes: r.value.notes as string[] }
  await cfg.db.tx((q) => keepText(q, ctx.orgId, f.id, got.text, got.notes))
  return got
}
/** The words of one file of the job, for the last look at finished work. */
export const fileWords = (cfg: FileToolsConfig) => async (ctx: ToolContext, id: string): Promise<string> => {
  const f = await cfg.db.tx((q) => openFile(q, ctx.orgId, ctx.jobId, id))
  if (!f) throw new NotDoneError('no-such-file')
  return (await takeWords(cfg, ctx, f)).text
}

export function fileTools(cfg: FileToolsConfig): ToolDef[] {
  const work = async (w: OfficeWork, ctx: ToolContext): Promise<Record<string, unknown>> => {
    const a = await cfg.office.open(w, ctx.signal)
    if (!a.ok) throw new NotDoneError(a.why)
    return a.value
  }
  const get = async (ctx: ToolContext, id: string): Promise<OpenFile> => {
    const f = await cfg.db.tx((q) => openFile(q, ctx.orgId, ctx.jobId, id))
    if (!f) throw new NotDoneError('no-such-file')
    return f
  }
  const pdf = async (ctx: ToolContext, id: string): Promise<OpenFile> => {
    const f = await get(ctx, id)
    if (f.type !== 'pdf') throw new NotDoneError('not-a-pdf')
    return f
  }
  const wordsOf = (ctx: ToolContext, f: OpenFile): Promise<{ text: string; notes: string[] }> => takeWords(cfg, ctx, f)
  const make = async (type: 'word' | 'excel' | 'slides' | 'pdf', called: string, spec: unknown, look: (back: ReadBack) => Checked, ctx: ToolContext): Promise<ToolOutcome> =>
    giveMade(cfg, ctx, called, Buffer.from((await work({ do: 'make', type, spec }, ctx)).bytes as Uint8Array), look)
  const makeDoc = (type: 'word' | 'pdf') => (a: DocSpec & { name: string }, ctx: ToolContext): Promise<ToolOutcome> => make(type, a.name, a, (back) => checkDoc(a, back), ctx)
  const change = async (ctx: ToolContext, what: 'merge' | 'pages' | 'rotate' | 'mark' | 'fill', ids: readonly string[], called: string, options: unknown): Promise<ToolOutcome> => {
    const files = await Promise.all(ids.map((id) => pdf(ctx, id)))
    const bytes = Buffer.from((await work({ do: 'pdf', what, files: files.map((f) => f.bytes), options }, ctx)).bytes as Uint8Array)
    const look = async (back: ReadBack): Promise<Checked> => {
      const empty = what === 'fill' ? ((await work({ do: 'fields', bytes }, ctx)).fields as Array<{ name: string; type: string; value: string }>).filter((x) => x.type === 'text' && x.value.trim() === '') : []
      return { holds: `${back.pages ?? 0} page${back.pages === 1 ? '' : 's'}`, faults: [...empty.slice(0, 12).map((x) => `the box "${x.name.slice(0, 60)}" is still empty`), ...(what === 'fill' ? layoutFaults(back.layout) : [])] }
    }
    return giveMade(cfg, ctx, called, bytes, look, { outOf: files.map(shortName), outside: what === 'fill' })
  }
  /** A file with its words and its tables, for the checks that code makes. */
  const forCheck = async (ctx: ToolContext, id: string, tables: boolean): Promise<CheckedFile> => {
    const f = await get(ctx, id)
    const { text: words } = await wordsOf(ctx, f)
    const kind = ['pdf', 'docx', 'xlsx', 'pptx'].includes(f.type) ? (f.type as 'pdf') : 'txt'
    const raw = tables ? ((await work({ do: 'tables', type: kind, bytes: f.bytes }, ctx)).tables as RawTable[]) : []
    return { id: shortName(f), name: f.name, type: f.type, text: words, tables: worked(raw).flatMap((t) => shaped(t) ?? []) }
  }

  return [
    {
      id: 'files', name: 'Files in this job', about: 'the files in this job',
      actions: {
        list: defineAction({
          returns: list({ id: T, name: T, bytes: N, from: T }),
          risk: 'R', describe: 'List the files in this job: attached, fetched or made.', args: z.strictObject({}), summary: () => 'List the files in this job',
          run: async (_a, ctx) => {
            const files = (await cfg.db.tx((q) => jobFiles(q, ctx.orgId, ctx.jobId))).map((f) => ({ id: shortName(f), name: f.name, bytes: f.size, from: f.source }))
            return { result: files, label: 'private', outsideText: true, cover: { listed: files.filter((f) => f.from !== 'coworker').map((f) => ({ id: f.id, name: f.name })) } }
          },
        }),
        read: defineAction({
          returns: all({ name: T, text: T, characters: N, next: maybe(N) }),
          risk: 'R', describe: 'Read the words of a file (PDF, Word, Excel, PowerPoint, text). Long files come in parts: ask again with `next`. With the first part you also get the last lines, in `theEnd`.',
          args: z.strictObject({ file: fileId, from: z.number().int().min(0).describe('0 to start') }), summary: () => 'Read a file',
          run: async (a, ctx) => {
            const f = await get(ctx, a.file)
            const w = await wordsOf(ctx, f)
            // Never longer than what the coworker is shown, or the end of each part would be lost without a word.
            const room = Math.max(1000, Math.min(PART, (ctx.shown ?? PART + AROUND) - AROUND - w.notes.join('').length))
            const long = a.from === 0 && w.text.length > room
            const end = partEnd(w.text, a.from, long ? Math.floor(room * (1 - END_SHARE)) - 200 : room)
            const part = w.text.slice(a.from, end)
            const next = end < w.text.length ? end : null
            const last = long ? lastLines(w.text, end, Math.floor(room * END_SHARE)) : null
            const span = (from: number, to: number): { id: string; name: string; span: { from: number; to: number; of: number } } => ({ id: shortName(f), name: f.name, span: { from, to, of: w.text.length } })
            return {
              result: { name: f.name, text: part, characters: w.text.length, next, ...(last === null ? {} : { theEnd: w.text.slice(last), theEndFrom: last, tip: 'To find something in this file, ask files__ask: it goes through all of it.' }), ...(w.notes.length > 0 ? { warnings: w.notes } : {}) }, label: 'private', outsideText: true,
              cover: { opened: [span(a.from, a.from + part.length), ...(last === null ? [] : [span(last, w.text.length)])] },
            }
          },
        }),
        ask: defineAction({
          returns: all({ answers: list({ n: N, answer: T, quote: T, file: T, place: T }), notFound: list({ n: N, near: z.array(T) }), unread: list({ file: T, why: T }), next: T }),
          asksModel: true, risk: 'R', describe: 'Ask up to 10 questions about up to 8 files, however long they are. Each answer comes with the exact words and the page. Use this for long files instead of reading them part by part.',
          args: z.strictObject({
            files: z.array(fileId).min(1).max(8),
            questions: z.array(z.strictObject({ ask: z.string().trim().min(3).max(400).describe('One question'), words: z.array(z.string().trim().min(1).max(60)).max(8).describe('Other words it may stand under in the files, also in their language: "EMD", "bid security"') })).min(1).max(10),
          }),
          summary: (a) => `Look for ${a.questions.length} answer${a.questions.length === 1 ? '' : 's'} in ${a.files.length} file${a.files.length === 1 ? '' : 's'}`,
          run: async (a, ctx) => {
            if (!cfg.ask) throw new NotDoneError('no-model-chosen')
            const texts: FileText[] = []
            const unread: Array<{ file: string; why: string }> = []
            for (const f of await Promise.all([...new Set(a.files)].map((id) => get(ctx, id)))) {
              if (texts.some((x) => x.id === shortName(f))) continue
              // One file that cannot be read does not spoil the others.
              try { texts.push({ id: shortName(f), name: f.name, type: f.type, text: (await wordsOf(ctx, f)).text }) } catch (e) {
                if (!(e instanceof NotDoneError)) throw e
                unread.push({ file: `${shortName(f)} ${f.name}`, why: e.message })
              }
            }
            if (texts.every((x) => x.text.trim() === '')) throw new NotDoneError(unread[0]?.why ?? 'no-words-in-this-file')
            const r = await askFiles({ ask: cfg.ask, ctx, files: texts, questions: a.questions, ...(cfg.now ? { now: cfg.now } : {}) })
            const next = [
              r.answers.some((x) => x.doubt) ? 'Open the page of an answer with `doubt` before you use it.' : '',
              r.notFound.length > 0 ? 'For what was not found, read the nearest pages or ask once more with other words. If it is still not there, say so: never fill it in yourself.' : '',
              r.meaningChecked ? '' : 'Only words and figures were checked. Read once more whether each quote really says its answer.',
              'Name the file and the page behind each fact.',
              r.planted ? PLANTED_NOTE : '',
            ].filter(Boolean).join(' ')
            return {
              result: { answers: r.answers, notFound: r.notFound, unread: [...unread, ...notReadable(texts)], next }, label: 'private', outsideText: true,
              cover: { opened: r.seen.map((s) => ({ id: texts[s.file]!.id, name: texts[s.file]!.name, span: { from: s.from, to: s.to, of: texts[s.file]!.text.length } })) },
            }
          },
        }),
        ...meetingAction({ db: cfg.db, ask: cfg.ask, now: cfg.now, words: async (ctx, id) => { const f = await get(ctx, id); return { id: shortName(f), name: f.name, text: (await wordsOf(ctx, f)).text } } }),
        check: defineAction({
          returns: all({ right: YES, wrong: z.array(T) }),
          risk: 'R', describe: 'Let the program check files by counting: headings, a sum, nothing left open, every value of a list, number of pages. Use it on what you made, before you say it is ready.',
          args: z.strictObject({ checks: z.array(RIGHT_WHEN).min(1).max(20) }), summary: (a) => `Check ${a.checks.length} point${a.checks.length === 1 ? '' : 's'} by counting`,
          run: async (a, ctx) => {
            const there = await cfg.db.tx((q) => jobFiles(q, ctx.orgId, ctx.jobId))
            const blank = there.map((f): CheckedFile => ({ id: shortName(f), name: f.name, type: f.type, text: '', tables: [] }))
            const want = new Map<string, boolean>()
            for (const c of a.checks) { const f = named(blank, c.file); if (f && c.is !== 'there') want.set(f.id, (want.get(f.id) ?? false) || c.is === 'sum') }
            const open = new Map<string, CheckedFile>()
            for (const [id, tables] of want) open.set(id, await forCheck(ctx, id, tables))
            const wrong = unmet(a.checks, blank.map((f) => open.get(f.id) ?? f))
            return { result: { right: wrong.length === 0, wrong }, label: 'private', outsideText: true, cover: { checked: [...open.keys()] } }
          },
        }),
      },
    },
    {
      id: 'docs', name: 'Make documents', about: 'make Word, PDF, Excel and PowerPoint files, and compare two files',
      actions: {
        word: defineAction({ returns: MADE, longText: true, risk: 'D', describe: 'Make a Word file.', args: docArgs, summary: (a) => `Make the Word file "${a.name}"`, run: makeDoc('word') }),
        pdf: defineAction({ returns: MADE, longText: true, risk: 'D', describe: 'Make a PDF file. English and Hindi letters only.', args: docArgs, summary: (a) => `Make the PDF "${a.name}"`, run: makeDoc('pdf') }),
        excel: defineAction({ returns: MADE, risk: 'D', describe: 'Make an Excel file. Give numbers as numbers, and use formulas for totals.', args: excelArgs, summary: (a) => `Make the Excel file "${a.name}"`, run: (a, ctx) => make('excel', a.name, { sheets: withAnswers(a.sheets) }, (back) => checkBook(a.sheets, back), ctx) }),
        slides: defineAction({ returns: MADE, risk: 'D', describe: 'Make a PowerPoint file. Few words on each slide.', args: slidesArgs, summary: (a) => `Make the slides "${a.name}"`, run: (a, ctx) => make('slides', a.name, a, (back) => checkSlides(a as SlidesSpec, back), ctx) }),
        compare: defineAction({
          returns: all({ changes: z.array(ANY), total: N }),
          risk: 'R', describe: 'Show what changed between two files, line by line. After corrections: see that only the marked places changed.', args: z.strictObject({ before: fileId, after: fileId }), summary: () => 'Compare two files',
          run: async (a, ctx) => {
            const both = [await get(ctx, a.before), await get(ctx, a.after)] as const
            const [b, c] = [await wordsOf(ctx, both[0]), await wordsOf(ctx, both[1])]
            const all = (await work({ do: 'compare', a: b.text, b: c.text }, ctx)).changes as unknown[]
            return { result: { changes: all.slice(0, MAX_CHANGES), total: all.length }, label: 'private', outsideText: true, cover: { opened: both.map((f) => ({ id: shortName(f), name: f.name })) } }
          },
        }),
      },
    },
    {
      id: 'pdf', name: 'Work on PDFs', about: 'join, split, turn, mark and fill in PDFs',
      actions: {
        merge: defineAction({ returns: MADE, risk: 'D', describe: 'Join PDFs, in this order.', args: z.strictObject({ files: z.array(fileId).min(2).max(50), name }), summary: (a) => `Join ${a.files.length} PDFs into "${a.name}"`, run: (a, ctx) => change(ctx, 'merge', a.files, a.name, {}) }),
        pages: defineAction({ returns: MADE, risk: 'D', describe: 'Make a PDF from chosen pages, in this order. Use it to split, drop or reorder pages.', args: z.strictObject({ file: fileId, pages: z.array(page).min(1).max(2000), name }), summary: (a) => `Take ${a.pages.length} pages into "${a.name}"`, run: (a, ctx) => change(ctx, 'pages', [a.file], a.name, { pages: a.pages }) }),
        rotate: defineAction({ returns: MADE, risk: 'D', describe: 'Turn pages clockwise. `pages` null = all.', args: z.strictObject({ file: fileId, pages: z.array(page).min(1).max(2000).nullable(), turn: z.union([z.literal(90), z.literal(180), z.literal(270)]), name }), summary: (a) => `Turn pages in "${a.name}"`, run: (a, ctx) => change(ctx, 'rotate', [a.file], a.name, { pages: a.pages, turn: a.turn }) }),
        mark: defineAction({ returns: MADE, risk: 'D', describe: 'Print a word across each page, such as DRAFT, and/or page numbers.', args: z.strictObject({ file: fileId, text: z.string().max(60).describe('Empty for none'), numbers: z.boolean(), name }), summary: (a) => `Mark the pages of "${a.name}"`, run: (a, ctx) => change(ctx, 'mark', [a.file], a.name, { text: a.text, numbers: a.numbers }) }),
        fields: defineAction({
          returns: z.array(ANY),
          risk: 'R', describe: 'List the boxes of a PDF form.', args: z.strictObject({ file: fileId }), summary: () => 'Look at a PDF form',
          run: async (a, ctx) => ({ result: (await work({ do: 'fields', bytes: (await pdf(ctx, a.file)).bytes }, ctx)).fields, label: 'private', outsideText: true }),
        }),
        fill: defineAction({ returns: MADE, risk: 'D', describe: 'Fill the boxes of a PDF form into a new file. Ticks are "yes" or "no". Use only values you were given.', args: z.strictObject({ file: fileId, values: z.record(z.string().max(200), z.string().max(4000)), name }), summary: (a) => `Fill in the PDF form "${a.name}"`, run: (a, ctx) => change(ctx, 'fill', [a.file], a.name, { values: a.values }) }),
      },
    },
  ]
}
