/**
 * Which words are the person's own. A pasted mail stands in the same box, and links can fill the box too, so the page
 * says which part was typed. Without that, a long text or one that looks like a mail counts as pasted (WM9).
 */
import { z } from 'zod'

import type { Query } from './db'

export type How = 'typed' | 'pasted' | 'link'
export interface Part { from: number; to: number; how: How }
const partSchema = z.array(z.strictObject({ from: z.number().int().min(0), to: z.number().int().min(0), how: z.enum(['typed', 'pasted', 'link']) })).max(200)

const TYPED_AT_MOST = 600
const MAIL = /^\s*(?:from|to|cc|sent|date|subject|de|प्रेषक|विषय|सेवा में|दिनांक)\s*[:：]/gimu
const FORWARDED = /^\s*>|-{3,}\s*(?:original|forwarded) message|^\s*on .{5,80} wrote:|begin forwarded message/im
export const looksPasted = (text: string): boolean => text.length > TYPED_AT_MOST || (text.match(MAIL)?.length ?? 0) >= 2 || FORWARDED.test(text)

/** What the page sent, for the text without the blanks around it. Null when it makes no sense: then the rule above decides. */
export function partsOf(raw: string, given: unknown): Part[] | null {
  const read = partSchema.safeParse(given)
  if (!read.success || read.data.length === 0) return null
  const skipped = raw.length - raw.trimStart().length
  const length = raw.trim().length
  const parts = read.data.map((p) => ({ ...p, from: Math.max(0, p.from - skipped), to: Math.min(length, p.to - skipped) })).filter((p) => p.to > p.from).sort((a, b) => a.from - b.from)
  return parts.length === 0 || parts.some((p, i) => i > 0 && p.from < parts[i - 1]!.to) ? null : parts
}

/** Words that no part names count as pasted: the safe side. */
export function split(text: string, parts: readonly Part[] | null): { typed: string[]; pasted: string[] } {
  if (!parts || parts.length === 0) return looksPasted(text) ? { typed: [], pasted: [text] } : { typed: [text], pasted: [] }
  const [typed, pasted]: [string[], string[]] = [[], []]
  let at = 0
  for (const p of parts) {
    if (p.from > at) pasted.push(text.slice(at, p.from))
    ;(p.how === 'typed' ? typed : pasted).push(text.slice(p.from, p.to))
    at = p.to
  }
  if (at < text.length) pasted.push(text.slice(at))
  const said = (list: string[]): string[] => list.map((s) => s.trim()).filter((s) => s !== '')
  return { typed: said(typed), pasted: said(pasted) }
}

export interface Said { id: string; at: Date; typed: string[]; pasted: string[] }
/** What the person said in this job: the first message and all later ones, oldest first. */
export async function saidIn(q: Query, orgId: string, userId: string, jobId: string): Promise<Said[]> {
  const rows = await q<{ id: string; text: string; at: Date; parts: Part[] | null }>(
    `SELECT "id", "goal" AS text, "createdAt" AS at, "goalParts" AS parts, 0::bigint AS n FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL
     UNION ALL SELECT m."id", m."text", m."createdAt", m."parts", m."seq" FROM "CoworkerMessage" m JOIN "CoworkerJob" j ON j."id" = m."jobId" AND j."organizationId" = m."organizationId" WHERE m."organizationId" = $1 AND m."jobId" = $2 AND j."userId" = $3 AND j."parentJobId" IS NULL AND m."role" = 'person' ORDER BY n`, orgId, jobId, userId)
  return rows.map((r) => ({ id: r.id, at: r.at, ...split(r.text, r.parts) }))
}
