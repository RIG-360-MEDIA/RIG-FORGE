/**
 * Every file a coworker makes goes through here: it is opened again by the reading program, looked through by code, and
 * kept with its words, so the coworker is told at once what is empty, broken or missing in it.
 */
import type { CoworkerDb } from './db'
import { nameSlips, type Checked } from './file-check'
import { keep, keepText, paperWords, shortName, typeOf, type FileType } from './files'
import { all, N, T } from './gives'
import { noHidden } from './letters'
import type { Office } from './office'
import { NotDoneError, type ToolContext, type ToolOutcome } from './tools'
import { z } from 'zod'

/** `holds`: what is in it, counted. `faults`: what was found on reading it back. */
export const MADE = all({ file: T.describe('f1, f2 …'), name: T, bytes: N, holds: T, faults: z.array(T) })
export interface ReadBack { text: string; notes: string[]; pages?: number; layout?: import('./file-check').Layout }

const READABLE: readonly FileType[] = ['pdf', 'docx', 'xlsx', 'pptx']

export async function giveMade(
  at: { db: CoworkerDb; office: Office; now?: () => number }, ctx: ToolContext, called: string, bytes: Buffer,
  look: (back: ReadBack) => Checked | Promise<Checked>, o: { /** Files it was made out of. */ outOf?: readonly string[]; /** The findings hold words from outside. */ outside?: boolean } = {},
): Promise<ToolOutcome> {
  const t = typeOf(called, bytes)
  if ('why' in t) throw new NotDoneError(t.why)
  let back: ReadBack = { text: '', notes: [] }
  if (READABLE.includes(t.type)) {
    const r = await at.office.open({ do: 'read', type: t.type, bytes, layout: true }, ctx.signal)
    // What our own reader cannot open, nobody should be given.
    if (!r.ok) throw new NotDoneError('made-file-cannot-be-opened')
    back = { ...(r.value as unknown as ReadBack), text: noHidden(String(r.value.text)) }
  }
  const seen = await look(back)
  const k = await keep(at.db, ctx, 'coworker', called, bytes, new Date(at.now?.() ?? Date.now()))
  if (!k.ok) throw new NotDoneError(k.why)
  const papers = await at.db.tx(async (q) => { await keepText(q, ctx.orgId, k.file.id, back.text, back.notes); return paperWords(q, ctx.orgId, ctx.jobId) })
  const faults = [...seen.faults, ...(papers ? nameSlips(back.text, papers) : [])]
  const next = faults.length > 0 ? { next: 'Look at each fault. Put right what is wrong and make the file again under the same name, or say in your answer why it is right as it is.' } : {}
  return {
    result: { file: shortName(k.file), name: k.file.name, bytes: k.file.size, holds: seen.holds, faults, ...next }, label: 'private', outsideText: o.outside ?? false,
    cover: { made: [{ id: shortName(k.file), name: k.file.name, outOf: o.outOf ?? [] }] },
  }
}
