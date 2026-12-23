/**
 * What a coworker is told when a job begins: the person's rules, and at most five notes that fit this job. Chosen by
 * code, once; the runner stores the text, so a second run reads the same. More notes make a small model worse, and a
 * long fixed block is the easiest way in for planted text.
 */
import type { Query } from './db'
import { tokensOf } from './fold'
import { dayOf, showDay } from './memory-dates'
import { rank } from './memory-pick'
import { goesOut } from './memory-rules'
import { areaNow, memoryOn, MINE, TOO_WRONG, usedBy, type NoteDb } from './notes'

const RULES_ROOM = 600
const NOTES_ROOM = 1200
const MOST_NOTES = 5
/** One note may not take all the room; the rest of it can be looked up. */
const NOTE_CHARS = 1000

export interface StartingJob { id: string; organizationId: string; userId: string; projectId: string | null; coworkerId: string; goal: string }
export interface StartMemory { text: string; /** One of them came from outside text, so the job now holds some. */ outside: boolean }

export function chooseForStart(notes: readonly NoteDb[], job: Pick<StartingJob, 'coworkerId' | 'goal'>): { rules: NoteDb[]; chosen: NoteDb[] } {
  const out = goesOut(job.coworkerId, job.goal)
  const usable = notes.filter((n) => n.wrong < TOO_WRONG && !(out && areaNow(n) === 'personal'))
  const byPerson = (n: NoteDb): number => (n.writtenBy === 'coworker' ? 1 : 0)
  const rules = fit([...usable].filter((n) => n.always && !n.fromOutside).sort((a, b) => byPerson(a) - byPerson(b)), RULES_ROOM)
  const rest = usable.filter((n) => !rules.includes(n))
  let outside = 0
  const fitting = rank(job.goal, rest).filter((r) => r.strong).map((r) => rest.find((n) => n.id === r.note.id)!).filter((n) => !n.fromOutside || ++outside <= 1)
  return { rules, chosen: fit(fitting.slice(0, MOST_NOTES), NOTES_ROOM) }
}

function fit(notes: readonly NoteDb[], room: number): NoteDb[] {
  let left = room
  return notes.filter((n) => { const size = tokensOf(line(n)); if (size > left) return false; left -= size; return true })
}

const WHO = { person: 'the person said this', learned: 'the person said this', coworker: 'a coworker noted this' } as const
function line(n: NoteDb): string {
  const text = n.text.replace(/\s+/g, ' ')
  const by = n.fromOutside ? 'from text that came from outside' : WHO[n.writtenBy ?? 'person']
  return `- ${n.scope === 'project' ? '(this project) ' : ''}${n.topic}: ${text.length > NOTE_CHARS ? `${text.slice(0, NOTE_CHARS)}… (look it up to read all)` : text} [${by}, ${showDay(dayOf(n.saidAt ?? n.changedAt))}]`
}

export async function startMemory(q: Query, job: StartingJob, now: Date): Promise<StartMemory> {
  const who = { orgId: job.organizationId, userId: job.userId }
  const notes = await q<NoteDb>(
    `SELECT n.* FROM "CoworkerNote" n WHERE ${MINE} AND n."kind" = 'fact' AND n."status" = 'kept' AND (n."trueUntil" IS NULL OR n."trueUntil" >= $5::date)
       AND ((n."scope" = 'me' AND $4::boolean) OR (n."scope" = 'project' AND n."projectId" = $3) OR (n."scope" = 'firm' AND n."always")) ORDER BY n."changedAt" DESC, n."id" LIMIT 2000`,
    who.orgId, who.userId, job.projectId, await memoryOn(q, who), dayOf(now),
  )
  const { rules, chosen } = chooseForStart(notes, job)
  const given = [...rules, ...chosen]
  await usedBy(q, who.orgId, job.id, given.map((n) => n.id), 'start', now)
  return { text: given.map(line).join('\n'), outside: given.some((n) => n.fromOutside) }
}
