/**
 * "It is right when …", counted by code instead of believed: a small fixed list that needs no model. What is not met comes
 * back in words the coworker can act on.
 */
import { z } from 'zod'

import { indian } from './amounts'
import { exactLess, exactSum } from './exact'
import { textFaults } from './file-check'
import { familyOf } from './file-kinds'
import { plainWords } from './quotes'
import { figure, isTotalRow } from './table-check'
import { columnAt, type Table } from './table-parts'

const file = z.string().min(1).max(200).describe('The file: f3, or its name')
const line = z.string().trim().min(1).max(300)
export const RIGHT_WHEN = z.discriminatedUnion('is', [
  z.strictObject({ is: z.literal('there'), file }).describe('The file was made in this job; one that was given, or a copy of it, does not count'),
  z.strictObject({ is: z.literal('headings'), file, all: z.array(line).min(1).max(40) }).describe('It has all these headings'),
  z.strictObject({ is: z.literal('has'), file, all: z.array(line).min(1).max(100) }).describe('All these words, names or figures stand in it'),
  z.strictObject({ is: z.literal('nothing-open'), file }).describe('No "TBD", no empty place to fill in, no broken figure'),
  z.strictObject({ is: z.literal('sum'), file, column: line, equals: z.number().nullable().describe('Null: the total in the file must be the sum of its rows') }).describe('A column adds up'),
  z.strictObject({ is: z.literal('pages'), file, least: z.number().int().min(1).nullable(), most: z.number().int().min(1).nullable() }).describe('How many pages or slides'),
])
export type RightWhen = z.infer<typeof RIGHT_WHEN>
/** For the one who has to meet it. */
export function pointInWords(c: RightWhen): string {
  switch (c.is) {
    case 'there': return `${c.file} is made`
    case 'headings': return `${c.file} has the headings: ${c.all.join('; ')}`
    case 'has': return `in ${c.file} stands: ${c.all.join('; ')}`
    case 'nothing-open': return `${c.file} has nothing left open: no "TBD", no empty place, no broken figure`
    case 'sum': return c.equals === null ? `in ${c.file} the total of "${c.column}" is the sum of its rows` : `in ${c.file} the column "${c.column}" adds up to ${indian(c.equals)}`
    case 'pages': return `${c.file} has ${[c.least === null ? '' : `at least ${c.least}`, c.most === null ? '' : `at most ${c.most}`].filter(Boolean).join(' and ')} pages`
  }
}
export interface CheckedFile { id: string; name: string; type: string; text: string; tables: readonly Table[]; /** Why it does not count as made. */ notMade?: string | undefined }

const bare = (s: string): string => plainWords(s).replace(/^(?:\(?(?:[\divxlc]{1,4}|[a-z])[.):]|\d+(?:\.\d+)+)\s*/i, '').replace(/[:.]\s*$/, '')
/** A PDF gives Hindi back in the order it is drawn. */
const jumbled = (s: string): string => [...bare(s).replace(/\s/g, '')].sort().join('')
const sameLine = (a: string, b: string, pdf: boolean): boolean => bare(a) === bare(b) || (pdf && /[\u0900-\u097f]/.test(b) && jumbled(a) === jumbled(b))

export const named = (files: readonly CheckedFile[], want: string): CheckedFile | undefined => {
  const w = plainWords(want)
  // The newest first: an older one of the same name was replaced.
  return [...files].reverse().find((f) => f.id.toLowerCase() === w || plainWords(f.name) === w || plainWords(f.name.replace(/\.\w{2,4}$/, '')) === w)
}

/** Empty when all is met. */
export function unmet(checks: readonly RightWhen[], files: readonly CheckedFile[]): string[] {
  return checks.flatMap((c) => {
    const f = named(files, c.file)
    if (!f) return [`there is no file "${c.file}"`]
    return missing(c, f).map((m) => `${f.id} ${f.name}: ${m}`)
  })
}

function missing(c: RightWhen, f: CheckedFile): string[] {
  const lines = f.text.split('\n').map((l) => l.trim()).filter(Boolean)
  switch (c.is) {
    case 'there': return f.notMade ? [f.notMade] : []
    case 'headings': {
      const heads = familyOf(f.type) === 'word' ? lines.filter((l) => /^#{1,6} /.test(l)).map((l) => l.replace(/^#+ /, '')) : familyOf(f.type) === 'sheet' ? lines.flatMap((l) => /^\[sheet (.*)\]$/.exec(l)?.[1] ?? []) : lines
      return c.all.filter((h) => !heads.some((l) => sameLine(l, h, f.type === 'pdf'))).map((h) => `the heading "${h}" is missing`)
    }
    case 'has': {
      const [text, letters] = [plainWords(f.text), plainWords(f.text).replace(/\s/g, '')]
      // 50,000 does not stand in 4,50,000.
      const cut = (a: string, b: string): boolean => /[\p{L}\p{M}\p{N}]$/u.test(a) && /^[\p{L}\p{M}\p{N}]/u.test(b) || (/\d[,.]?$/.test(a) && /^[,.]?\d/.test(b))
      const there = (v: string): boolean => {
        const w = plainWords(v)
        for (let at = text.indexOf(w); at >= 0; at = text.indexOf(w, at + 1)) if (!cut(text.slice(Math.max(0, at - 2), at), w) && !cut(w, text.slice(at + w.length, at + w.length + 2))) return true
        // Lines break in the middle of a sentence, and Hindi in a PDF is put in another order.
        return w.length >= 12 && letters.includes(w.replace(/\s/g, '')) ? true : f.type === 'pdf' && /[\u0900-\u097f]/.test(v) && lines.some((l) => jumbled(l).length >= jumbled(v).length && holds(jumbled(l), jumbled(v)))
      }
      return c.all.filter((v) => !there(v)).map((v) => `"${v}" does not stand in it`)
    }
    case 'nothing-open': return textFaults(f.text)
    case 'sum': return sums(c.column, c.equals, f)
    case 'pages': {
      const n = lines.filter((l) => /^\[(?:page|slide) \d+\]$/.test(l)).length
      if (n === 0) return ['its pages cannot be counted: only those of a PDF or of slides can']
      return [...(c.least !== null && n < c.least ? [`it has ${n} pages, at least ${c.least} are needed`] : []), ...(c.most !== null && n > c.most ? [`it has ${n} pages, at most ${c.most} are allowed`] : [])]
    }
  }
}
/** Every letter of the short one is in the long one, as often as needed. Both are sorted. */
function holds(long: string, short: string): boolean {
  let i = 0
  for (const x of long) if (x === short[i]) i++
  return i >= short.length
}

function sums(column: string, equals: number | null, f: CheckedFile): string[] {
  const t = f.tables.find((x) => columnAt(x.columns, column) >= 0)
  if (!t) return [`no table has the column "${column}"`]
  const k = columnAt(t.columns, column)
  const row = (r: Table['rows'][number]): boolean => isTotalRow(r.cells)
  const rows = t.rows.filter((r) => !row(r)).map((r) => figure(r.cells[k])).filter((n): n is number => n !== null)
  const sum = exactSum(rows)
  // Each row may have been rounded before it was written down.
  const off = (a: number): boolean => Math.abs(exactLess(a, sum)) > 0.005 * Math.max(1, rows.length)
  if (equals !== null) return Math.abs(exactLess(equals, sum)) > 0.005 ? [`"${column}" adds up to ${indian(sum)}, not to ${indian(equals)}`] : []
  const said = t.rows.filter(row).map((r) => figure(r.cells[k])).filter((n): n is number => n !== null)
  if (said.length === 0) return [`no row holds the total of "${column}"; its rows add up to ${indian(sum)}`]
  return off(said.at(-1)!) ? [`the total of "${column}" says ${indian(said.at(-1)!)}, but its rows add up to ${indian(sum)}`] : []
}
