/**
 * What a job already knows of a page: the same page read again is one line, and a page that changed a little begins with
 * what is new. Also when the person last said "done" to a request for help.
 */
import type { Query } from './db'

interface Of { orgId: string; jobId: string }
/** More new lines than this, and the page is simply a new page. */
const MOST_NEW = 40

/** The last time this very address was read in full in this job. */
export async function seenBefore(q: Query, of: Of, address: string): Promise<{ step: string; text: string } | null> {
  const [r] = await q<{ step: string; text: string }>(
    `SELECT "requestKey" AS step, "result"->>'text' AS text FROM "CoworkerAction"
     WHERE "organizationId" = $1 AND "jobId" = $2 AND "tool" = 'site' AND "status" = 'done' AND "result"->>'address' = $3 AND "result"->>'sameAs' IS NULL AND "result"->>'from' IS NULL
       AND "result"->>'text' IS NOT NULL AND "requestKey" ~ '^t[0-9]+c[0-9]+$' ORDER BY "createdAt" DESC, "id" DESC LIMIT 1`, of.orgId, of.jobId, address)
  return r ?? null
}

/** `same`, the lines that are new, or null when there is no short way to say it. Numbers in front of buttons do not count as new. */
export function compare(before: string, now: string): 'same' | string[] | null {
  if (before === now) return 'same'
  // Neither do the places of headings: one new line at the top moves them all.
  const plain = (l: string): string => l.replace(/^- from \d+: /, '- from : ').replace(/^\[… \d+ characters/, '[… characters').replace(/\[\d+( button)?\]/g, '[]').replace(/\s+/g, ' ').trim()
  const had = new Map<string, number>()
  for (const l of before.split('\n')) had.set(plain(l), (had.get(plain(l)) ?? 0) + 1)
  const lines = now.split('\n').filter((l) => plain(l) !== '')
  const fresh = lines.filter((l) => { const n = had.get(plain(l)) ?? 0; if (n > 0) had.set(plain(l), n - 1); return n === 0 })
  return fresh.length > 0 && fresh.length <= MOST_NEW && fresh.length * 3 <= lines.length ? fresh.map((l) => l.slice(0, 500)) : null
}

/** `whole`: the page was shown to its end. Of what was never shown nothing may be said. */
export const sameWords = (step: string, whole: boolean): string => `Same as in step ${step}: ${whole ? 'nothing on it changed' : 'the part you saw has not changed; the rest was not compared'}. The numbers there still hold. To read it again use results__read with step ${step}.`

/** The person's latest "done" to a request for help in this job. */
export async function saidDone(q: Query, of: Of): Promise<string | null> {
  const [r] = await q<{ id: string }>(
    `SELECT "id" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "tool" = 'person' AND "action" = 'help' AND "status" = 'done' AND "result"->>'done' = 'true'
     ORDER BY "finishedAt" DESC, "id" DESC LIMIT 1`, of.orgId, of.jobId)
  return r?.id ?? null
}
