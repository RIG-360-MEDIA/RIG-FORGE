/**
 * Changing an Office file that is there already: the client's form, the firm's priced sheet, its letterhead. The file
 * itself is never written over; a new one comes out in which only the named places differ, and the result lists each of
 * them with the old and the new words. Everything that opens the file runs in the office box.
 */
import { z } from 'zod'

import { blockWords, sourceHints, sourcesOf, withSourceList } from './doc-sources'
import { picturesFor } from './doc-parts'
import { checkChanged, textFaults, workedOut, type Checked } from './file-check'
import { changeable, familyOf } from './file-kinds'
import { type OpenFile, shortName } from './files'
import { all, list, maybe, N, T } from './gives'
import { giveMade, type MadeAt } from './made-files'
import type { Block, OfficeWork } from './office'
import { ours } from './planted'
import { Fault, type Sheet } from './sheet-math'
import { tableFaults } from './table-check'
import { worked, type RawTable } from './table-parts'
import { defineAction, NotDoneError, type ActionDef, type ToolContext, type ToolOutcome } from './tools'
import { partEnd } from './words'

type Kind = 'word' | 'sheet' | 'slides'
/** Only the new Office kinds, with or without macros: their parts can be changed one by one. */
export const kindOfFile = (type: string): Kind | null => (changeable(type) ? (familyOf(type) as Kind) : null)
const READS: Readonly<Record<Kind, 'docx' | 'xlsx' | 'pptx'>> = { word: 'docx', sheet: 'xlsx', slides: 'pptx' }

export interface Changed { place: string; was: string; now: string }
interface BoxAnswer { bytes: Uint8Array; changed: Changed[]; notes: string[]; left: Array<{ id: string; label: string; place: string }>; sheets?: Sheet[]; old?: Array<{ sheet: string; r: number; c: number }> }

/** What a changed file comes back with. */
export const CHANGED = all({ file: T.describe('f1, f2 …'), name: T, bytes: N, holds: T, faults: z.array(T), changed: list({ place: T, was: T, now: T }), stillOpen: z.array(T) })
const MOST_SHOWN = 60

const place = z.string().trim().min(1).max(120)
const value = z.union([z.string().max(8000), z.number(), z.boolean(), z.null()])
const row = z.number().int().min(0).max(1_000_000)
const newRows = z.array(z.array(value).min(1).max(60)).min(1).max(300)
/** One change. Places are those that docs.places shows, always as the file is now. */
const CHANGE = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('words'), was: z.string().trim().min(1).max(2000).describe('The words as they stand there now'), now: z.string().max(4000), place: place.nullable().describe('Only there, or null'), all: z.boolean().describe('true: everywhere they stand') }),
  z.strictObject({ do: z.literal('set'), place: place.describe('p12, t2.r3.c4, s2.p1 or Sheet1!E7'), now: value.describe('All that shall stand there. In Excel a number, words, or a formula with ='), replace_formula: z.boolean().describe('true only when a formula shall go') }),
  z.strictObject({ do: z.literal('add-rows'), table: place.describe('t1, s2.t1, or the name of the sheet'), after: row.describe('Put them under this row'), rows: newRows.describe('One list for each row, one value for each cell. In Excel null takes the formula of the row above') }),
  z.strictObject({ do: z.literal('remove-rows'), table: place, from: row, to: row }),
  z.strictObject({ do: z.literal('add-text'), after: place, text: z.string().min(1).max(20_000), like: place.nullable().describe('Take the look of this place, or null') }),
  z.strictObject({ do: z.literal('remove'), place }),
  z.strictObject({ do: z.literal('copy-slide'), slide: row, after: row }),
  z.strictObject({ do: z.literal('remove-slide'), slide: row }),
])
const VALUES = z.array(z.strictObject({ blank: z.string().trim().min(1).max(200).describe('b3, or the words that stand with it'), value: z.string().max(8000) }))

export interface ChangeConfig extends MadeAt {
  get: (ctx: ToolContext, id: string) => Promise<OpenFile>
  fileId: z.ZodString
  name: z.ZodString
  block: z.ZodType<Block>
}

const said = (v: unknown): string => (v === null || v === undefined ? '' : String(v))
const few = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`

export function changeActions(cfg: ChangeConfig): Record<string, ActionDef<never>> {
  const work = async (w: OfficeWork, ctx: ToolContext): Promise<Record<string, unknown>> => {
    const a = await cfg.office.open(w, ctx.signal)
    if (!a.ok) throw new NotDoneError(a.why)
    return a.value
  }
  const officeFile = async (ctx: ToolContext, id: string): Promise<{ f: OpenFile; kind: Kind }> => {
    const f = await cfg.get(ctx, id)
    const kind = kindOfFile(f.type)
    if (!kind) throw new NotDoneError(f.type === 'pdf' ? 'a-pdf-cannot-be-changed-like-this' : ['word', 'sheet', 'slides'].includes(familyOf(f.type) ?? '') ? `this-kind-can-only-be-read: ${f.type}` : 'not-an-office-file')
    return { f, kind }
  }
  /** Faults in the tables that were not there before the change. */
  const tablesOf = async (kind: Kind, bytes: Uint8Array, ctx: ToolContext): Promise<string[]> => {
    const raw = (await work({ do: 'tables', type: READS[kind], bytes }, ctx)).tables as RawTable[]
    return worked(raw).flatMap((t) => (t.rows.length > 0 ? tableFaults(t.rows, t.name) : []))
  }
  /** Old answers of formulas are worked out anew and written into the file, also for the charts that draw them. */
  const withFigures = async (r: BoxAnswer, ctx: ToolContext): Promise<{ bytes: Uint8Array; faults: string[]; open: number }> => {
    const sheets = r.sheets ?? []
    const old = r.old ?? []
    const { values } = workedOut(sheets)
    const at = new Map(sheets.map((s, i) => [s.name, i]))
    const answers = old.map((o) => {
      const v = values[at.get(o.sheet)!]?.[o.r]?.[o.c] ?? null
      if (v instanceof Fault) return { ...o, ...(v.code === 'unknown' || v.code === 'circle' ? {} : { value: v.code }) }
      return { ...o, value: v }
    })
    const { bytes } = await work({ do: 'answers', bytes: r.bytes, answers }, ctx)
    return { bytes: bytes as Uint8Array, faults: checkChanged(sheets, old, r.changed.map((c) => c.place)), open: answers.filter((a) => a.value === undefined).length }
  }
  const change = async (ctx: ToolContext, id: string, called: string, what: object, given: readonly string[], rowsMoved: boolean, shows: readonly string[] = []): Promise<ToolOutcome> => {
    const { f, kind } = await officeFile(ctx, id)
    const hints = 'letter' in what ? [] : sourceHints(await sourcesOf(cfg.db, ctx, given))
    const { pictures, from } = await picturesFor(cfg, ctx, shows)
    const r = await work({ do: 'change', kind, bytes: f.bytes, what: { ...what, pictures } }, ctx) as unknown as BoxAnswer
    const figures = kind === 'sheet' ? await withFigures(r, ctx) : { bytes: r.bytes, faults: [], open: 0 }
    const before = rowsMoved ? await tablesOf(kind, f.bytes, ctx) : []
    const tables = rowsMoved ? (await tablesOf(kind, figures.bytes, ctx)) : []
    const look = (): Checked => ({
      holds: `${few(r.changed.length, 'place')} changed, everything else as it was in ${shortName(f)}${figures.open > 0 ? `; ${few(figures.open, 'formula')} will be worked out when the file is opened in Excel` : ''}`,
      faults: [...new Set([...hints, ...given.flatMap((t) => textFaults(t)), ...figures.faults, ...(tables.length > before.length ? tables.filter((t) => !before.includes(t)) : []), ...r.notes])].slice(0, 15),
    })
    // The old words come out of the file, so they are words from outside.
    return giveMade(cfg, ctx, called, Buffer.from(figures.bytes), look, {
      before: f.bytes, outOf: [shortName(f)], uses: from, outside: true,
      more: { changed: r.changed.slice(0, MOST_SHOWN), ...(r.changed.length > MOST_SHOWN ? { changedInAll: r.changed.length } : {}), stillOpen: r.left.slice(0, MOST_SHOWN).map((b) => `${b.id} ${b.label}`.trim()) },
    })
  }

  return {
    places: defineAction({
      returns: all({ kind: T, text: T, blanks: N, next: maybe(N), emptyRows: z.array(T) }),
      risk: 'R', describe: 'Before you change or fill in a Word, Excel or PowerPoint file: see each place with its name (p12, t2.r3, Sheet1!E7, s2.p1) and each blank as [b1], [b2] …. Long files come in parts: ask again with `next`.',
      args: z.strictObject({ file: cfg.fileId, from: z.number().int().min(0).describe('0 to start') }), summary: () => 'Look at the places of a file',
      run: async (a, ctx) => {
        const { f, kind } = await officeFile(ctx, a.file)
        const r = await work({ do: 'places', kind, bytes: f.bytes }, ctx) as { lines: string[]; blanks: unknown[]; rows: Array<{ table: string; from: number; to: number }> }
        const text = r.lines.join('\n')
        const end = partEnd(text, a.from, Math.max(1000, Math.min(11_000, (ctx.shown ?? 12_000) - 900)))
        return {
          result: {
            kind, text: text.slice(a.from, end), blanks: r.blanks.length, next: end < text.length ? end : null,
            emptyRows: r.rows.slice(0, 20).map((x) => `${x.table}: row ${x.from}${x.to > x.from ? ` to ${x.to}` : ''}`),
            tip: r.blanks.length > 0 ? ours('Fill the blanks with docs.fill. Use only what you were given or found; leave the others open and say which.') : 'Change places with docs.change.',
          },
          label: 'private', outsideText: true, cover: { opened: [{ id: shortName(f), name: f.name, span: { from: a.from, to: end, of: text.length } }] },
        }
      },
    }),
    fill: defineAction({
      returns: CHANGED, longText: true, risk: 'D',
      describe: 'Fill in the blanks of a Word, Excel or PowerPoint file (a tender form, a template) and keep all the rest as it is. Look at docs.places first. Ticks are "yes" or "no". Use only values you were given or found, and leave out what you do not know.',
      args: z.strictObject({ file: cfg.fileId, name: cfg.name, values: VALUES.min(1).max(300) }), summary: (a) => `Fill in ${few(a.values.length, 'blank')} into "${a.name}"`,
      run: (a, ctx) => change(ctx, a.file, a.name, { values: a.values }, a.values.map((v) => v.value), false),
    }),
    change: defineAction({
      returns: CHANGED, longText: true, risk: 'D',
      describe: 'Change named places of a Word, Excel or PowerPoint file and keep all the rest as it is: looks, formulas, charts, headers. It makes a new file; totals and charts cover new rows. Give all changes in one call, with the places as docs.places shows them now.',
      args: z.strictObject({ file: cfg.fileId, name: cfg.name, changes: z.array(CHANGE).min(1).max(300) }), summary: (a) => `Change ${few(a.changes.length, 'place')} into "${a.name}"`,
      run: (a, ctx) => change(ctx, a.file, a.name, { changes: a.changes }, a.changes.flatMap((c) => ('now' in c ? [said(c.now)] : 'text' in c ? [c.text] : 'rows' in c ? c.rows.flat().map(said) : [])), a.changes.some((c) => c.do === 'add-rows' || c.do === 'remove-rows' || c.do === 'set')),
    }),
    letter: defineAction({
      returns: CHANGED, longText: true, risk: 'D',
      describe: 'Write a letter or text into the firm’s own Word letterhead or template. Its logo, header, footer and fonts stay. `file` is the letterhead. `values` fills blanks it has, such as the date.',
      args: z.strictObject({ file: cfg.fileId, name: cfg.name, blocks: z.array(cfg.block).min(1).max(500), after: place.nullable().describe('A place from docs.places to put the text under, or null for the right one'), values: VALUES.max(100) }),
      summary: (a) => `Write "${a.name}" on the letterhead`,
      run: async (given, ctx) => {
        const s = withSourceList(given.blocks, await sourcesOf(cfg.db, ctx, blockWords(given.blocks)))
        const a = { ...given, blocks: s.blocks }
        const words = blockWords(a.blocks)
        const faults = [...s.faults, ...a.blocks.flatMap((b, i) => (b.kind === 'table' ? tableFaults(b.rows, `table ${i + 1}`) : []))]
        const out = await change(ctx, a.file, a.name, { letter: { blocks: a.blocks, after: a.after, values: a.values } }, [...words, ...a.values.map((v) => v.value)], false, a.blocks.flatMap((b) => (b.kind === 'picture' ? [b.file] : [])))
        const result = out.result as { faults: string[] }
        return faults.length > 0 ? { ...out, result: { ...result, faults: [...result.faults, ...faults] } } : out
      },
    }),
  }
}
