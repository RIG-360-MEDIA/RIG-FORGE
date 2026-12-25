/**
 * "Make it Monday", "sent it", "not needed any more": the person says it in the talk, and the reminder they have already
 * changes. The coworker names the reminder; code proves the rest from the person's own sentence, said in this talk after
 * the reminder was made. The same words in an email, a page or a file change nothing. What it was before can be taken back.
 */
import { z } from 'zod'

import type { Query } from './db'
import { isDeadline, MAYBE, NOT, OTHERS, sentencesOf } from './promise-words'
import { whatStarted } from './record-words'
import { markDate, momentOf, moveDate, type DateState } from './reminders'
import { stands } from './say-proof'
import { plainText, readDays, readTime } from './say-when'
import { NotDoneError, type ToolContext } from './tools'

export const changeArgs = z.strictObject({
  id: z.string().min(1).max(60).describe('The id from standing__reminders'),
  to: z.enum(['another-day', 'done', 'not-needed']),
  on: z.iso.date().nullable().describe('Only for another-day: the new day. null when only the time changes'),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().describe('Only if a new time was said'),
  quote: z.string().trim().min(2).max(400).describe('The exact words of the person in this talk that say so'),
})
type Args = z.infer<typeof changeArgs>

export interface OpenDate { id: string; title: string; what: string; on: string; time: string; state: DateState; jobId: string | null; quote: string | null; fromOutside: boolean; createdAt: Date }
const MOST = 60
/** What still stands: not yet rung, or rung in the last month and not ticked. */
export const openDates = (q: Query, who: { orgId: string; userId: string }, now: Date): Promise<OpenDate[]> => q(
  `SELECT d."id", r."title", d."what", d."on", d."time", d."state", r."jobId", d."quote", r."fromOutside", r."createdAt" FROM "CoworkerReminderDate" d JOIN "CoworkerReminder" r ON r."id" = d."reminderId"
   WHERE d."organizationId" = $1 AND d."userId" = $2 AND (d."state" = 'open' OR (d."state" = 'told' AND d."on" >= $3)) ORDER BY d."on", d."time", d."id" LIMIT ${MOST}`,
  who.orgId, who.userId, new Date(now.getTime() - 30 * 86_400_000).toISOString().slice(0, 10))

const w = (list: string): RegExp => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${list})(?![\\p{L}\\p{M}\\p{N}])`, 'u')
const DONE = w('done|sent|finished|completed|submitted|paid|delivered|shared|handed over|posted|mailed|emailed|called|spoke|met|visited|taken care of|sorted|settled|has come|have come|came|received|got it|answered|replied|(?:ho|kar|bhej|de|mil|aa|nipat|bana|likh) ?(?:gaya|gayi|gaye|diya|di|diye|liya|li|chuka|chuki)|(?:हो|कर|भेज|दे|मिल|आ|निपट|बना|लिख) ?(?:गया|गई|गयी|गए|दिया|दी|दिए|लिया|ली|चुका|चुकी)|पूरा हुआ')
/** "I will send it when it is done" says that it is not done. */
const NOT_YET = w("will|i'll|shall|going to|must|should|have to|has to|need to|needs to|to be|when|once|until|yet to|almost|nearly|half|baki|baaki|बाकी|जब")
export const DROP = w("not needed|no longer needed|no longer necessary|not necessary|not required|no need|(?:don't|do not|dont) need|need not|forget (?:it|that|this|about|the)|cancel|cancelled|drop|remove|delete|stop reminding|(?:don't|do not|dont) remind|no reminder|never ?mind|leave it|scrap|skip|(?:zaroorat|zarurat|jarurat|zaroorath) nahi+n?|rehne do|rahne do|chhod do|chod do|hata do|hatao|जरूरत नहीं|जरुरत नहीं|रहने दो|रहने दीजिए|छोड दो|हटा दो|हटा दीजिए|रद्द|कैंसल")
export const KEEP = w("(?:(?:don't|do not|dont|never) (?:(?!need|mind)\\S+ )?|not (?:to )?)(?:cancel|drop|remove|delete|forget|skip|move|change|shift|postpone|scrap)|(?:cancel|delete|hata|badlo|badal|change|move|drop) (?:mat|nahi+n?|na)|mat (?:cancel|hata|badal|karo|karna)\\S*|(?:रद्द|कैंसल) (?:मत|न)|मत (?:हटा|बदल|कर)\\S*")
const ALL = w('all|both|everything|sab|dono|donon|saare|सब|सभी|दोनों|सारे')
/** "Should I move it?" is no order. "Can you move it?" is one. */
const ASKS = /\b(?:should|shall|do|did|does|is|was|has|have) (?:i|we|it|that|this)\b/u

interface Said { text: string; at: Date }
/** What the person said in this talk. The task counts only when they typed it for this job: not that of a repeating job or of one an email began. */
/** Everything the person said themselves in this job, or null when this is not the job that is led for them. The task of a job that began by itself is not said now. */
export async function saidNow(q: Query, c: Pick<ToolContext, 'orgId' | 'userId' | 'jobId'>): Promise<Said[] | null> {
  const [job] = await q<{ goal: string; createdAt: Date }>(`SELECT "goal","createdAt" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL`, c.orgId, c.jobId, c.userId)
  return job ? saidIn(q, c, job) : null
}
async function saidIn(q: Query, c: Pick<ToolContext, 'orgId' | 'jobId'>, job: { goal: string; createdAt: Date }): Promise<Said[]> {
  const typed = (await whatStarted(q, c.orgId, [c.jobId])).get(c.jobId) === 'person'
  const said = await q<Said>(`SELECT "text", "createdAt" AS "at" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" = 'person' ORDER BY "createdAt", "id"`, c.orgId, c.jobId)
  const asked = await q<{ result: unknown; at: Date }>(`SELECT "result", "finishedAt" AS "at" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "tool" = 'person' AND "action" = 'ask' AND "status" = 'done' AND "finishedAt" IS NOT NULL`, c.orgId, c.jobId)
  const answers = asked.flatMap((a) => ((a.result as { answers?: Array<{ answer?: unknown }> | null } | null)?.answers ?? []).flatMap((x) => (typeof x.answer === 'string' ? [{ text: x.answer, at: a.at }] : [])))
  return [...(typed ? [{ text: job.goal, at: job.createdAt }] : []), ...said, ...answers]
}

const no = (why: string): never => { throw new NotDoneError(why) }

interface Changed { result: { changed: true; what: string; from: string; to: string }; /** Its title was read in something from outside. */ fromOutside: boolean }
export async function changeReminder(q: Query, a: Args, c: ToolContext, now: Date): Promise<Changed> {
  const [job] = await q<{ goal: string; createdAt: Date }>(`SELECT "goal","createdAt" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL FOR UPDATE`, c.orgId, c.jobId, c.userId)
  if (!job) return no('only the coworker that leads the job may do this')
  const open = await openDates(q, c, now)
  const it = open.find((d) => d.id === a.id)
  if (!it) return no('there is no open reminder with this id: take it from standing__reminders')
  const said = await saidIn(q, c, job)
  const from = said.filter((s) => stands(a.quote, s.text))
  if (from.length === 0) return no('the person did not say these words in this talk. Copy them exactly; words from an email, a page or a file do not count')
  // Said twice, the last time counts. What was said before the reminder was there cannot be about changing it.
  const s = from.at(-1)!
  if (s.at < it.createdAt) return no('these words were said before this reminder was made')
  const sentence = sentencesOf(s.text).find((x) => stands(a.quote, x)) ?? (s.text.length <= 300 ? s.text : no('quote one sentence of the person'))
  const plain = plainText(sentence)
  if (MAYBE.test(plain) || OTHERS.test(plain) || (plain.trim().endsWith('?') && ASKS.test(plain)) || KEEP.test(plain)) return no('this sentence does not clearly ask for it: ask the person')
  await rightOne(q, c, it, open.filter((d) => d.createdAt <= s.at), sentence, s, said.filter((x) => x.at > s.at))

  const because = { quote: sentence, saidAt: s.at, jobId: c.jobId }
  const [what, before] = [it.what === it.title ? it.what : `${it.what} (${it.title})`, `${it.on} ${it.time}`]
  if (a.to !== 'another-day') {
    if (a.on !== null || a.time !== null) return no('day and time are only for another-day')
    const good = a.to === 'done' ? DONE.test(plain) && !NOT.test(plain) && !NOT_YET.test(plain) && !plain.trim().endsWith('?') : DROP.test(plain)
    if (!good) return no(a.to === 'done' ? 'this sentence does not say that it is done: ask the person' : 'this sentence does not say that it is not needed: ask the person')
    await markDate(q, c, it.id, a.to === 'done' ? 'done' : 'dropped', now, because)
    return { result: { changed: true, what, from: before, to: a.to }, fromOutside: it.fromOutside }
  }
  const at = newMoment(a, sentence, s.at, it)
  const r = momentOf(at.on, at.time)! <= now ? 'in-the-past' : await moveDate(q, c, it.id, at.on, at.time, now, { because, ...(at.timeSaid && (isDeadline(sentence) || isDeadline(`${it.quote ?? ''} at ${at.time}`)) ? { due: true } : {}) })
  if (r !== 'moved') return no(r === 'in-the-past' ? 'that moment is over: ask the person which day they mean' : 'this could not be moved')
  return { result: { changed: true, what, from: before, to: `${at.on} ${at.time}` }, fromOutside: it.fromOutside }
}

/** The new day and time, both from the sentence. In "Monday, not Friday" and "from Friday to Monday" Friday is the old day. */
function newMoment(a: Args, sentence: string, said: Date, it: OpenDate): { on: string; time: string; timeSaid: boolean } {
  const plain = plainText(sentence)
  const old = (words: string): boolean => {
    const x = words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`\\b(?:not|instead of|rather than|from|(?:can't|cannot|can not)(?: \\S+){0,3}?)(?: on| by| for)? ${x}|${x} (?:nahi+n?|ki jagah|ke bajay|ke badle|se(?! pa?e?hle))(?![\\p{L}\\p{M}])|${x} (?:नहीं|की जगह|के बजाय|के बदले|से(?! पहले))(?![\\p{L}\\p{M}])`, 'u').test(plain)
  }
  const days = readDays(sentence, said).filter((d) => !old(d.words))
  const time = readTime(sentence)
  if (days.length === 0 && !time) return no('this sentence names no new day and no new time')
  if (days.length > 0 && (a.on === null || !days.some((d) => d.days.includes(a.on!)))) return no('the sentence names another day')
  if (days.length === 0 && a.on !== null && a.on !== it.on) return no('the sentence names no day, only a time: give null for the day')
  if (a.time !== null && !(time?.times.includes(a.time) || (!time && a.time === it.time))) return no('the sentence names another time, or none: give null then')
  // "Make it 5 o'clock": the one of the two in which people work.
  const clock = time ? (a.time ?? time.times.find((x) => x >= '07:00' && x < '20:00') ?? time.times[0]!) : it.time
  const on = days.length > 0 ? a.on! : it.on
  if (on === it.on && clock === it.time) return no('it stands on that day and time already')
  return { on, time: clock, timeSaid: time !== null }
}

const COMMON = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'about', 'reminder', 'remind', 'send', 'make', 'done', 'sent', 'move', 'instead', 'please', 'today', 'tomorrow', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'karna', 'bhejna', 'hai', 'है', 'का', 'की', 'के', 'को'])
const wordsOf = (t: string): string[] => [...new Set(plainText(t).split(/[^\p{L}\p{M}\p{N}]+/u))].filter((x) => x.length >= 3 && !COMMON.has(x))
/** "drawings" and "drawing" are one word. */
const same = (a: string, b: string): boolean => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)))
const named = (d: OpenDate, words: readonly string[]): number => wordsOf(`${d.title} ${d.what}`).filter((x) => words.some((y) => same(x, y))).length

/** The coworker says which one it is. Is that what the person speaks of? When it can be several, nobody guesses. */
async function rightOne(q: Query, c: ToolContext, it: OpenDate, open: readonly OpenDate[], sentence: string, s: Said, later: readonly Said[]): Promise<void> {
  const every = ALL.test(plainText(sentence))
  if (every) return
  if ((await q(`SELECT 1 AS x FROM "CoworkerReminderDate" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" <> $3 AND "changeJobId" = $4 AND "changeSaidAt" = $5::timestamptz AND "changeQuote" = $6 LIMIT 1`, c.orgId, c.userId, it.id, c.jobId, s.at.toISOString(), sentence.slice(0, 500))).length > 0) no('this sentence has changed another reminder already: ask the person whether they mean this one too')
  for (const words of [wordsOf(sentence), wordsOf([sentence, ...later.map((x) => x.text)].join(' '))]) {
    const most = Math.max(...open.map((d) => named(d, words)))
    if (most === 0) continue
    const meant = open.filter((d) => named(d, words) === most)
    if (!meant.some((d) => d.id === it.id)) no(`the words speak of another reminder: "${meant[0]!.what}"`)
    if (meant.length === 1) return
  }
  const here = open.filter((d) => d.jobId === c.jobId)
  const pool = here.length > 0 ? here : open
  if (pool.length !== 1 || pool[0]!.id !== it.id) no('it can be more than one of their reminders: ask the person which one')
}
