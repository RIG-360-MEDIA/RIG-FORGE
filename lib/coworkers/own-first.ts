/**
 * The person's own Chrome is where they are signed in. A coworker goes there only when they said so, when they offered a
 * page of that site, or when its own browser was tried on that site first. "I sign in myself in your browser" was
 * answered by going straight into the person's signed-in account: a right answer, from a place they had not offered.
 */
import type { Query } from './db'
import { JOB_FAMILY } from './job-family'
import { hostOf } from './site-rest'

const CHROME = 'chrome|browser|क्रोम|ब्राउजर'
const THEIR_OWN = new RegExp(String.raw`(?<![\p{L}\p{M}])(?:(?:my|mine|mera|mere|meri) (?:own |apne |apna )?(?:google )?|(?:मेरे|मेरा|मेरी) (?:अपने |अपना )?|in (?:the |google )?(?=chrome))(?:${CHROME})(?![\p{L}\p{M}])`, 'iu')
const NOT = /(?<![\p{L}\p{M}])(?:not|never|don'?t|no|without|instead|mat|nahi|nahin|na|bina|नहीं|मत|बिना)(?![\p{L}\p{M}])/iu
/** They name their own Chrome, in a sentence without a "not". When in doubt, no: that costs one look in the own browser. */
export const namesTheirChrome = (text: string): boolean =>
  text.normalize('NFC').replace(/\u093C/g, '').replace(/’/g, "'").replace(/[ \t]+/g, ' ').split(/(?<=[.!?।;])\s+|\n/).some((s) => THEIR_OWN.test(s) && !NOT.test(s))

type Details = { address?: unknown; site?: unknown; browser?: unknown } | null
/** Ready steps name a site, everything else a full address. */
const placeOf = (args: unknown): string | null => {
  const { address, site } = (args as Details) ?? {}
  return typeof address === 'string' ? hostOf(address) : typeof site === 'string' ? hostOf(/^https?:/i.test(site) ? site : `https://${site}`) : null
}
/** Does this step open a page in the person's own Chrome? Looking at a form there is a job of its own, see below. */
export const goesToTheirs = (tool: string, action: string, args: unknown): boolean =>
  (tool === 'page' && action === 'read') || (tool === 'forms' && action === 'look') || (((tool === 'site' && action === 'open') || (tool === 'recipe' && action === 'run')) && (args as Details)?.browser === 'person')

/** True when the own browser has to be tried first. */
export async function ownFirst(q: Query, job: { organizationId: string; id: string }, tool: string, action: string, args: unknown): Promise<boolean> {
  if (!goesToTheirs(tool, action, args)) return false
  const host = placeOf(args)
  if (host === null) return false
  // Forms are filled in in their Chrome, that is what the tool is for. It is only no way round a "not there" for the same site.
  if (tool === 'forms') {
    const sent = await q<{ args: unknown }>(
      `${JOB_FAMILY} SELECT a."args" FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" IN (SELECT "id" FROM family) AND a."status" = 'refused' AND a."reason" = 'own-browser-first' ORDER BY a."createdAt" DESC LIMIT 50`, job.organizationId, job.id)
    if (!sent.some((s) => placeOf(s.args) === host)) return false
  }
  const been = await q<{ asked: string | null; came: string | null }>(
    `${JOB_FAMILY} SELECT a."args"->>'address' AS asked, a."result"->>'address' AS came FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" IN (SELECT "id" FROM family)
       AND ((a."tool" = 'site' AND a."action" = 'open' AND COALESCE(a."args"->>'browser', 'own') <> 'person' AND a."status" IN ('done','failed','refused'))
         OR (a."status" = 'done' AND (a."tool" = 'page' OR (a."tool" = 'site' AND a."action" IN ('open','here')))))
     ORDER BY a."createdAt" DESC LIMIT 200`, job.organizationId, job.id)
  if (been.some((b) => hostOf(b.asked ?? '') === host || hostOf(b.came ?? '') === host)) return false
  const said = await q<{ text: string }>(
    `${JOB_FAMILY} SELECT j."goal" AS text FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" IN (SELECT "id" FROM root)
     UNION ALL SELECT m."text" FROM "CoworkerMessage" m WHERE m."organizationId" = $1 AND m."jobId" IN (SELECT "id" FROM root) AND m."role" = 'person'`, job.organizationId, job.id)
  return !said.some((s) => namesTheirChrome(s.text))
}
