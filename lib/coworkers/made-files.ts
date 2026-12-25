/**
 * Every file a coworker makes goes through here: it is opened again by the reading program, looked through by code, and
 * kept with its words, so the coworker is told at once what is empty, broken or missing in it.
 */
import type { CoworkerDb } from './db'
import { copyOfGiven } from './copies'
import { nameSlips, type Checked } from './file-check'
import { boxOf, familyOf } from './file-kinds'
import { keep, keepText, paperWords, shortName, typeOf } from './files'
import { all, N, T } from './gives'
import { noHidden } from './letters'
import type { Office } from './office'
import { ours } from './planted'
import { NotDoneError, type ToolContext, type ToolOutcome } from './tools'
import { z } from 'zod'

/** `holds`: what is in it, counted. `faults`: what was found on reading it back. */
export const MADE = all({ file: T.describe('f1, f2 …'), name: T, bytes: N, holds: T, faults: z.array(T) })
export interface ReadBack { text: string; notes: string[]; pages?: number; layout?: import('./file-check').Layout }


/** The files whose looks can be told from their inside: not old or OpenDocument ones. */
const LOOKS: Readonly<Record<string, 'word' | 'sheet' | 'slides'>> = { docx: 'word', xlsx: 'sheet', pptx: 'slides' }
/** What is wrong with the looks. In a changed file only what was not so before: the rest is as its owner made it. */
async function looksOf(at: MadeAt, type: string, bytes: Buffer, before: Uint8Array | undefined, ctx: ToolContext): Promise<string[]> {
  const kind = LOOKS[type]
  if (!kind) return []
  const see = async (b: Uint8Array): Promise<string[]> => { const r = await at.office.open({ do: 'look', kind, bytes: b }, ctx.signal); return r.ok ? r.value.faults as string[] : ['nobody could check how it looks: say so, and ask the person to look through it'] }
  const now = await see(bytes)
  if (now.length === 0 || !before) return now
  // How many numbers do not fit may change with the change; that the column is too narrow was so before.
  const what = (f: string): string => f.split(':')[0]!
  const old = (await see(before)).map(what)
  return now.filter((f) => !old.includes(what(f)))
}

export interface MadeAt { db: CoworkerDb; office: Office; now?: () => number }
export async function giveMade(
  at: MadeAt, ctx: ToolContext, called: string, bytes: Buffer,
  look: (back: ReadBack) => Checked | Promise<Checked>, o: { /** The file it was changed out of, as it was. */ before?: Uint8Array; /** Files it was made out of. */ outOf?: readonly string[]; /** Files it holds or shows. */ uses?: readonly string[]; /** Written from nothing, not changed out of another file: then the same words as a given file are no work. */ anew?: boolean; /** The findings hold words from outside. */ outside?: boolean; /** What else the coworker is told about it. */ more?: Readonly<Record<string, unknown>> } = {},
): Promise<ToolOutcome> {
  const t = typeOf(called, bytes)
  if ('why' in t) throw new NotDoneError(t.why)
  let back: ReadBack = { text: '', notes: [] }
  if (['pdf', 'word', 'sheet', 'slides'].includes(familyOf(t.type) ?? '')) {
    const r = await at.office.open({ do: 'read', type: boxOf(t.type), bytes, layout: true }, ctx.signal)
    // What our own reader cannot open, nobody should be given.
    if (!r.ok) throw new NotDoneError('made-file-cannot-be-opened')
    back = { ...(r.value as unknown as ReadBack), text: noHidden(String(r.value.text)) }
  }
  const seen = await look(back)
  const looks = await looksOf(at, t.type, bytes, o.before, ctx)
  const copy = await at.db.tx((q) => copyOfGiven(q, ctx.orgId, ctx.jobId, { type: t.type, bytes, text: o.anew ? back.text : null }))
  if (copy?.bytes) throw new NotDoneError(`only-a-copy: this is ${copy.of} without any change`)
  const k = await keep(at.db, ctx, 'coworker', called, bytes, new Date(at.now?.() ?? Date.now()))
  if (!k.ok) throw new NotDoneError(k.why)
  const papers = await at.db.tx(async (q) => { await keepText(q, ctx.orgId, k.file.id, back.text, back.notes); return paperWords(q, ctx.orgId, ctx.jobId) })
  const faults = [...(copy ? [`it says word for word what ${copy.of} says, which was given to you. That does not count as made: put in what was asked for, or say in your answer that only the looks are new`] : []), ...seen.faults, ...looks, ...(papers ? nameSlips(back.text, papers) : [])]
  const next = faults.length > 0 ? { next: ours('Look at each fault. Put right what is wrong and make the file again under the same name, or say in your answer why it is right as it is.') } : {}
  return {
    result: { file: shortName(k.file), name: k.file.name, bytes: k.file.size, holds: seen.holds, faults, ...o.more, ...next }, label: 'private', outsideText: o.outside ?? false,
    cover: { made: [{ id: shortName(k.file), name: k.file.name, outOf: o.outOf ?? [] }], ...(o.uses && o.uses.length > 0 ? { used: [...o.uses] } : {}) },
  }
}
