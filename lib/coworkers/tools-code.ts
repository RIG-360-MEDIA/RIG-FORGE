/**
 * Work that no ready tool does (own computer, F20): the coworker writes a small program and it runs in a box of its own
 * (code-box.ts). The program gets copies of files and tables of this job and nothing else; it cannot reach the internet,
 * Forge or the person's PC. So it needs no yes. What it makes becomes a file of the job like any other.
 */
import { z } from 'zod'

import type { CodeBox } from './code-box'
import type { CoworkerDb } from './db'
import { keep, openFile, shortName, typeOf } from './files'
import { all, list, N, T } from './gives'
import { noHidden } from './letters'
import { ours } from './planted'
import type { Table, Value } from './table-parts'
import { openTable } from './table-store'
import { defineAction, NotDoneError, type ToolContext, type ToolDef } from './tools'

const LONGEST_S = 90
const MOST_GIVEN = 60 * 1024 * 1024
/** What is printed counts as read by the coworker, so it is kept short. The rest belongs into a file. */
const MOST_PRINTED = 6_000

const cell = (v: Value): string => { const s = v === null ? '' : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
export const asCsv = (t: Pick<Table, 'columns' | 'rows'>): string => [t.columns, ...t.rows.map((r) => r.cells)].map((r) => r.map(cell).join(',')).join('\n') + '\n'
/** Its number in front: two files of one name stay two, and the coworker knows what it is called before it writes the program. */
export const nameInBox = (short: string, name: string): string => `${short}${/\.[a-z0-9]{1,8}$/i.exec(name)?.[0].toLowerCase() ?? ''}`
const bothEnds = (s: string): string => (s.length <= MOST_PRINTED ? s : `${s.slice(0, MOST_PRINTED / 4)}\n[…]\n${s.slice(-MOST_PRINTED * 3 / 4)}`)

const ENDS = { ok: ours('It ran to its end.'), error: ours('It broke off with an error. The last lines printed say why: put it right and run it again.'), time: ours('It took too long and was stopped. Make it do less, or do it in parts.') } as const

export function codeTools(cfg: { db: CoworkerDb; box: CodeBox; /** What this Python has besides its own parts. */ has: readonly string[]; now?: () => number }): ToolDef[] {
  const gather = async (ctx: ToolContext, files: readonly string[], tables: readonly string[]) => {
    const out: Array<{ name: string; bytes: Buffer }> = []
    const opened: Array<{ id: string; name: string }> = []
    for (const id of files) {
      const f = await cfg.db.tx((q) => openFile(q, ctx.orgId, ctx.jobId, id))
      if (!f) throw new NotDoneError(`no-such-file: ${id}`)
      out.push({ name: nameInBox(shortName(f), f.name), bytes: f.bytes })
      opened.push({ id: shortName(f), name: f.name })
    }
    for (const id of tables) {
      const t = await cfg.db.tx((q) => openTable(q, ctx.orgId, ctx.jobId, id))
      if (!t) throw new NotDoneError(`no-such-table: ${id}`)
      out.push({ name: `${t.id}.csv`, bytes: Buffer.from(asCsv(t), 'utf8') })
    }
    if (out.reduce((n, f) => n + f.bytes.length, 0) > MOST_GIVEN) throw new NotDoneError('too-much-at-once: give fewer or smaller files')
    return { out, opened }
  }
  return [{
    id: 'code', name: 'Small programs', about: 'a small Python program for what no other tool does: large sums, many files, charts, odd formats',
    actions: {
      run: defineAction({
        returns: all({ ended: T, printed: T, files: list({ file: T, name: T, bytes: N }), left: z.array(T) }),
        risk: 'D', longText: true,
        describe: `Run a Python program that you write, on your own computer. It has no internet and sees only the files you give it, in its own folder: file f1 is there as "f1" with its ending, table1 as "table1.csv". Print what you want to know. Every file it saves in its folder becomes a file of this job. Nothing else is kept: each run begins empty. ${cfg.has.length > 0 ? `It has ${cfg.has.join(', ')}.` : 'It has only what comes with Python itself.'} For a normal document, sum or table use the other tools: they check what they make.`,
        args: z.strictObject({
          what: z.string().trim().min(3).max(200).describe('What it does, in plain words for the person'),
          program: z.string().min(1).max(20_000),
          files: z.array(z.string().max(60)).max(20).nullable().describe('Files of this job it needs, or null'),
          tables: z.array(z.string().max(20)).max(20).nullable().describe('Tables of this job it needs, or null'),
        }),
        summary: (a) => `Run a small program: ${a.what}`,
        run: async (a, ctx) => {
          const { out, opened } = await gather(ctx, [...new Set(a.files ?? [])], [...new Set(a.tables ?? [])])
          const r = await cfg.box.go({ program: a.program, files: out, seconds: LONGEST_S }, ctx.signal)
          if (!r.ok) throw new NotDoneError(r.why === 'too-much-memory' ? 'too-much-memory: do it in smaller parts' : r.why)
          const files: Array<{ file: string; name: string; bytes: number }> = []
          const left = r.value.left.map((n) => `${noHidden(n)}: too large, or too many files`)
          for (const [n, f] of r.value.files.entries()) {
            const t = typeOf(f.name, f.bytes)
            // Its own number for each file: the same step run again finds what it kept the first time.
            const k = 'why' in t ? { ok: false as const, why: t.why } : await keep(cfg.db, { ...ctx, actionId: `${ctx.actionId}:${n}` }, 'coworker', f.name, f.bytes, new Date(cfg.now?.() ?? Date.now()))
            if (k.ok) files.push({ file: shortName(k.file), name: k.file.name, bytes: k.file.size })
            else left.push(`${noHidden(f.name)}: ${k.why}`)
          }
          return {
            result: { ended: ENDS[r.value.ended], printed: bothEnds(noHidden(r.value.printed)), files, left }, label: 'private', outsideText: true,
            cover: { ...(opened.length > 0 ? { opened } : {}), ...(files.length > 0 ? { made: files.map((f) => ({ id: f.file, name: f.name, outOf: opened.map((o) => o.id) })) } : {}) },
          }
        },
      }),
    },
  }]
}
