/**
 * What a coworker is told when a job begins: the person's rules, and at most five notes that fit this job. Chosen by
 * code, once; the runner stores the text, so a second run reads the same. More notes make a small model worse, and a
 * long fixed block is the easiest way in for planted text.
 */
import type { Query } from './db'
import { tokensOf } from './fold'
import { dayOf, showDay } from './memory-dates'
import { houseLines, houseText, HOUSE_TOPICS } from './memory-firm'
import { tidy } from './memory-letters'
import { CARD, FIRM_CHARS, ruleLine, sameFact } from './memory-near'
import { rank, type Ranked } from './memory-pick'
import { goesOut, leadsOut } from './memory-rules'
import { withTheirApps } from './memory-source'
import { usedBy, type WhyUsed } from './memory-used'
import { areaNow, memoryOn, MINE, TOO_WRONG, type NoteDb } from './notes'

const RULES_ROOM = 1000
const NOTES_ROOM = 1200
const MOST_NOTES = 5
/** One note may not take all the room; the rest of it can be looked up. */
const NOTE_CHARS = 1000
const MOST_LATER = 3
/** A little more weight for the project the job belongs to. */
const THIS_PROJECT = 1.15
const MOST_NAMED = 5
/** What the firm knows has a small room of its own, so it never pushes out what the person wants kept (row 4). */
const FIRM_ROOM = 500
const MOST_FIRM = 3
const MOST_FIRM_LATER = 2
const FIRM_NOTE_CHARS = 600
const isCard = (n: NoteDb): boolean => n.scope === 'me' && n.topic.toLowerCase() === CARD.toLowerCase()

export interface StartingJob { id: string; organizationId: string; userId: string; projectId: string | null; coworkerId: string; goal: string }
export interface StartNotes { text: string; /** The firm's own rules, given apart. */ firm?: string; /** What work for outsiders is told about the firm. */ house?: string; /** Ordinary notes of the firm that fit. */ knows?: string; /** Names of the firm’s notes that nearly fit. */ also?: string; /** How many notes were not given, and a few of their names. */ more?: string; /** One of them came from outside text, so the job now holds some. */ outside: boolean }

/** `had`: told in this job already. They are ranked too: else the next best would count as the best once the best was told. */
export function chooseForStart(notes: readonly NoteDb[], job: About, had: ReadonlySet<string> = NONE): { rules: NoteDb[]; chosen: NoteDb[]; why: ReadonlyMap<string, WhyUsed>; /** Fit a little, but not enough to be given. */ near: NoteDb[]; left: number } {
  const usable = usableIn(notes, job)
  const byPerson = (n: NoteDb): number => (n.writtenBy === 'coworker' ? 1 : 0)
  // The page about the person first, then what they pinned, most used first.
  const first = (n: NoteDb): number => (isCard(n) ? -1 : byPerson(n))
  const rules = fit([...usable].filter((n) => n.always && !n.fromOutside && n.scope !== 'firm').sort((a, b) => first(a) - first(b) || b.saidIn.length - a.saidIn.length || b.used - a.used), RULES_ROOM)
  const rest = usable.filter((n) => !rules.includes(n))
  const weight = (r: Ranked<NoteDb>): number => r.score * (r.note.scope === 'project' ? THIS_PROJECT : 1)
  const ranked = [...rank(job.goal, rest)].sort((a, b) => weight(b) - weight(a))
  const chosen = fit(fitting(ranked, MOST_NOTES, rules, had), NOTES_ROOM)
  const why = new Map<string, WhyUsed>([...rules.map((n) => [n.id, 'rule'] as const), ...ranked.map((r) => [r.note.id, r.phrase ? 'phrase' : 'words'] as const)])
  return { rules, chosen, why, near: ranked.map((r) => r.note).filter((n) => !chosen.includes(n) && !had.has(n.id) && !n.fromOutside).slice(0, MOST_NAMED), left: usable.length - rules.length - chosen.length }
}

const NONE: ReadonlySet<string> = new Set()
type About = Pick<StartingJob, 'coworkerId' | 'goal'> & { about?: string }
function usableIn(notes: readonly NoteDb[], job: About): NoteDb[] {
  const out = goesOut(job.coworkerId, `${job.about ?? ''} ${job.goal}`)
  return notes.filter((n) => n.wrong < TOO_WRONG && !(out && areaNow(n) === 'personal'))
}

/** The best that fit, until there are enough: one from outside text at most, and nothing twice in other words. A firm can have thousands that fit. */
function fitting(ranked: ReadonlyArray<Ranked<NoteDb>>, most: number, given: readonly NoteDb[], had: ReadonlySet<string>): NoteDb[] {
  const out: NoteDb[] = []
  for (const { note } of ranked.filter((r) => r.strong && !had.has(r.note.id))) {
    if (out.length === most) break
    if ((note.fromOutside && out.some((n) => n.fromOutside)) || [...given, ...out].some((n) => sameFact(n.text, note.text))) continue
    out.push(note)
  }
  return out
}

/**
 * The firm's ordinary notes. A small model often does not think of looking them up, so those that fit are given, and
 * those that nearly fit are named. One that shares no more than a passing word is not named. `given`: told already.
 */
export function firmFits(notes: readonly NoteDb[], job: About, given: readonly NoteDb[], most: number, had: ReadonlySet<string> = NONE): { chosen: NoteDb[]; near: NoteDb[]; why: ReadonlyMap<string, WhyUsed> } {
  const ranked = rank(job.goal, usableIn(notes, job)).filter((r) => r.fits)
  const chosen = fit(fitting(ranked, most, given, had), FIRM_ROOM, firmLine)
  const near: NoteDb[] = []
  for (const { note } of ranked) {
    if (near.length === MOST_NAMED) break
    if (!chosen.includes(note) && !had.has(note.id) && !note.fromOutside && !given.some((g) => sameFact(g.text, note.text))) near.push(note)
  }
  return { chosen, near, why: new Map(ranked.map((r) => [r.note.id, r.phrase ? 'phrase' : 'words'])) }
}

function fit(notes: readonly NoteDb[], room: number, line = (n: NoteDb): string => noteLine(n, null)): NoteDb[] {
  let left = room
  return notes.filter((n) => { const size = tokensOf(line(n)); if (size > left) return false; left -= size; return true })
}

export const NOTED = 'a coworker noted this'
const WHO = { person: 'the person said this', learned: 'the person said this', coworker: NOTED } as const
/** `reader`: whose job it is told to. */
export function noteLine(n: NoteDb, reader: string | null): string {
  const text = tidy(n.text).replace(/\s+/g, ' ')
  const by = n.fromOutside ? 'from text that came from outside' : reader !== null && n.userId !== reader ? 'a colleague wrote this for the project' : WHO[n.writtenBy ?? 'person']
  return `- ${n.scope === 'project' ? '(this project) ' : ''}${tidy(n.topic)}: ${text.length > NOTE_CHARS && !isCard(n) ? `${text.slice(0, NOTE_CHARS)}… (look it up to read all)` : text} [${by}, ${showDay(dayOf(n.saidAt ?? n.changedAt))}]`
}

/** An admin accepted it, so it counts as the firm's own word, whoever wrote it down. */
export function firmLine(n: NoteDb): string {
  const text = tidy(n.text).replace(/\s+/g, ' ')
  const from = n.fromOutside ? 'from text that came from outside' : `the firm’s own note${n.source ? `, from ${tidy(n.source).replace(/\s+/g, ' ').slice(0, 80)}` : ''}`
  return `- ${tidy(n.topic)}: ${text.length > FIRM_NOTE_CHARS ? `${text.slice(0, FIRM_NOTE_CHARS)}… (look it up to read all)` : text} [${from}, ${showDay(dayOf(n.saidAt ?? n.changedAt))}]`
}
const named = (notes: readonly NoteDb[]): string => notes.map((n) => `- ${tidy(n.topic)}`).join('\n')

export async function notesForStart(q: Query, job: StartingJob, now: Date): Promise<StartNotes> {
  const all = await liveNotes(q, job, now, true)
  const firm = firmRules(all)
  const house = goesOut(job.coworkerId, job.goal) ? houseLines(all) : []
  const { rules, chosen, why, near, left } = chooseForStart(all.filter((n) => n.scope !== 'firm'), job)
  await usedBy(q, job.organizationId, job.id, [...firm, ...house].map((n) => ({ id: n.id, why: 'firm' as const })), 'start', now)
  const own = await given(q, job, [...rules, ...chosen], why, now)
  const told = [...firm, ...house]
  const knows = firmFits(all.filter((n) => n.scope === 'firm' && !told.includes(n)), job, [...told, ...rules, ...chosen], MOST_FIRM)
  const theirs = await given(q, job, knows.chosen, knows.why, now, firmLine)
  // Names of notes are the person's own: only told where notes are told already.
  const names = own.text === '' || near.length === 0 ? '' : `, among them: ${near.map((n) => tidy(n.topic)).join('; ')}`
  return { text: own.text, outside: own.outside || theirs.outside, knows: theirs.text, also: named(knows.near), firm: firm.map(ruleLine).join('\n'), house: houseText(house), more: left > 0 ? `${left} ${left === 1 ? 'note' : 'notes'}${names}` : '' }
}

/** Whole rules, oldest first, as far as the room goes: they are repeated after every result, so they are short (GO20). */
export function firmRules(notes: readonly NoteDb[]): NoteDb[] {
  let left = FIRM_CHARS
  return notes.filter((n) => n.scope === 'firm' && n.always && !n.fromOutside).sort((a, b) => a.changedAt.getTime() - b.changedAt.getTime() || (a.id < b.id ? -1 : 1)).filter((n) => { const size = ruleLine(n).length + 1; if (size > left) return false; left -= size; return true })
}

/** For a message written later: at most three that fit it and were not given to this job yet. */
export async function chooseForMessage(q: Query, job: StartingJob, message: string, now: Date): Promise<StartNotes> {
  const had = new Set((await q<{ id: string }>(`SELECT "noteId" AS id FROM "CoworkerNoteUse" WHERE "organizationId" = $1 AND "jobId" = $2`, job.organizationId, job.id)).map((r) => r.id))
  // What was noted in this very job stands in its talk already.
  const live = (await liveNotes(q, job, now, true)).filter((n) => !n.always && n.jobId !== job.id)
  const about = { coworkerId: job.coworkerId, goal: message, about: job.goal }
  const { chosen, why } = chooseForStart(live.filter((n) => n.scope !== 'firm'), about, had)
  const mine = chosen.slice(0, MOST_LATER)
  const knows = firmFits(live.filter((n) => n.scope === 'firm'), about, mine, MOST_FIRM_LATER, had)
  const [own, theirs] = [await given(q, job, mine, why, now), await given(q, job, knows.chosen, knows.why, now, firmLine)]
  return { text: own.text, outside: own.outside || theirs.outside, knows: theirs.text, also: named(knows.near) }
}

/** More than a person, a project and a firm may have together, so many new notes of the firm hide no old one of the person. */
const MOST_LIVE = 4000
/** `allFirm`: the firm's whole knowledge too, not only its rules and its form. */
export async function liveNotes(q: Query, job: StartingJob, now: Date, allFirm = false): Promise<NoteDb[]> {
  const who = { orgId: job.organizationId, userId: job.userId }
  return withTheirApps(q, who, await q<NoteDb>(
    `SELECT n.* FROM "CoworkerNote" n WHERE ${MINE} AND n."kind" = 'fact' AND n."status" = 'kept' AND (n."trueUntil" IS NULL OR n."trueUntil" >= $5::date)
       AND ((n."scope" = 'me' AND $4::boolean) OR (n."scope" = 'project' AND n."projectId" = $3) OR (n."scope" = 'firm' AND (n."always" OR $7::boolean OR lower(n."topic") = ANY($8::text[]))))
       AND (n."onlyFor" IS NULL OR n."onlyFor" = $6) ORDER BY n."changedAt" DESC, n."id" LIMIT ${MOST_LIVE}`,
    who.orgId, who.userId, job.projectId, await memoryOn(q, who), dayOf(now), job.coworkerId, allFirm, HOUSE_TOPICS,
  ))
}

async function given(q: Query, job: StartingJob, notes: readonly NoteDb[], why: ReadonlyMap<string, WhyUsed>, now: Date, line = (n: NoteDb): string => noteLine(n, job.userId)): Promise<StartNotes> {
  await usedBy(q, job.organizationId, job.id, notes.map((n) => ({ id: n.id, why: why.get(n.id) ?? 'words' })), 'start', now)
  return { text: notes.map(line).join('\n'), outside: notes.some((n) => leadsOut(n, job.userId)) }
}
