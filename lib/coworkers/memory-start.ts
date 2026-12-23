/**
 * What a coworker is told when a job begins: the person's rules, and at most five notes that fit this job. Chosen by
 * code, once; the runner stores the text, so a second run reads the same. More notes make a small model worse, and a
 * long fixed block is the easiest way in for planted text.
 */
import type { Query } from './db'
import { tokensOf } from './fold'
import { dayOf, showDay } from './memory-dates'
import { CARD, FIRM_CHARS, ruleLine } from './memory-near'
import { rank } from './memory-pick'
import { goesOut } from './memory-rules'
import { withTheirApps } from './memory-source'
import { areaNow, memoryOn, MINE, TOO_WRONG, usedBy, type NoteDb } from './notes'

const RULES_ROOM = 1000
const NOTES_ROOM = 1200
const MOST_NOTES = 5
/** One note may not take all the room; the rest of it can be looked up. */
const NOTE_CHARS = 1000
const MOST_LATER = 3
const isCard = (n: NoteDb): boolean => n.scope === 'me' && n.topic.toLowerCase() === CARD.toLowerCase()

export interface StartingJob { id: string; organizationId: string; userId: string; projectId: string | null; coworkerId: string; goal: string }
export interface StartNotes { text: string; /** The firm's own rules, given apart. */ firm?: string; /** One of them came from outside text, so the job now holds some. */ outside: boolean }

export function chooseForStart(notes: readonly NoteDb[], job: Pick<StartingJob, 'coworkerId' | 'goal'> & { about?: string }): { rules: NoteDb[]; chosen: NoteDb[] } {
  const out = goesOut(job.coworkerId, `${job.about ?? ''} ${job.goal}`)
  const usable = notes.filter((n) => n.wrong < TOO_WRONG && !(out && areaNow(n) === 'personal'))
  const byPerson = (n: NoteDb): number => (n.writtenBy === 'coworker' ? 1 : 0)
  // The page about the person first, then what they pinned, most used first.
  const first = (n: NoteDb): number => (isCard(n) ? -1 : byPerson(n))
  const rules = fit([...usable].filter((n) => n.always && !n.fromOutside && n.scope !== 'firm').sort((a, b) => first(a) - first(b) || b.used - a.used), RULES_ROOM)
  const rest = usable.filter((n) => !rules.includes(n))
  let outside = 0
  const fitting = rank(job.goal, rest).filter((r) => r.strong).map((r) => rest.find((n) => n.id === r.note.id)!).filter((n) => !n.fromOutside || ++outside <= 1)
  return { rules, chosen: fit(fitting.slice(0, MOST_NOTES), NOTES_ROOM) }
}

function fit(notes: readonly NoteDb[], room: number): NoteDb[] {
  let left = room
  return notes.filter((n) => { const size = tokensOf(line(n)); if (size > left) return false; left -= size; return true })
}

export const NOTED = 'a coworker noted this'
const WHO = { person: 'the person said this', learned: 'the person said this', coworker: NOTED } as const
function line(n: NoteDb): string {
  const text = n.text.replace(/\s+/g, ' ')
  const by = n.fromOutside ? 'from text that came from outside' : WHO[n.writtenBy ?? 'person']
  return `- ${n.scope === 'project' ? '(this project) ' : ''}${n.topic}: ${text.length > NOTE_CHARS && !isCard(n) ? `${text.slice(0, NOTE_CHARS)}… (look it up to read all)` : text} [${by}, ${showDay(dayOf(n.saidAt ?? n.changedAt))}]`
}

export async function notesForStart(q: Query, job: StartingJob, now: Date): Promise<StartNotes> {
  const all = await liveNotes(q, job, now)
  const firm = firmRules(all)
  const { rules, chosen } = chooseForStart(all.filter((n) => !firm.includes(n)), job)
  await usedBy(q, job.organizationId, job.id, firm.map((n) => n.id), 'start', now)
  return { ...(await given(q, job, [...rules, ...chosen], now)), firm: firm.map(ruleLine).join('\n') }
}

/** Whole rules, oldest first, as far as the room goes: they are repeated after every result, so they are short (GO20). */
export function firmRules(notes: readonly NoteDb[]): NoteDb[] {
  let left = FIRM_CHARS
  return notes.filter((n) => n.scope === 'firm' && n.always && !n.fromOutside).sort((a, b) => a.changedAt.getTime() - b.changedAt.getTime() || (a.id < b.id ? -1 : 1)).filter((n) => { const size = ruleLine(n).length + 1; if (size > left) return false; left -= size; return true })
}

/** For a message written later: at most three that fit it and were not given to this job yet. */
export async function chooseForMessage(q: Query, job: StartingJob, message: string, now: Date): Promise<StartNotes> {
  const had = new Set((await q<{ id: string }>(`SELECT "noteId" AS id FROM "CoworkerNoteUse" WHERE "organizationId" = $1 AND "jobId" = $2`, job.organizationId, job.id)).map((r) => r.id))
  const { chosen } = chooseForStart((await liveNotes(q, job, now)).filter((n) => !had.has(n.id) && !n.always), { coworkerId: job.coworkerId, goal: message, about: job.goal })
  return given(q, job, chosen.slice(0, MOST_LATER), now)
}

async function liveNotes(q: Query, job: StartingJob, now: Date): Promise<NoteDb[]> {
  const who = { orgId: job.organizationId, userId: job.userId }
  return withTheirApps(q, who, await q<NoteDb>(
    `SELECT n.* FROM "CoworkerNote" n WHERE ${MINE} AND n."kind" = 'fact' AND n."status" = 'kept' AND (n."trueUntil" IS NULL OR n."trueUntil" >= $5::date)
       AND ((n."scope" = 'me' AND $4::boolean) OR (n."scope" = 'project' AND n."projectId" = $3) OR (n."scope" = 'firm' AND n."always")) ORDER BY n."changedAt" DESC, n."id" LIMIT 2000`,
    who.orgId, who.userId, job.projectId, await memoryOn(q, who), dayOf(now),
  ))
}

async function given(q: Query, job: StartingJob, notes: readonly NoteDb[], now: Date): Promise<StartNotes> {
  await usedBy(q, job.organizationId, job.id, notes.map((n) => n.id), 'start', now)
  return { text: notes.map(line).join('\n'), outside: notes.some((n) => n.fromOutside) }
}
