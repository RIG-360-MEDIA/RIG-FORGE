/**
 * Bills of quantities, quotes and lists as real tables (H-5): taken out of a file once, kept with the job, and worked on
 * by code. The coworker names columns and conditions; it never writes a query and never holds the whole table.
 */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { checkBook } from './file-check'
import { openFile, shortName } from './files'
import { all, list, maybe, N, T, YES } from './gives'
import { noHidden } from './letters'
import { giveMade, MADE } from './made-files'
import type { Office } from './office'
import { bookOf, LAKH, styleKey } from './table-book'
import { shaped, worked, type RawTable, type Table, type Value } from './table-parts'
import { keepTables, openTable, type StoredTable } from './table-store'
import { addUp, col, compared, looked, matching, NoColumn, sorted, stacked } from './table-work'
import { withAnswers } from './tools-files'
import { defineAction, NotDoneError, type ToolContext, type ToolDef, type ToolOutcome } from './tools'

const SAMPLE = 5
const MOST_ROWS = 40
/** Letters of rows in one answer. */
const ROOM = 7000
const MOST_FROM_ONE_FILE = 30

const id = z.string().max(20).describe('A table of this job, such as table1')
const column = z.string().trim().min(1).max(100).describe('The name of a column')
const sheetName = z.string().min(1).max(31).regex(/^[^:\\/?*[\]]+$/)
const where = z.array(z.strictObject({
  column, is: z.enum(['equals', 'not', 'has', 'more', 'less', 'empty', 'filled']), value: z.union([z.string().max(300), z.number()]).nullable().describe('Null for empty and filled'),
})).max(6).describe('All must hold. Empty for every row')

export interface TableToolsConfig { db: CoworkerDb; office: Office; now?: () => number }

/** Long cells are cut in what is shown, never in the table. */
const show = (v: Value): Value => (typeof v === 'string' && v.length > 160 ? `${v.slice(0, 160)}…` : v)
const about = (t: StoredTable): Record<string, unknown> => ({ table: t.id, name: t.name, columns: t.columns, rows: t.rows.length, first: t.rows.slice(0, SAMPLE).map((r) => r.cells.map(show)), ...(t.notes.length > 0 ? { notes: t.notes } : {}) })
const OPENED = list({ table: T, name: T, columns: z.array(T), rows: N, first: z.array(z.array(z.unknown())) })

export function tableTools(cfg: TableToolsConfig): ToolDef[] {
  const get = async (ctx: ToolContext, name: string): Promise<StoredTable> => {
    const t = await cfg.db.tx((q) => openTable(q, ctx.orgId, ctx.jobId, name))
    if (!t) throw new NotDoneError('no-such-table')
    return t
  }
  /** A wrong name of a column is told with the right ones, so the next try fits. */
  const named = async (work: () => Promise<ToolOutcome>): Promise<ToolOutcome> => {
    try { return await work() } catch (e) {
      if (e instanceof NoColumn) throw new NotDoneError(`no-such-column: "${e.want.slice(0, 60)}". There are: ${e.there.join(', ').slice(0, 400)}`)
      throw e
    }
  }
  const keep = async (ctx: ToolContext, tables: ReadonlyArray<Table & { file: string }>): Promise<StoredTable[]> => {
    const kept = await keepTables(cfg.db, ctx, tables, new Date(cfg.now?.() ?? Date.now()))
    if (!kept) throw new NotDoneError('too-many-tables')
    return kept
  }
  const out = (result: unknown): ToolOutcome => ({ result, label: 'private', outsideText: true })

  return [{
    id: 'tables', name: 'Work on tables', about: 'price lists and bills of quantities of any size: add up, compare, check, write to Excel',
    actions: {
      open: defineAction({
        returns: OPENED,
        risk: 'R', describe: 'Take the tables out of a file (Excel, CSV, Word, PDF, slides). You see the columns and the first rows; all rows are kept for the other tables tools.',
        args: z.strictObject({ file: z.string().max(60).describe('A file of this job, such as f1'), only: z.string().max(100).nullable().describe('One sheet or table by its name, or null for all') }), summary: () => 'Take the tables out of a file',
        run: async (a, ctx) => {
          const f = await cfg.db.tx((q) => openFile(q, ctx.orgId, ctx.jobId, a.file))
          if (!f) throw new NotDoneError('no-such-file')
          if (f.type === 'png' || f.type === 'jpg') throw new NotDoneError('a-picture-has-no-tables')
          const type = ['pdf', 'docx', 'xlsx', 'pptx'].includes(f.type) ? (f.type as 'pdf') : 'txt'
          const r = await cfg.office.open({ do: 'tables', type, bytes: f.bytes }, ctx.signal)
          if (!r.ok) throw new NotDoneError(r.why)
          const raw = (r.value.tables as RawTable[]).map((t) => ({ ...t, rows: t.rows.map((x) => x.map((c) => (typeof c === 'string' ? noHidden(c) : c))) }))
          const plain = worked(raw)
          const found = plain.flatMap((t, i) => shaped(t, raw[i]!.more) ?? []).filter((t) => a.only === null || t.name.toLowerCase().includes(a.only.trim().toLowerCase()))
          if (found.length === 0) throw new NotDoneError(a.only === null ? 'no-table-in-this-file' : 'no-such-table')
          const hidden = new Set(raw.filter((t) => t.hidden).map((t) => t.name))
          const notes = (t: Table): string[] => [...t.notes, ...(hidden.has(t.name) ? ['This sheet is hidden in the file.'] : []), ...(type === 'pdf' ? ['Taken from a PDF by where the words stand: compare the first rows and the total with the page before you use it.'] : [])]
          const kept = await keep(ctx, found.slice(0, MOST_FROM_ONE_FILE).map((t) => ({ ...t, notes: notes(t), file: shortName(f) })))
          // A sheet is nothing but its tables. In a letter or a tender, the words around them are still unread.
          const whole = f.type === 'xlsx' || f.type === 'csv'
          return { ...out(kept.map(about)), cover: whole && a.only === null && found.length <= MOST_FROM_ONE_FILE ? { opened: [{ id: shortName(f), name: f.name }] } : { used: [shortName(f)] } }
        },
      }),
      find: defineAction({
        returns: all({ columns: z.array(T), rows: z.array(z.array(z.unknown())), found: N, next: maybe(N) }),
        risk: 'R', describe: 'Find rows of a table. Each row begins with its number in the file. At most 40 at once: ask again with `next`. To add up, use tables__sum, never your head.',
        args: z.strictObject({ table: id, where, columns: z.array(column).max(20).describe('Which columns to show. Empty for all'), sort: z.strictObject({ column, down: z.boolean() }).nullable(), from: z.number().int().min(0).describe('0 to start') }), summary: () => 'Find rows in a table',
        run: (a, ctx) => named(async () => {
          const t = await get(ctx, a.table)
          const ks = a.columns.length > 0 ? a.columns.map((c) => col(t, c)) : t.columns.map((_, k) => k)
          const rows = sorted(t, matching(t, a.where), a.sort)
          const shown: Value[][] = []
          for (let i = a.from, size = 0; i < rows.length && shown.length < MOST_ROWS; i++) {
            const r = [rows[i]!.at, ...ks.map((k) => show(rows[i]!.cells[k] ?? null))]
            size += JSON.stringify(r).length
            if (size > ROOM && shown.length > 0) break
            shown.push(r)
          }
          const next = a.from + shown.length
          return out({ columns: ['row', ...ks.map((k) => t.columns[k]!)], rows: shown, found: rows.length, next: next < rows.length ? next : null })
        }),
      }),
      sum: defineAction({
        returns: all({ rows: N, sums: list({ column: T, sum: N, shown: T, counted: N, notFigures: z.array(z.unknown()) }), totalRowsLeftOut: z.array(N) }),
        risk: 'R', describe: 'Add up columns of a table, exactly, over all rows that fit. `by`: also for each value of a column, such as each supplier. Total rows of the file are left out by itself.',
        args: z.strictObject({ table: id, columns: z.array(column).min(1).max(6), where, by: column.nullable() }), summary: (a) => `Add up ${a.columns.join(', ')}`,
        run: (a, ctx) => named(async () => {
          const r = addUp(await get(ctx, a.table), a.columns, a.where, a.by)
          return out({ ...r, ...(r.groups && r.groups.length > 60 ? { groups: r.groups.slice(0, 60), groupsInAll: r.groups.length } : {}) })
        }),
      }),
      compare: defineAction({
        returns: all({ same: N, changed: z.array(z.unknown()), added: z.array(z.unknown()), gone: z.array(z.unknown()), counts: z.unknown(), sums: z.array(z.unknown()) }),
        risk: 'R', describe: 'Compare two versions of a table, such as an old and a new bill of quantities: what came, what went, which figures changed and by how much.',
        args: z.strictObject({ before: id, after: id, key: z.array(column).min(1).max(3).describe('The columns that name a row, such as Item no'), columns: z.array(column).max(20).describe('Which columns to compare. Empty for all they share') }), summary: () => 'Compare two versions of a table',
        run: (a, ctx) => named(async () => {
          const c = compared(await get(ctx, a.before), await get(ctx, a.after), a.key, a.columns)
          return out({ ...c, changed: c.changed.slice(0, MOST_ROWS), added: c.added.slice(0, MOST_ROWS), gone: c.gone.slice(0, MOST_ROWS), twice: c.twice.slice(0, 10), counts: { changed: c.changed.length, added: c.added.length, gone: c.gone.length } })
        }),
      }),
      check: defineAction({
        returns: all({ right: YES, wrong: list({ row: N, what: T }), count: N, units: list({ unit: T, written: z.array(T), rows: N }) }),
        risk: 'R', describe: 'Check a bill: is quantity × rate the amount in each row, is a rate, unit or total missing, are units mixed, has one item two rates.',
        args: z.strictObject({ table: id, item: column.nullable(), unit: column.nullable(), quantity: column.nullable(), rate: column.nullable(), amount: column.nullable() }), summary: () => 'Check the figures and units of a table',
        run: (a, ctx) => named(async () => {
          const r = looked(await get(ctx, a.table), a)
          return out({ right: r.wrong.length === 0, wrong: r.wrong.slice(0, MOST_ROWS), count: r.wrong.length, units: r.units.slice(0, 30) })
        }),
      }),
      stack: defineAction({
        returns: OPENED,
        risk: 'D', describe: 'Put several tables under one another, such as the quotes of six suppliers, with the same columns. The column "From" says where each row comes from.',
        args: z.strictObject({
          tables: z.array(z.strictObject({ table: id, as: z.string().trim().min(1).max(80).describe('What "From" shall say, such as the supplier') })).min(2).max(40),
          columns: z.array(z.strictObject({ name: z.string().trim().min(1).max(80), from: z.array(column).max(10).describe('What this column is called in the files, if it has other names there') })).min(1).max(20),
        }),
        summary: (a) => `Put ${a.tables.length} tables together`,
        run: async (a, ctx) => {
          const parts: Array<{ table: Table; as: string }> = []
          for (const x of a.tables) parts.push({ table: await get(ctx, x.table), as: x.as })
          return out((await keep(ctx, [{ ...stacked(parts, a.columns), file: '' }])).map(about))
        },
      }),
      write: defineAction({
        returns: MADE,
        risk: 'D', describe: 'Write whole tables into an Excel file: all rows, amounts as quantity × rate formulas, a total row, and if you want a sheet added up by one column. In lakh and crore style.',
        args: z.strictObject({
          name: z.string().min(1).max(120).describe('Name for the new file'),
          sheets: z.array(z.strictObject({
            table: id, name: sheetName, columns: z.array(column).max(40).describe('Which columns, in this order. Empty for all'),
            amount: z.strictObject({ quantity: column, rate: column, amount: column }).nullable().describe('Makes each amount a formula. The amount may be a new column. Null if there is none'),
            totals: z.array(column).max(10).describe('Columns to add up at the end'), by: column.nullable().describe('Also a sheet with the sums for each value of this column, such as each supplier'),
          })).min(1).max(10),
        }).refine((a) => new Set(a.sheets.map((s) => s.name.toLowerCase())).size === a.sheets.length, 'two sheets have the same name'),
        summary: (a) => `Write ${a.sheets.length === 1 ? 'a table' : `${a.sheets.length} tables`} into "${a.name}"`,
        run: (a, ctx) => named(async () => {
          const plans = []
          for (const s of a.sheets) plans.push({ table: await get(ctx, s.table), name: s.name, columns: s.columns, amount: s.amount, totals: s.totals, by: s.by })
          const { sheets, styled, notes } = bookOf(plans)
          if (new Set(sheets.map((s) => s.name.toLowerCase())).size !== sheets.length) throw new NotDoneError('two-sheets-have-the-same-name')
          const dressed = withAnswers(sheets).map((s, n) => ({ name: s.name, rows: s.rows.map((r, i) => r.map((c, k) => (!styled.has(styleKey(n, i, k)) ? c : typeof c === 'number' ? { number: c, style: LAKH } : typeof c === 'object' && c !== null ? { ...c, style: LAKH } : c))) }))
          const made = await cfg.office.open({ do: 'make', type: 'excel', spec: { sheets: dressed } }, ctx.signal)
          if (!made.ok) throw new NotDoneError(made.why)
          return giveMade(cfg, ctx, a.name, Buffer.from(made.value.bytes as Uint8Array), (back) => { const c = checkBook(sheets, back); return { ...c, faults: [...notes, ...c.faults] } }, { outside: true })
        }),
      }),
    },
  }]
}
