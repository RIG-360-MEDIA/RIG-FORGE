/** Comments and tracked changes of a Word file (B4): shown as a list with who, when, old and new; then settled one by one into a new file. */
import { z } from 'zod'

import { textFaults } from './file-check'
import { boxOf } from './file-kinds'
import { type OpenFile, shortName } from './files'
import { all, ANY, list, N, T, YES } from './gives'
import { noHidden } from './letters'
import { giveMade, type MadeAt } from './made-files'
import type { OfficeWork } from './office'
import { CHANGED, type Changed } from './tools-change'
import { defineAction, NotDoneError, type ActionDef, type ToolContext } from './tools'

export interface RemarksConfig extends MadeAt { get: (ctx: ToolContext, id: string) => Promise<OpenFile>; fileId: z.ZodString; name: z.ZodString }
interface Remarks { changes: Array<{ id: string; who: string; when: string; place: string; what: string; was: string; now: string }>; comments: Array<{ id: string; who: string; when: string; place: string; on: string; text: string; answers: Array<{ who: string; when: string; text: string }>; done: boolean }>; more: number; notes: string[] }
const MOST_SHOWN = 60
/** Room for one answer to the model. */
const ROOM = 10_000

const which = (what: string): z.ZodArray<z.ZodString> => z.array(z.string().trim().min(1).max(20)).max(300).describe(what)
const clean = <V>(v: V): V => JSON.parse(noHidden(JSON.stringify(v))) as V
/** As many lines as one answer holds, whole ones. */
function fitting<V>(rows: readonly V[], room: number): V[] {
  const out: V[] = []
  for (let size = 0, i = 0; i < rows.length; i++) { size += JSON.stringify(rows[i]).length; if (size > room && out.length > 0) break; out.push(rows[i]!) }
  return out
}

export function remarkActions(cfg: RemarksConfig): Record<string, ActionDef<never>> {
  const work = async (w: OfficeWork, ctx: ToolContext): Promise<Record<string, unknown>> => {
    const a = await cfg.office.open(w, ctx.signal)
    if (!a.ok) throw new NotDoneError(a.why)
    return a.value
  }
  const word = async (ctx: ToolContext, id: string): Promise<OpenFile> => {
    const f = await cfg.get(ctx, id)
    if (boxOf(f.type) !== 'docx') throw new NotDoneError('only-word-files-have-this')
    return f
  }
  return {
    list: defineAction({
      returns: all({ changes: list({ id: T, who: T, when: T, place: T, was: T, now: T }), comments: list({ id: T, who: T, place: T, on: T, text: T, answers: z.array(ANY), done: YES }), more: N }),
      risk: 'R', describe: 'List the tracked changes (k1, k2 …) and the comments (c1, c2 …) of a Word file: who, when, where, the old and the new words.',
      args: z.strictObject({ file: cfg.fileId, from: z.number().int().min(0).describe('0 to start; with many, the number already seen') }), summary: () => 'Look at the comments and tracked changes',
      run: async (a, ctx) => {
        const f = await word(ctx, a.file)
        const r = clean(await work({ do: 'remarks', bytes: f.bytes }, ctx) as unknown as Remarks)
        const rows = [...r.changes.map((x) => ({ is: 'change' as const, x })), ...r.comments.map((x) => ({ is: 'comment' as const, x }))]
        const some = fitting(rows.slice(a.from), Math.min(ROOM, (ctx.shown ?? ROOM + 1500) - 1500))
        const seen = a.from + some.length
        const left = rows.length - seen + r.more
        return {
          result: {
            changes: some.flatMap((s) => (s.is === 'change' ? [s.x] : [])), comments: some.flatMap((s) => (s.is === 'comment' ? [s.x] : [])), more: left,
            ...(left > 0 && some.length > 0 ? { tip: `Ask again with from: ${seen}.` } : rows.length === 0 ? { tip: 'This file has no comments and no tracked changes.' } : {}), ...(r.notes.length > 0 ? { notes: r.notes } : {}),
          },
          label: 'private', outsideText: true, cover: { used: [shortName(f)] },
        }
      },
    }),
    settle: defineAction({
      returns: CHANGED, longText: true, risk: 'D',
      describe: 'Accept or refuse tracked changes of a Word file, and answer, close or remove comments, into a new file. Take the names from remarks.list. Accept and refuse only what the person decided; changes you leave out stay open.',
      args: z.strictObject({
        file: cfg.fileId, name: cfg.name, accept: which('k1, k2 … or "all"'), refuse: which('k1, k2 … or "all"; with "all" on one side, the ones named on the other side are left out'),
        answers: z.array(z.strictObject({ comment: z.string().trim().min(1).max(20).describe('c1'), text: z.string().trim().min(1).max(4000).nullable().describe('What to answer, or null'), close: z.boolean().describe('Mark it as done') })).max(100),
        remove_comments: which('Comments to take out, with their answers'),
      }),
      summary: (a) => { const n = (k: number, one: string): string => (k === 0 ? '' : `${one} ${k}`); return `${[a.accept.includes('all') ? 'accept all' : n(a.accept.length, 'accept'), a.refuse.includes('all') ? 'refuse all others' : n(a.refuse.length, 'refuse'), n(a.answers.length, 'answer'), n(a.remove_comments.length, 'remove')].filter(Boolean).join(', ') || 'Settle nothing'} in "${a.name}"` },
      run: async (a, ctx) => {
        const f = await word(ctx, a.file)
        if (a.answers.some((x) => x.text === null && !x.close)) throw new NotDoneError('nothing-to-do: an answer needs words, or `close`')
        const at = `${new Date(cfg.now?.() ?? Date.now()).toISOString().slice(0, 19)}Z`
        const r = await work({ do: 'settle', bytes: f.bytes, what: { accept: a.accept, refuse: a.refuse, answers: a.answers, remove: a.remove_comments, at } }, ctx) as unknown as { bytes: Uint8Array; changed: Changed[]; notes: string[]; open: number }
        const changed = clean(r.changed)
        return giveMade(cfg, ctx, a.name, Buffer.from(r.bytes), () => ({
          holds: `${changed.length} settled, ${r.open === 0 ? 'no tracked change left open' : `${r.open} tracked change${r.open === 1 ? '' : 's'} left open`}, everything else as it was in ${shortName(f)}`,
          faults: [...a.answers.flatMap((x) => (x.text ? textFaults(x.text) : [])), ...r.notes].slice(0, 15),
        }), { before: f.bytes, outOf: [shortName(f)], outside: true, more: { changed: changed.slice(0, MOST_SHOWN), ...(changed.length > MOST_SHOWN ? { changedInAll: changed.length } : {}), stillOpen: [] } })
      },
    }),
  }
}
