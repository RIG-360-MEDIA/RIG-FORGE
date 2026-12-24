/**
 * Before a file on the person's PC is written over: this job must have had that file open, or nobody knows what is lost.
 * And the card says what is different in the new one, place by place, when it was made by changing the old one.
 */
import type { Query } from './db'
import { JOB_FAMILY } from './job-family'
import type { CardNote, Noted } from './tools'
import { isRecord } from './words'

const SHOWN = 12
const LONG = 90
export const NOT_OPENED = 'this-file-was-never-opened-here: bring it in with pc.get and look at it first, then write over it'

/** Fetched, saved or already written over by this job or a helper in it. */
export async function openedHere(q: Query, orgId: string, jobId: string, path: string): Promise<boolean> {
  const rows = await q(`${JOB_FAMILY} SELECT 1 AS x FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM family) AND "tool" = 'pc' AND "action" IN ('get','save','replace') AND "status" = 'done' AND lower("args"->>'path') = lower($3) LIMIT 1`, orgId, jobId, path)
  return rows.length > 0
}

const cut = (v: unknown): string => { const t = [...(typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim()]; return t.length > LONG ? `${t.slice(0, LONG).join('')}…` : t.join('') }

/** What `docs.change` and its like wrote down when they made this file. */
async function changedIn(q: Query, orgId: string, fileId: string): Promise<CardNote[]> {
  const [r] = await q<{ result: unknown }>(`SELECT a."result" FROM "CoworkerFile" f JOIN "CoworkerAction" a ON a."organizationId" = f."organizationId" AND a."id" = f."actionId" WHERE f."organizationId" = $1 AND f."id" = $2 AND f."source" = 'coworker'`, orgId, fileId)
  const said = isRecord(r?.result) ? r.result : {}
  const rows = Array.isArray(said.changed) ? said.changed.filter(isRecord) : []
  const lines = rows.slice(0, SHOWN).map((c): CardNote => ({ kind: 'info', text: cut(c.was) === '' ? `${cut(c.place)}: new: ${cut(c.now) || '(empty)'}` : `${cut(c.place)}: ${cut(c.was)} becomes ${cut(c.now) || '(empty)'}` }))
  const all = typeof said.changedInAll === 'number' ? said.changedInAll : rows.length
  return [...lines, ...(all > lines.length ? [{ kind: 'info' as const, text: `and ${all - lines.length} more places. Open the new file to see them.` }] : [])]
}

export async function overNotes(q: Query, at: { orgId: string; jobId: string }, path: string, fileId: string | null): Promise<Noted> {
  if (!(await openedHere(q, at.orgId, at.jobId, path))) return { stop: NOT_OPENED, notes: [] }
  return { notes: fileId ? await changedIn(q, at.orgId, fileId) : [] }
}
