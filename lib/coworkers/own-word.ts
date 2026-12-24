/**
 * "I'll send the drawing Monday": what the person says they will do themself. Found by code in their own messages, in
 * English, Hindi and Hindi in English letters, and only when a day is named. It goes on a card; one press makes a task in
 * Forge or a private reminder of it. Nothing is ever made without the press.
 */
import type { CoworkerDb, Query } from './db'
import { split, type Part } from './memory-typed'
import { makeOffer, type Taker } from './offers'
import type { Person } from './passkeys'
import { cutText } from './record'
import { makeReminder } from './reminders'
import { plainText, readDays, readTime } from './say-when'
import { mayWorkOn } from './start'
import { NotDoneError } from './tools'

const DEEDS = 'send|share|give|hand|submit|prepare|finish|complete|write|draw|make|upload|forward|mail|e-?mail|whatsapp|call|phone|ring|ask|tell|talk to|speak to|meet|visit|go to|check|review|read|sign|approve|pay|buy|order|book|arrange|bring|get|collect|deliver|confirm|update|revise|correct|fix|measure|print|file|reply|answer|look at|follow up'
const ENGLISH = new RegExp(`\\b(?:i'?ll|i will|i shall|i am going to|i'?m going to|i have to|i need to|i must)\\s+(?:also\\s+|then\\s+|definitely\\s+|try to\\s+)?((?:${DEEDS})\\b.*)$`, 'u')
/** "main kal drawing bhej dunga", "bhejunga"; the ending says that it is the speaker, and later. */
const HINGLISH = /(?:^|\s)[a-z]*(?:bhej|likh|bana|kar|de|le|mil|la|bata|dekh|jaa?|dikha|pahuncha|bula|puch|pooch)[a-z]*(?:\s?d(?:u|oo)|\s?l(?:u|oo)|u|oo|aau|aaoo)n?g[ai](?=\s|$)/u
const HINDI = /(?:ूंगा|ूंगी|ऊंगा|ऊंगी)(?![\p{L}\p{M}])/u
const NOT = /\b(?:won't|will not|not|never|nahi+n?|mat)\b|नहीं|नही(?![\p{L}\p{M}])/u
/** "If they agree, I'll send it" is no promise yet, and what another person said is not theirs. */
const MAYBE = /\b(?:if|unless|maybe|perhaps|might|agar|shayad)\b|अगर|शायद/u
const OTHERS = /\b(?:he|she|they|\p{L}+) (?:said|says|told|wrote|writes)\b|["“”]|\bbola\b|\bboli\b|बोला|बोली|कहा/u

export interface OwnWord { quote: string; /** What is to be done, without the day. */ what: string; on: string; time: string | null }
const MOST_LOOKED = 4000

export function ownWords(text: string, said: Date): OwnWord[] {
  const out: OwnWord[] = []
  for (const s of text.slice(0, MOST_LOOKED).normalize('NFC').split(/(?<=[.!?।])\s+|\n+|\s*[;]\s*/u).map((x) => x.trim()).filter((x) => x.length > 5 && x.length <= 300)) {
    const plain = plainText(s).replace(/[.!।]+$/u, '')
    if (plain.endsWith('?') || NOT.test(plain) || MAYBE.test(plain) || OTHERS.test(plain)) continue
    const english = ENGLISH.exec(plain)
    if (!english && !HINGLISH.test(plain) && !HINDI.test(plain)) continue
    const days = readDays(s, said)
    // Two days, or one that can be two: nobody guesses here.
    if (days.length !== 1 || days[0]!.days.length !== 1) continue
    const time = readTime(s)
    out.push({ quote: s, what: english ? doing(english[1]!, days[0]!.words, time?.words ?? null) : s, on: days[0]!.days[0]!, time: time?.times.length === 1 ? time.times[0]! : null })
  }
  return out
}

/** "send the drawing on monday" becomes "Send the drawing". */
function doing(rest: string, day: string, time: string | null): string {
  let t = ` ${rest} `
  for (const w of [day, ...(time ? [time] : [])]) t = t.replace(w, ' ')
  t = t.replace(/\b(?:on|by|at|before|until|till|around|this|next|coming)\s*(?=$|[,.]|\s(?:and|to|for)\b)/gu, ' ').replace(/\s+([,.])/g, '$1').replace(/\s+/g, ' ').replace(/[\s,.;:–-]+$/u, '').trim()
  return t === '' ? rest : t[0]!.toUpperCase() + t.slice(1)
}

const DAY = 86_400_000
const A_JOB = 3
/** For the worker, once an hour. Only what a person wrote in a talk of their own. How many cards were made. */
export async function noteOwnWords(db: CoworkerDb, now: Date, stillHere: (q: Query, orgId: string, userId: string) => Promise<boolean>): Promise<number> {
  const rows = await db.tx((q) => q<{ orgId: string; userId: string; jobId: string; text: string; parts: Part[] | null; at: Date; label: number }>(
    `SELECT j."organizationId" AS "orgId", j."userId", j."id" AS "jobId", x."text", x."parts", x."at", j."label" FROM "CoworkerJob" j
     CROSS JOIN LATERAL (SELECT j."goal" AS "text", j."goalParts" AS "parts", j."createdAt" AS "at" UNION ALL SELECT m."text", m."parts", m."createdAt" FROM "CoworkerMessage" m WHERE m."organizationId" = j."organizationId" AND m."jobId" = j."id" AND m."role" = 'person') x
     WHERE j."parentJobId" IS NULL AND j."scheduleId" IS NULL AND j."mode" IS NULL AND j."standing" IS NULL AND j."updatedAt" > $1::timestamptz AND x."at" > $1::timestamptz ORDER BY x."at" LIMIT 5000`, new Date(now.getTime() - DAY).toISOString()))
  let made = 0
  // "I will send it Monday" in a mail they pasted is the promise of somebody else.
  for (const r of rows) for (const w of split(r.text, r.parts).typed.flatMap((s) => ownWords(s, r.at))) if (await db.tx((q) => card(q, { orgId: r.orgId, userId: r.userId }, r, w, now, stillHere))) made += 1
  return made
}

async function card(q: Query, who: Person, r: { jobId: string; label: number }, w: OwnWord, now: Date, stillHere: (q: Query, orgId: string, userId: string) => Promise<boolean>): Promise<boolean> {
  const source = `${r.jobId}:${w.on}:${w.quote}`.slice(0, 500)
  if (new Date(`${w.on}T${w.time ?? '23:59'}:00+05:30`).getTime() <= now.getTime() || !(await stillHere(q, who.orgId, who.userId))) return false
  // Once is enough, whatever became of the card. A coworker may also have made a reminder of it already.
  const had = await q<{ same: boolean }>(`SELECT "source" = $4 AS "same" FROM "CoworkerOffer" WHERE "organizationId" = $1 AND "userId" = $2 AND "kind" = 'own-word' AND "jobId" = $3`, who.orgId, who.userId, r.jobId, source)
  if (had.length >= A_JOB || had.some((h) => h.same)) return false
  if ((await q(`SELECT 1 AS x FROM "CoworkerReminder" r JOIN "CoworkerReminderDate" d ON d."reminderId" = r."id" WHERE r."organizationId" = $1 AND r."userId" = $2 AND r."jobId" = $3 AND d."on" = $4 LIMIT 1`, who.orgId, who.userId, r.jobId, w.on)).length > 0) return false
  const made = await makeOffer(q, who, { kind: 'own-word', source, jobId: r.jobId, title: cutText(w.what, 100), why: `You wrote: "${cutText(w.quote, 250)}"`, body: { what: w.what, on: w.on, time: w.time }, label: r.label }, now)
  return made.ok
}

/** Makes the task in Forge as this person, the way the task page does. Given by the web app: the engine cannot reach Forge's tables. */
export type TaskMaker = (who: Person, task: { project: { id: string; name: string }; title: string; description: string; due: string }) => Promise<unknown>

/** `how: 'task'` needs a project: the one of the talk, or one the person picks. Else it becomes a private reminder. */
export const takeOwnWord = (make: TaskMaker | null): Taker => async (q, who, o, now) => {
  const { what, on, time } = o.body
  if (typeof what !== 'string' || typeof on !== 'string') return { ok: false, why: 'not-found' }
  if (o.how !== 'task') {
    // Said this afternoon for today: the morning is over.
    const at = typeof time === 'string' ? time : new Date(`${on}T09:00:00+05:30`) > now ? '09:00' : new Date(`${on}T18:00:00+05:30`) > now ? '18:00' : '23:30'
    const r = await makeReminder(q, who, { title: cutText(what, 120), dates: [{ on, time: at, what: cutText(what, 160), quote: o.why }], jobId: o.jobId, label: o.label }, now)
    return r.ok ? r : { ok: false, why: r.why }
  }
  const [j] = o.jobId ? await q<{ projectId: string | null }>(`SELECT "projectId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3`, who.orgId, o.jobId, who.userId) : []
  const projectId = o.projectId ?? j?.projectId ?? null
  if (!make || !projectId || !(await mayWorkOn(q, who, projectId))) return { ok: false, why: 'choose-a-project' }
  const [project] = await q<{ id: string; name: string }>(`SELECT "id","name" FROM "Project" WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, projectId)
  try {
    await make(who, { project: project!, title: cutText(what, 200), description: o.why, due: on })
  } catch (e) {
    if (e instanceof NotDoneError) return { ok: false, why: 'not-allowed' }
    throw e
  }
  return { ok: true, id: null }
}
