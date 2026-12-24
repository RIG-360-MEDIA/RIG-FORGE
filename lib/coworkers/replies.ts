/**
 * Up to three short things the person may want to say next, under the last answer. The coworker writes them, so they are
 * never a yes to an action, and never bring an address, a link or a number that would then count as the person's own.
 */
import type { Query } from './db'
import { visible } from './visible'
import { FINISH, isRecord, toModelName } from './words'

export const MOST_REPLIES = 3
export const MOST_REPLY = 40

/** Only promises something, or hands something over: a person does not say that. */
const PROMISE = /[:：]$|^(?:here(?:'s| is| are)|i(?:'ll| will| have| am)|i'm|let me|attached|sure|below|see )/i
/** Agreeing words, and things that leave the firm or cannot be undone. */
const YES = /(?:^|[^\p{L}])(?:yes|yep|yeah|ok|okay|agreed?|approved?|confirm(?:ed)?|allow(?:ed)?|go ahead|do it|proceed|haan|han|ji|theek|thik|send|submit|pay|publish|post|delete|remove|order|book|buy|transfer|share|sign|bhej\w*|bhejo|हाँ|हां|जी|ठीक|भेज\p{L}*\p{M}*|मंज़ूर|मंजूर)(?![\p{L}\p{M}])/iu
const BRINGS = /@|https?:|www\.|\w\.(?:com|in|org|net|co)\b|\d{5,}/i

export function repliesOf(given: unknown): string[] {
  const list = (Array.isArray(given) ? given : []).flatMap((r) => (typeof r === 'string' ? [r.trim()] : []))
  const fit = list.filter((r) => r !== '' && r.length <= MOST_REPLY && !r.includes('\n') && !PROMISE.test(r) && !YES.test(r) && !BRINGS.test(r) && !visible(r).some((p) => p.mark))
  return fit.filter((r, i) => fit.findIndex((x) => x.toLowerCase() === r.toLowerCase()) === i).slice(0, MOST_REPLIES)
}

/** From the call that ended the job. `ended`: nothing was said after it. */
export async function quickReplies(q: Query, orgId: string, jobId: string, ended: boolean): Promise<string[]> {
  if (!ended) return []
  const [last] = await q<{ calls: unknown }>(
    `SELECT "answer"->'toolCalls' AS "calls" FROM "CoworkerModelCall" WHERE "organizationId" = $1 AND "jobId" = $2 AND "status" = 'done' AND "requestKey" ~ '^t[0-9]+b?$' ORDER BY substring("requestKey" FROM '[0-9]+')::int DESC, "requestKey" DESC LIMIT 1`, orgId, jobId)
  const finish = (Array.isArray(last?.calls) ? last.calls : []).filter(isRecord).find((c) => c.name === toModelName(FINISH))
  if (!finish) return []
  try {
    const args: unknown = typeof finish.args === 'string' ? JSON.parse(finish.args) : null
    return isRecord(args) ? repliesOf(args.replies) : []
  } catch {
    return [] // Written badly: then there are no buttons.
  }
}
