/**
 * The book as plain files in a folder outside the database, see lib/coworkers/book.ts. One line is one thing, one file is one
 * month. A line counts as written only when the disk has it. A line that a crash cut off is left out: it was never marked as
 * written, so it comes again.
 */
import { randomUUID } from 'node:crypto'
import { open, readdir, readFile, rename, stat, unlink } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'

import { GONE_KINDS, type Book, type GoneLine, type Head } from '../../lib/coworkers/book'

const lineSchema = z.object({ beat: z.number().int().min(0), no: z.number().int(), at: z.string().min(1), org: z.string().min(1), kind: z.enum(GONE_KINDS), ref: z.string().min(1) })
const headSchema = z.object({ org: z.string().min(1), seq: z.number().int(), hash: z.string(), at: z.string() })
const FILE = /^(gone|heads)-(\d{4})-(\d{2})\.jsonl$/

/** Throws when the folder is not there: a folder that was not connected must never look like an empty book. */
export async function fileBook(dir: string, now: () => number = Date.now): Promise<Book> {
  if (!path.isAbsolute(dir) || !(await stat(dir).then((s) => s.isDirectory(), () => false))) throw new Error('the folder for the book is not there')
  const at = (name: string): string => path.join(dir, name)
  // Several workers may share the folder: with one name for all, one takes the other's half-made file away.
  const fresh = at(`beat-${randomUUID()}.new`)
  const names = async (kind: 'gone' | 'heads'): Promise<string[]> => (await readdir(dir)).filter((n) => FILE.exec(n)?.[1] === kind).sort()

  const append = async (kind: 'gone' | 'heads', rows: readonly unknown[]): Promise<void> => {
    if (rows.length === 0) return
    const f = await open(at(`${kind}-${new Date(now()).toISOString().slice(0, 7)}.jsonl`), 'a+')
    try {
      const { size } = await f.stat()
      const last = size > 0 ? (await f.read(Buffer.alloc(1), 0, 1, size - 1)).buffer.toString() : '\n'
      await f.appendFile(`${last === '\n' ? '' : '\n'}${rows.map((r) => JSON.stringify(r)).join('\n')}\n`)
      await f.sync()
    } finally { await f.close() }
  }
  const read = async <T>(kind: 'gone' | 'heads', schema: z.ZodType<T>): Promise<{ rows: T[]; unreadable: number }> => {
    const rows: T[] = []
    let unreadable = 0
    for (const n of await names(kind)) for (const text of (await readFile(at(n), 'utf8')).split('\n')) {
      if (text.trim() === '') continue
      const r = schema.safeParse(parsed(text))
      if (r.success) rows.push(r.data)
      else unreadable += 1
    }
    return { rows, unreadable }
  }

  return {
    beat: async () => {
      const text = await readFile(at('beat.txt'), 'utf8').catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e })
      const inFile = text !== null && /^\d{1,15}\s*$/.test(text) ? Number(text) : null
      // Written lines are the safer witness when that small file is damaged.
      const inLines = (await read('gone', lineSchema)).rows.reduce<number | null>((m, l) => Math.max(m ?? 0, l.beat), null)
      return inFile === null ? inLines : Math.max(inFile, inLines ?? 0)
    },
    setBeat: async (n) => {
      const f = await open(fresh, 'w')
      try { await f.writeFile(`${n}\n`); await f.sync() } finally { await f.close() }
      await rename(fresh, at('beat.txt'))
    },
    add: (lines: readonly GoneLine[]) => append('gone', lines),
    gone: async (from) => { const r = await read('gone', lineSchema); return { lines: r.rows.filter((l) => l.beat >= from), unreadable: r.unreadable } },
    addHeads: (h: readonly Head[]) => append('heads', h),
    head: async (org) => (await read('heads', headSchema)).rows.filter((h) => h.org === org).at(-1) ?? null,
    clean: async (before) => {
      for (const n of [...await names('gone'), ...await names('heads')]) {
        const [, , y, m] = FILE.exec(n)!
        if (Date.UTC(Number(y), Number(m), 1) < before.getTime()) await unlink(at(n))
      }
    },
  }
}
const parsed = (text: string): unknown => { try { return JSON.parse(text) } catch { return null } }
