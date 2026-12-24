/**
 * A fact that is over, with nothing in its place: "we no longer buy from them" (PJ10). It is not lost: it stays with the
 * days it was true, so "who was it before June" has an answer. Somebody who may change the note can bring it back.
 */
import type { Query } from './db'
import { dayOf } from './memory-dates'
import { mayAccept, MINE, type NoteDb } from './notes'
import type { Person } from './passkeys'
import { appendRecord } from './record'

const named = (n: NoteDb): string => (n.scope === 'me' ? 'own memory' : `${n.scope}: ${n.topic}`)

async function open(q: Query, who: Person, id: string, status: 'kept' | 'old'): Promise<NoteDb | null> {
  const [n] = await q<NoteDb>(`SELECT n.* FROM "CoworkerNote" n WHERE n."id" = $3 AND n."kind" = 'fact' AND n."status" = $4 AND ${MINE} FOR UPDATE OF n`, who.orgId, who.userId, id, status)
  return n && (await mayAccept(q, who, n.scope, n.projectId)) ? n : null
}

/** `day`: the last day it is true, today when left out. A day to come only sets the end. `by`: the note that takes its place. */
export async function endNote(q: Query, who: Person, id: string, now: Date, o: { day?: string; by?: string } = {}): Promise<boolean> {
  const today = dayOf(now)
  const day = o.day ?? today
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || Number.isNaN(Date.parse(day))) return false
  const n = await open(q, who, id, 'kept')
  if (!n) return false
  if (day > today) await q(`UPDATE "CoworkerNote" SET "trueUntil" = $3::date WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, id, day)
  else await q(`UPDATE "CoworkerNote" SET "status" = 'old', "endedBy" = $3, "trueUntil" = GREATEST(COALESCE("trueFrom", $4::date), $4::date), "changedAt" = $5::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, id, o.by ?? 'said-over', day, now.toISOString())
  await appendRecord(q, { orgId: who.orgId, event: 'note-ended', jobId: null, actorId: who.userId, summary: named(n) }, now)
  return true
}

/** It is true after all, without an end. Not when another one with its name has taken its place. */
export async function bringBack(q: Query, who: Person, id: string, now: Date): Promise<boolean> {
  const n = await open(q, who, id, 'old')
  if (!n?.endedBy) return false
  const rows = await q(
    `UPDATE "CoworkerNote" n SET "status" = 'kept', "endedBy" = NULL, "trueUntil" = NULL, "changedAt" = $3::timestamptz WHERE n."organizationId" = $1 AND n."id" = $2
       AND NOT EXISTS (SELECT 1 FROM "CoworkerNote" l WHERE l."organizationId" = $1 AND l."kind" = 'fact' AND l."status" = 'kept' AND l."scope" = n."scope" AND l."projectId" IS NOT DISTINCT FROM n."projectId" AND (n."scope" <> 'me' OR l."userId" = n."userId") AND lower(l."topic") = lower(n."topic")) RETURNING "id"`, who.orgId, id, now.toISOString())
  if (rows.length === 0) return false
  await appendRecord(q, { orgId: who.orgId, event: 'note-kept', jobId: null, actorId: who.userId, summary: named(n) }, now)
  return true
}
