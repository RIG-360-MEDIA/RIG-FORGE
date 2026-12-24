/** Takes the files out of a ZIP file into the job. Each one goes through the same door as an upload; programs stay inside. */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { keep, type OpenFile, shortName } from './files'
import { all, list, N, T } from './gives'
import { noHidden } from './letters'
import type { Office } from './office'
import { defineAction, NotDoneError, type ToolContext, type ToolDef } from './tools'

/** Why a file stayed inside, as the coworker tells it. */
const WHY: Readonly<Record<string, string>> = {
  'a-program': 'a program: Forge never opens one', 'too-big': 'too big', broken: 'broken', locked: 'locked with a password', 'packed-too-deep': 'a ZIP in a ZIP in a ZIP: too deep', 'too-many-files': 'no more room for files in this job',
  empty: 'empty', 'unknown-type': 'a kind Forge does not open', 'other-packing': 'packed as RAR or 7-Zip, not as ZIP',
}
const MOST_LEFT = 40

export interface UnpackConfig { db: CoworkerDb; office: Office; now?: () => number; get: (ctx: ToolContext, id: string) => Promise<OpenFile> }

/** Two files of one name from two folders: the folder says which is which. */
export function namesFor(paths: readonly string[]): string[] {
  const last = (p: string): string => p.split('/').at(-1)!
  const often = new Map<string, number>()
  for (const p of paths) often.set(last(p).toLowerCase(), (often.get(last(p).toLowerCase()) ?? 0) + 1)
  return paths.map((p) => (often.get(last(p).toLowerCase())! > 1 && p.includes('/') ? `${p.split('/').slice(-2).join(' - ')}` : last(p)))
}

export function unpackAction(cfg: UnpackConfig): ToolDef['actions'] {
  return {
    unpack: defineAction({
      returns: all({ files: list({ file: T, name: T, from: T, bytes: N }), left: list({ name: T, why: T }) }),
      risk: 'D', describe: 'Take the files out of a ZIP file into this job, also out of a ZIP inside it. Programs stay inside.',
      args: z.strictObject({ file: z.string().max(60).describe('The ZIP file, such as f1'), only: z.array(z.string().min(1).max(300)).min(1).max(50).nullable().describe('Only these, by their names in the ZIP, or null for all') }),
      summary: () => 'Take the files out of a ZIP file',
      run: async (a, ctx) => {
        const f = await cfg.get(ctx, a.file)
        if (f.type !== 'zip') throw new NotDoneError('not-a-zip-file')
        const r = await cfg.office.open({ do: 'unpack', bytes: f.bytes, only: a.only }, ctx.signal)
        if (!r.ok) throw new NotDoneError(r.why)
        const got = r.value as { files: Array<{ name: string; bytes: Uint8Array }>; left: Array<{ name: string; why: string }>; missing: string[] }
        const left = got.left.map((x) => ({ name: noHidden(x.name), why: WHY[x.why] ?? x.why }))
        const files: Array<{ file: string; name: string; from: string; bytes: number }> = []
        const names = namesFor(got.files.map((x) => x.name))
        for (const [n, x] of got.files.entries()) {
          // Its own number for each file: the same step run again finds what it kept the first time.
          const k = await keep(cfg.db, { ...ctx, actionId: `${ctx.actionId}:${n}` }, 'computer', names[n]!, Buffer.from(x.bytes), new Date(cfg.now?.() ?? Date.now()))
          if (k.ok) files.push({ file: shortName(k.file), name: k.file.name, from: noHidden(x.name).slice(0, 300), bytes: k.file.size })
          else left.push({ name: noHidden(x.name).slice(0, 200), why: WHY[k.why] ?? k.why })
        }
        left.push(...got.missing.map((name) => ({ name, why: 'not in this ZIP file' })))
        if (files.length === 0) throw new NotDoneError(left.length > 0 ? `nothing-came-out: ${left.slice(0, 5).map((x) => `${x.name} (${x.why})`).join(', ')}` : 'this-zip-is-empty')
        return {
          result: { files, left: left.slice(0, MOST_LEFT) }, label: 'private', outsideText: true,
          cover: { opened: [{ id: shortName(f), name: f.name }], listed: files.map((x) => ({ id: x.file, name: x.name })) },
        }
      },
    }),
  }
}
