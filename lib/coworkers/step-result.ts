/** "See what came back": the start of what one step gave, for the person whose job it is. */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { meetingNotes, type MeetingNotes } from './meeting-notes'
import type { Person } from './passkeys'
import { cutText } from './record'
import { labelOf } from './visible'
import { isRecord, readable } from './words'

const SHOWN = 2000
export interface StepResult { text: string; more: boolean; hidden: boolean; /** Set when it is the notes of a meeting. */ meeting: MeetingNotes | null; /** Set when a file was changed in place. */ changes: FileChanges | null }
/** What a step changed in a file: old beside new. `more`: so many changes are not in the list. */
export interface FileChanges { rows: Array<{ place: string; was: string; now: string }>; more: number; open: string[] }
const CELL = 400
const cell = z.string().transform((s) => withoutCodes(cutText(s, CELL * 4)))
const cutCell = cell.transform((s) => cutText(s, CELL))
const changes = z.object({ changed: z.array(z.object({ place: cutCell, was: cutCell, now: cutCell })), changedInAll: z.number().int().optional(), stillOpen: z.array(cutCell).optional() })
/** Null when this step changed no file. Tables have their own way of saying it, so only the exact form counts. */
export function changesIn(result: unknown): FileChanges | null {
  const r = changes.safeParse(result)
  if (!r.success || r.data.changed.length + (r.data.stillOpen?.length ?? 0) === 0) return null
  const rows = r.data.changed.slice(0, 60)
  return { rows, more: Math.max(0, (r.data.changedInAll ?? r.data.changed.length) - rows.length), open: (r.data.stillOpen ?? []).slice(0, 40) }
}

const KEY = /-----BEGIN[^]*?(?:-----END[^-]*-----|$)|\b(?:sk|pk|ghp|gho|xox[abp]|AKIA|AIza|ya29)[-_A-Za-z0-9.]{12,}|\beyJ[\w-]+\.[\w-]+(?:\.[\w-]+)?/g
/** The word stays, what follows it goes: "password: [hidden]". */
const CODE = /((?:pass\s?word|passcode|passwd|\bpwd\b|\bm?pin\b(?!\s?code)|\botp\b|\bcvv\b|\bone[- ]time code\b|\bverification code\b|\bsecret\b|\btoken\b|\bapi[- _]?key\b|पासवर्ड|ओटीपी)["']?\s*(?:is|=|:|-|है)?\s*["']?)(?=\S*[\d!@#$%^&*_=+])[^\s"',;]{3,}/giu

export function withoutCodes(text: string): string {
  return text.replace(KEY, '[hidden]').replace(CODE, '$1[hidden]')
}

const NAME = /pass\s?word|pass\s?code|passwd|\bpwd\b|\bpin\b(?!\s?code)|\botp\b|\bcvv\b|\bsecret\b|\btoken\b|\bapi ?key\b/i
const flat = (v: unknown): v is string | number | boolean => ['string', 'number', 'boolean'].includes(typeof v)
const said = (v: string | number | boolean): string => (typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v))

/** The same result as lines a person can read: short facts first, then lists, then long text. */
export function inLines(value: unknown, depth = 0): string {
  if (flat(value)) return said(value)
  if (Array.isArray(value)) return value.map((v) => `• ${inLines(v, depth + 1).replace(/\n/g, '\n  ')}`).join('\n')
  if (!isRecord(value) || depth > 6) return value === null || value === undefined ? '' : readable(value)
  const all = Object.entries(value).filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && v.length === 0))
  if (all.length === 1 && !NAME.test(labelOf(all[0]![0]))) return inLines(all[0]![1], depth + 1)
  const short = all.filter(([, v]) => flat(v) && !(typeof v === 'string' && (v.length > 200 || v.includes('\n'))))
  const rest = all.filter((e) => !short.includes(e))
  return [
    ...short.map(([k, v]) => `${labelOf(k)}: ${NAME.test(labelOf(k)) ? '[hidden]' : said(v as string | number | boolean)}`),
    ...rest.map(([k, v]) => `${short.length + rest.length > 1 ? `${labelOf(k)}:\n` : ''}${inLines(v, depth + 1)}`),
  ].join('\n')
}

/** Null when there is no such step, or it belongs to someone else: the page cannot tell which. */
export async function stepResult(db: CoworkerDb, who: Person, stepId: string): Promise<StepResult | null> {
  return db.tx(async (q) => {
    const [a] = await q<{ result: unknown; tool: string; action: string }>(
      `SELECT a."result", a."tool", a."action" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId" WHERE a."organizationId" = $1 AND a."id" = $2 AND j."userId" = $3 AND a."result" IS NOT NULL`, who.orgId, stepId, who.userId)
    if (!a) return null
    const full = inLines(a.result)
    // Cleaned before it is cut, or half a key could be left at the end.
    const clean = withoutCodes(cutText(full, SHOWN * 4))
    return { text: cutText(clean, SHOWN), more: full.length > SHOWN * 4 || clean.length > SHOWN, hidden: clean.includes('[hidden]'), meeting: a.tool === 'files' && a.action === 'meeting' ? meetingNotes(a.result) : null, changes: changesIn(a.result) }
  })
}
