/**
 * What a job already knows of a page: the same page read again is one line, and a page that changed a little begins with
 * what is new. Also when the person last said "done" to a request for help.
 */
import type { Query } from './db'
import { LEFT_OUT, ours, withoutOrders } from './planted'

interface Of { orgId: string; jobId: string }
/** More new lines than this, and the page is simply a new page. */
const MOST_NEW = 40

/** The last time this very address was read in full in this job. */
export async function seenBefore(q: Query, of: Of, address: string): Promise<{ step: string; text: string; size: number } | null> {
  const [r] = await q<{ step: string; text: string; size: number }>(
    `SELECT "requestKey" AS step, "result"->>'text' AS text, COALESCE(("result"->>'size')::int, 0) AS size FROM "CoworkerAction"
     WHERE "organizationId" = $1 AND "jobId" = $2 AND "tool" = 'site' AND "status" = 'done' AND "result"->>'address' = $3 AND "result"->>'sameAs' IS NULL AND "result"->>'from' IS NULL
       AND "result"->>'text' IS NOT NULL AND "requestKey" ~ '^t[0-9]+c[0-9]+$' ORDER BY "createdAt" DESC, "id" DESC LIMIT 1`, of.orgId, of.jobId, address)
  return r ?? null
}

/** `same`, the lines that are new, or null when there is no short way to say it. Numbers in front of buttons do not count as new. */
export function compare(before: string, now: string, sameSize = false): 'same' | string[] | null {
  if (before === now) return 'same'
  // Words for AI programs were taken out of what is kept, line by line. As long as the page has the same size, such a gap
  // holds what stood there; everything else must be equal.
  const kept = before.split('\n'), came = now.split('\n')
  const fits = (l: string, i: number): boolean => l === came[i] || (l.includes(LEFT_OUT) ? l.split(LEFT_OUT).every((p) => came[i]!.includes(p.trim())) : l === '' && kept[i - 1] === LEFT_OUT)
  if (sameSize && before.includes(LEFT_OUT) && kept.length === came.length && kept.every(fits)) return 'same'
  // Neither do the places of headings: one new line at the top moves them all.
  const plain = (l: string): string => l.replace(/^- from \d+: /, '- from : ').replace(/^\[… \d+ characters/, '[… characters').replace(/\[\d+( button)?\]/g, '[]').replace(/\s+/g, ' ').trim()
  const had = new Map<string, number>()
  for (const l of before.split('\n')) had.set(plain(l), (had.get(plain(l)) ?? 0) + 1)
  const lines = (before.includes(LEFT_OUT) ? withoutOrders(now).text : now).split('\n').filter((l) => plain(l) !== '')
  const fresh = lines.filter((l) => { const n = had.get(plain(l)) ?? 0; if (n > 0) had.set(plain(l), n - 1); return n === 0 })
  return fresh.length > 0 && fresh.length <= MOST_NEW && fresh.length * 3 <= lines.length ? fresh.map((l) => l.slice(0, 500)) : null
}

/** How often in a row this page came back as it was, with no other page read in between. */
export async function timesSame(q: Query, of: Of, step: string): Promise<number> {
  const rows = await q<{ same: string | null }>(
    `SELECT "result"->>'sameAs' AS same FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "tool" = 'site' AND "status" = 'done' AND "result"->>'text' IS NOT NULL
     ORDER BY "createdAt" DESC, "id" DESC LIMIT ${ENOUGH}`, of.orgId, of.jobId)
  const other = rows.findIndex((r) => r.same !== step)
  return other < 0 ? rows.length : other
}
/** This many times the same, and waiting on does not help. The number stands in the words below too. */
const ENOUGH = 3

/** Whole sentences, so the look for planted orders knows them as ours and never cuts them out of the page's answer. */
const STOP_WAITING = [
  ours('This page has now come back unchanged 3 times in a row. Do not open it or wait for it again: do the rest of the work, then say what the page shows and what is missing.'),
  ours('This page has now come back unchanged more than 3 times in a row. Do not open it or wait for it again: do the rest of the work, then say what the page shows and what is missing.'),
]

/** `whole`: the page was shown to its end. Of what was never shown nothing may be said. `before`: how often it had come back the same already. */
export const sameWords = (step: string, whole: boolean, before = 0): string => `${before + 1 >= ENOUGH ? `${STOP_WAITING[before + 1 > ENOUGH ? 1 : 0]}\n` : ''}Same as in step ${step}: ${whole ? 'nothing on it changed' : 'the part you saw has not changed; the rest was not compared'}. The numbers there still hold. To read it again use results__read with step ${step}.`

/** The person's latest "done" to a request for help in this job. */
export async function saidDone(q: Query, of: Of): Promise<string | null> {
  const [r] = await q<{ id: string }>(
    `SELECT "id" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "tool" = 'person' AND "action" = 'help' AND "status" = 'done' AND "result"->>'done' = 'true'
     ORDER BY "finishedAt" DESC, "id" DESC LIMIT 1`, of.orgId, of.jobId)
  return r?.id ?? null
}
