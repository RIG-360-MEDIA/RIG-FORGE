/**
 * Looks in the person's own older talks (HE14, C6, M12): the best one with what stood around the hit, two more in short.
 * Repeating jobs rank lower. Never another person's or firm's: both are in every query.
 */
import type { Query } from './db'
import type { JobCard } from './memory-card'
import { dayOf } from './memory-dates'
import { rank, subjectOf, type Pickable } from './memory-pick'
import { areaOf, goesOut } from './memory-rules'
import { memoryOn } from './notes'
import type { Person } from './passkeys'

export interface OldTalk { job: string; date: string; asked: string; answer: string; ended: string; /** Around the hit, oldest first. Only for the best one. */ talk: string[]; files: Array<{ id: string; name: string }>; left: string[] }
export interface TalksFound { talks: OldTalk[]; label: number; outside: boolean }

const MOST_READ = 1000
const REPEATS_COUNT = 0.5
const cut = (s: string, max: number): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t }

export async function lookInTalks(q: Query, who: Person & { jobId: string }, words: string, most = 3): Promise<TalksFound> {
  const none: TalksFound = { talks: [], label: 0, outside: false }
  if (subjectOf(words).length === 0 || !(await memoryOn(q, who))) return none
  const [me] = await q<{ coworkerId: string; goal: string }>(`SELECT "coworkerId","goal" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3`, who.orgId, who.jobId, who.userId)
  if (!me) return none
  const out = goesOut(me.coworkerId, me.goal)
  const rows = await q<{ jobId: string; card: JobCard; sound: string | null; label: number; fromOutside: boolean; endedAt: Date }>(
    `WITH RECURSIVE up AS (SELECT "id","parentJobId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $3 UNION SELECT p."id", p."parentJobId" FROM "CoworkerJob" p JOIN up ON up."parentJobId" = p."id" WHERE p."organizationId" = $1)
     SELECT c.* FROM "CoworkerJobCard" c WHERE c."organizationId" = $1 AND c."userId" = $2 AND NOT c."jobId" IN (SELECT "id" FROM up) ORDER BY c."endedAt" DESC LIMIT ${MOST_READ}`, who.orgId, who.userId, who.jobId)
  const byId = new Map(rows.map((r) => [r.jobId, r]))
  const asNotes = rows.map((r): Pickable => ({ id: r.jobId, topic: r.card.goal, text: [r.card.said, r.card.answer, ...r.card.made.map((m) => m.name), ...r.card.sent].join(' '), sound: r.sound, changedAt: r.endedAt }))
  const found = rank(words, asNotes).filter((x) => x.strong).map((x) => ({ row: byId.get(x.note.id)!, score: x.score * (byId.get(x.note.id)!.card.repeats ? REPEATS_COUNT : 1) })).sort((a, b) => b.score - a.score).slice(0, most).map((x) => x.row)
  const keep = (s: string): string => (out && areaOf(s) === 'personal' ? '' : s)
  const talks: OldTalk[] = []
  for (const [i, r] of found.entries()) {
    const talk = i === 0 ? (await around(q, who, r.jobId, words)).map(keep).filter((x) => x !== '') : []
    const short = i === 0 ? 700 : 280
    talks.push({ job: r.jobId, date: dayOf(r.endedAt), asked: keep(cut(r.card.goal, short)), answer: keep(cut(r.card.answer, short)), ended: r.card.how === 'done' ? 'finished' : r.card.how, talk, files: r.card.made.slice(0, 5), left: r.card.left })
  }
  return { talks, label: Math.max(0, ...found.map((r) => r.label)), outside: found.some((r) => r.fromOutside) }
}

/** The best fitting message with two on either side. */
async function around(q: Query, who: Person, jobId: string, words: string): Promise<string[]> {
  const said = await q<{ id: string; role: string; text: string; createdAt: Date }>(
    `SELECT m."id", m."role", m."text", m."createdAt" FROM "CoworkerMessage" m JOIN "CoworkerJob" j ON j."id" = m."jobId" AND j."organizationId" = m."organizationId" WHERE m."organizationId" = $1 AND j."userId" = $2 AND m."jobId" = $3 AND m."role" IN ('person','coworker') ORDER BY m."seq" LIMIT 400`, who.orgId, who.userId, jobId)
  const [best] = rank(words, said.map((m): Pickable => ({ id: m.id, topic: '', text: m.text, sound: null, changedAt: m.createdAt })))
  if (!best) return []
  const at = said.findIndex((m) => m.id === best.note.id)
  return said.slice(Math.max(0, at - 2), at + 3).map((m) => `${m.role === 'person' ? 'The person' : 'A coworker'}: ${cut(m.text, 400)}`)
}

/** This job's own talk from before it was shortened: what it said and what the person said (M12). */
export async function ownTalk(q: Query, who: Person & { jobId: string }, words: string, most = 3): Promise<string[]> {
  if (subjectOf(words).length === 0) return []
  const rows = await q<{ id: string; who: string; text: string; at: Date }>(
    `SELECT "id", CASE WHEN "role" = 'person' THEN 'The person' ELSE 'You' END AS who, "text", "createdAt" AS at FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" IN ('person','coworker')
     UNION ALL SELECT "id", 'You', "answer" ->> 'text', "createdAt" FROM "CoworkerModelCall" WHERE "organizationId" = $1 AND "jobId" = $2 AND "status" = 'done' AND COALESCE("answer" ->> 'text', '') <> '' ORDER BY at LIMIT 1000`, who.orgId, who.jobId)
  const seen = new Set<string>()
  const once = rows.filter((r) => !seen.has(r.text) && seen.add(r.text))
  return rank(words, once.map((r): Pickable => ({ id: r.id, topic: '', text: r.text, sound: null, changedAt: r.at }))).filter((x) => x.strong).slice(0, most).map((x) => { const r = once.find((o) => o.id === x.note.id)!; return `${r.who}: ${cut(r.text, 500)}` })
}

/** A file of one of this person's own older jobs. */
export async function oldFile(q: Query, who: Person, id: string): Promise<{ name: string; bytes: Buffer; outside: boolean } | null> {
  if (!(await memoryOn(q, who))) return null
  const [f] = await q<{ name: string; bytes: Uint8Array; outside: boolean }>(
    `SELECT f."name", f."bytes", (j."sawOutsideText" OR f."source" <> 'coworker') AS outside FROM "CoworkerFile" f JOIN "CoworkerJob" j ON j."id" = f."jobId" AND j."organizationId" = f."organizationId" WHERE f."organizationId" = $1 AND f."userId" = $2 AND j."userId" = $2 AND f."id" = $3 AND NOT f."fleeting"`, who.orgId, who.userId, id)
  return f ? { name: f.name, bytes: Buffer.from(f.bytes), outside: f.outside } : null
}

/** The same in plain lines, for what the program puts before the model by itself (OC3). */
export function talkLines(f: TalksFound): string {
  if (f.talks.length === 0) return 'Nothing about this was found in older talks. Say so, or ask. Do not guess.'
  return f.talks.map((t) => [`- ${t.date}: asked "${cut(t.asked, 300)}", ${t.ended}. Answer: ${cut(t.answer, 500)}`, ...t.talk.map((l) => `  ${cut(l, 300)}`), ...(t.files.length ? [`  Files: ${t.files.map((x) => `${x.name} (file ${x.id})`).join(', ')}`] : []), ...(t.left.length ? [`  Left to do: ${t.left.join('; ')}`] : [])].join('\n')).join('\n')
}
