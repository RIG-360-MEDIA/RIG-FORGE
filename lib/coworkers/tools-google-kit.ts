/** Small parts the email, calendar and Drive tools share. */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { openFile } from './files'
import { NotDoneError, type ToolContext, type ToolOutcome } from './tools'

/** The numbers Outlook gives are longer than Google's. */
export const id = z.string().min(1).max(500)
export const email = z.string().max(254).email()
export const line = (max: number): z.ZodString => z.string().max(max).refine((s) => !/[\p{Cc}\u2028\u2029]/u.test(s), 'one line only')
export const files = z.array(z.strictObject({ id: z.string().max(60), name: z.string().max(120) })).max(10)
const MIME: Record<string, string> = {
  pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', png: 'image/png', jpg: 'image/jpeg', csv: 'text/csv', txt: 'text/plain', md: 'text/plain', json: 'application/json', xml: 'application/xml',
  doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint', zip: 'application/zip',
  docm: 'application/vnd.ms-word.document.macroEnabled.12', xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12', pptm: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12', xlsb: 'application/vnd.ms-excel.sheet.binary.macroEnabled.12',
  odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet', odp: 'application/vnd.oasis.opendocument.presentation',
}
/** Gmail takes 25 MB with the packing, so 18 MB of files. */
export const MAX_ATTACHED = 18 * 1024 * 1024
const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null)) as unknown
/** Mail, invitations and shared files are written by anyone. */
export const outside = (result: unknown): ToolOutcome => ({ result: plain(result), label: 'private', outsideText: true })
export const done = (result: unknown): ToolOutcome => ({ result: plain(result), label: 'private', outsideText: false })
/** What Google itself said when it took it. Only the number it gave: no address and no word of the thing. */
export const keptAs = (where: string, number: unknown): { proof?: string } => (typeof number === 'string' && /^[\w-]{1,480}={0,2}$/.test(number) ? { proof: `${where} keeps it as ${number}` } : {})
/** What was listed or opened, for the count. The shape is the service's own, so it is read with care. */
export const rows = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => x !== null && typeof x === 'object') : [])
export const thing = (r: Record<string, unknown>, kind: 'email' | 'file'): { id: string; name: string; kind: 'email' | 'file' } => ({ id: String(r.id), name: String((kind === 'email' ? r.subject : r.name) || r.id), kind })
export const listedIn = (o: ToolOutcome, field: string, kind: 'email' | 'file'): ToolOutcome => {
  const r = o.result as Record<string, unknown> | null
  const all = rows(r?.[field]).filter((x) => x.isFolder !== true)
  return { ...o, cover: { listed: all.map((x) => thing(x, kind)), more: r?.more === true || (typeof r?.matches === 'number' && r.matches > all.length) } }
}

export interface Attached { filename: string; mimeType: string; content: Buffer }
/** The files of this job that go along, exactly the ones named on the card. */
export async function attached(db: CoworkerDb, ctx: ToolContext, named: ReadonlyArray<{ id: string; name: string }>): Promise<Attached[]> {
  const all = await Promise.all(named.map(async (f) => {
    const x = await db.tx((q) => openFile(q, ctx.orgId, ctx.jobId, f.id))
    if (!x || x.name !== f.name) throw new NotDoneError(`no-such-file: ${f.name}`)
    return { filename: x.name, mimeType: MIME[x.type] ?? 'application/octet-stream', content: x.bytes }
  }))
  if (all.reduce((n, f) => n + f.content.length, 0) > MAX_ATTACHED) throw new NotDoneError('files-too-big-for-email')
  return all
}
