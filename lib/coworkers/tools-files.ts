/**
 * Files in the job, and making Word, Excel, PowerPoint and PDF files (F13). The model names files by id and never holds
 * their bytes. Everything here is a draft inside the job: nothing leaves Forge and no file is ever changed; each piece of
 * work makes a new one.
 */
import { z } from 'zod'

import { askFiles, notReadable } from './ask-files'
import type { CoworkerDb } from './db'
import type { FileText } from './file-parts'
import { jobFiles, keep, keepText, openFile, type OpenFile, shortName } from './files'
import type { Office, OfficeWork } from './office'
import { noHidden } from './letters'
import { all, ANY, FILE, list, maybe, N, T } from './gives'
import type { AskReader } from './reader'
import { partEnd } from './words'
import { defineAction, NotDoneError, type ToolContext, type ToolDef, type ToolOutcome } from './tools'

/** One answer to the model; longer texts are read in parts. */
const PART = 11_000
/** The lines around a text: its name, its length, warnings. */
const AROUND = 700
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
  /** The words of a file, taken out once and kept. */
  const wordsOf = async (ctx: ToolContext, f: OpenFile): Promise<{ text: string; notes: string[] }> => {
    if (f.text !== null) return { text: f.text, notes: f.notes }
    if (f.type === 'png' || f.type === 'jpg') throw new NotDoneError('a-picture-has-no-text')
    const r = await work({ do: 'read', type: ['csv', 'md', 'json', 'xml'].includes(f.type) ? 'txt' : (f.type as 'pdf'), bytes: f.bytes }, ctx)
    const got = { text: noHidden(String(r.text)), notes: r.notes as string[] }
    await cfg.db.tx((q) => keepText(q, ctx.orgId, f.id, got.text, got.notes))
    return got
  }
  const made = async (ctx: ToolContext, called: string, bytes: unknown): Promise<ToolOutcome> => {
    const k = await keep(cfg.db, ctx, 'coworker', called, Buffer.from(bytes as Uint8Array), new Date(cfg.now?.() ?? Date.now()))
    if (!k.ok) throw new NotDoneError(k.why)
    return { result: { file: shortName(k.file), name: k.file.name, bytes: k.file.size }, label: 'private', outsideText: false }
  }
  const make = (type: 'word' | 'excel' | 'slides' | 'pdf') => async (a: { name: string }, ctx: ToolContext): Promise<ToolOutcome> => made(ctx, a.name, (await work({ do: 'make', type, spec: a }, ctx)).bytes)
  const change = async (ctx: ToolContext, what: 'merge' | 'pages' | 'rotate' | 'mark' | 'fill', ids: readonly string[], called: string, options: unknown): Promise<ToolOutcome> => {
    const files = await Promise.all(ids.map((id) => pdf(ctx, id)))
    return made(ctx, called, (await work({ do: 'pdf', what, files: files.map((f) => f.bytes), options }, ctx)).bytes)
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
          risk: 'R', describe: 'Read the words of a file (PDF, Word, Excel, PowerPoint, text). Long files come in parts: ask again with `next`.',
          args: z.strictObject({ file: fileId, from: z.number().int().min(0).describe('0 to start') }), summary: () => 'Read a file',
          run: async (a, ctx) => {
            const f = await get(ctx, a.file)
            const w = await wordsOf(ctx, f)
            // Never longer than what the coworker is shown, or the end of each part would be lost without a word.
            const room = Math.max(1000, Math.min(PART, (ctx.shown ?? PART + AROUND) - AROUND - w.notes.join('').length))
            const end = partEnd(w.text, a.from, room)
            const part = w.text.slice(a.from, end)
            const next = end < w.text.length ? end : null
            return { result: { name: f.name, text: part, characters: w.text.length, next, ...(w.notes.length > 0 ? { warnings: w.notes } : {}) }, label: 'private', outsideText: true, cover: { opened: [{ id: shortName(f), name: f.name, span: { from: a.from, to: a.from + part.length, of: w.text.length } }] } }
          },
        }),
        ask: defineAction({
          returns: all({ answers: list({ n: N, answer: T, quote: T, file: T, place: T }), notFound: list({ n: N, near: z.array(T) }), unread: list({ file: T, why: T }), next: T }),
          risk: 'R', describe: 'Ask up to 10 questions about up to 8 files, however long they are. Each answer comes with the exact words and the page. Use this for long files instead of reading them part by part.',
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
            ].filter(Boolean).join(' ')
            return {
              result: { answers: r.answers, notFound: r.notFound, unread: [...unread, ...notReadable(texts)], next }, label: 'private', outsideText: true,
              cover: { opened: r.seen.map((s) => ({ id: texts[s.file]!.id, name: texts[s.file]!.name, span: { from: s.from, to: s.to, of: texts[s.file]!.text.length } })) },
            }
          },
        }),
      },
    },
    {
      id: 'docs', name: 'Make documents', about: 'make Word, PDF, Excel and PowerPoint files, and compare two files',
      actions: {
        word: defineAction({ returns: FILE, longText: true, risk: 'D', describe: 'Make a Word file.', args: docArgs, summary: (a) => `Make the Word file "${a.name}"`, run: make('word') }),
        pdf: defineAction({ returns: FILE, longText: true, risk: 'D', describe: 'Make a PDF file. English and Hindi letters only.', args: docArgs, summary: (a) => `Make the PDF "${a.name}"`, run: make('pdf') }),
        excel: defineAction({ returns: FILE, risk: 'D', describe: 'Make an Excel file. Give numbers as numbers, and use formulas for totals.', args: excelArgs, summary: (a) => `Make the Excel file "${a.name}"`, run: make('excel') }),
        slides: defineAction({ returns: FILE, risk: 'D', describe: 'Make a PowerPoint file. Few words on each slide.', args: slidesArgs, summary: (a) => `Make the slides "${a.name}"`, run: make('slides') }),
        compare: defineAction({
          returns: all({ changes: z.array(ANY), total: N }),
          risk: 'R', describe: 'Show what changed between two files, line by line.', args: z.strictObject({ before: fileId, after: fileId }), summary: () => 'Compare two files',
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
        merge: defineAction({ returns: FILE, risk: 'D', describe: 'Join PDFs, in this order.', args: z.strictObject({ files: z.array(fileId).min(2).max(50), name }), summary: (a) => `Join ${a.files.length} PDFs into "${a.name}"`, run: (a, ctx) => change(ctx, 'merge', a.files, a.name, {}) }),
        pages: defineAction({ returns: FILE, risk: 'D', describe: 'Make a PDF from chosen pages, in this order. Use it to split, drop or reorder pages.', args: z.strictObject({ file: fileId, pages: z.array(page).min(1).max(2000), name }), summary: (a) => `Take ${a.pages.length} pages into "${a.name}"`, run: (a, ctx) => change(ctx, 'pages', [a.file], a.name, { pages: a.pages }) }),
        rotate: defineAction({ returns: FILE, risk: 'D', describe: 'Turn pages clockwise. `pages` null = all.', args: z.strictObject({ file: fileId, pages: z.array(page).min(1).max(2000).nullable(), turn: z.union([z.literal(90), z.literal(180), z.literal(270)]), name }), summary: (a) => `Turn pages in "${a.name}"`, run: (a, ctx) => change(ctx, 'rotate', [a.file], a.name, { pages: a.pages, turn: a.turn }) }),
        mark: defineAction({ returns: FILE, risk: 'D', describe: 'Print a word across each page, such as DRAFT, and/or page numbers.', args: z.strictObject({ file: fileId, text: z.string().max(60).describe('Empty for none'), numbers: z.boolean(), name }), summary: (a) => `Mark the pages of "${a.name}"`, run: (a, ctx) => change(ctx, 'mark', [a.file], a.name, { text: a.text, numbers: a.numbers }) }),
        fields: defineAction({
          returns: z.array(ANY),
          risk: 'R', describe: 'List the boxes of a PDF form.', args: z.strictObject({ file: fileId }), summary: () => 'Look at a PDF form',
          run: async (a, ctx) => ({ result: (await work({ do: 'fields', bytes: (await pdf(ctx, a.file)).bytes }, ctx)).fields, label: 'private', outsideText: true }),
        }),
        fill: defineAction({ returns: FILE, risk: 'D', describe: 'Fill the boxes of a PDF form into a new file. Ticks are "yes" or "no". Use only values you were given.', args: z.strictObject({ file: fileId, values: z.record(z.string().max(200), z.string().max(4000)), name }), summary: (a) => `Fill in the PDF form "${a.name}"`, run: (a, ctx) => change(ctx, 'fill', [a.file], a.name, { values: a.values }) }),
      },
    },
  ]
}
