/**
 * What the person said no to is not put before them again (PJ9, R13). Only keyed sums are kept, never the words. The same
 * subject with other figures is a new thing and may be asked; so is the same thing when the person asks to remember it.
 */
import { randomUUID } from 'node:crypto'

import type { Query } from './db'
import { REMEMBER, secretOf } from './memory-forget'
import { contentMarks } from './memory-trace'
import type { Sum } from './memory-trace'
import type { Person } from './passkeys'

interface Told { scope: string; projectId: string | null; topic: string; text: string }
interface NoDb { id: string; words: string[]; figures: string; at: Date }
const figuresOf = (s: string): string => (s.replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 0x966)).match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, '')).sort().join(' ')
const marks = (a: Told, sum: Sum): { words: string[]; figures: string } => ({ words: contentMarks(`${a.topic}\n${a.text}`).map(sum), figures: sum(`f:${figuresOf(`${a.topic} ${a.text}`)}`) })

/** `forAll`: said by somebody who decides for the project or the firm. Otherwise it only holds for this person. */
export async function sayNo(q: Query, who: Person, a: Told, forAll: boolean, now: Date): Promise<void> {
  const m = marks(a, await secretOf(q, who.orgId))
  if (m.words.length === 0) return
  await q(`INSERT INTO "CoworkerSaidNo" ("id","organizationId","scope","userId","projectId","words","figures","forAll","at") VALUES ($1,$2,$3,$4,$5,$6::text[],$7,$8::boolean,$9::timestamptz)`,
    randomUUID(), who.orgId, a.scope, who.userId, a.projectId, m.words, m.figures, a.scope !== 'me' && forAll, now.toISOString())
}

async function like(q: Query, who: Person, a: Told): Promise<NoDb[]> {
  const rows = await q<NoDb>(`SELECT * FROM "CoworkerSaidNo" WHERE "organizationId" = $1 AND ("userId" = $2 OR "forAll") AND "scope" = $3 AND "projectId" IS NOT DISTINCT FROM $4`, who.orgId, who.userId, a.scope, a.projectId)
  if (rows.length === 0) return []
  const m = marks(a, await secretOf(q, who.orgId))
  return rows.filter((r) => {
    const both = m.words.filter((w) => r.words.includes(w)).length
    return r.figures === m.figures && both > 0 && both >= Math.ceil(Math.min(m.words.length, r.words.length) * 0.8) && Math.abs(m.words.length - r.words.length) <= 2
  })
}

/** `typed`: what the person typed in this job. "Remember …" after the no opens it again. */
export async function saidNoTo(q: Query, who: Person, a: Told, typed: ReadonlyArray<{ text: string; at: Date }>): Promise<boolean> {
  return (await like(q, who, a)).some((r) => !typed.some((t) => t.at > r.at && REMEMBER.test(t.text)))
}

/** The person wrote it themselves on the page: then the no is taken back. */
export async function takeBackNo(q: Query, who: Person, a: Told): Promise<void> {
  const ids = (await like(q, who, a)).map((r) => r.id)
  if (ids.length > 0) await q(`DELETE FROM "CoworkerSaidNo" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, who.orgId, ids)
}
