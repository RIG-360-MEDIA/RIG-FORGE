/** Small rules of the page that need no picture, so they can be tested by themselves. */
import type { forgetLessons } from '@/lib/coworkers/memory-lessons'
import type { MeetingNotes } from '@/lib/coworkers/meeting-notes'
import type { Recording } from '@/lib/coworkers/recordings'
import { whyNot } from '@/lib/coworkers/why-not'

import type { AddedTool, Computers as Data, Job } from './api'

export type Made = NonNullable<NonNullable<Job['steps'][number]['seen']>['made']>
/** A reason may be, or end with, one of the program's own words. Those are never shown raw. */
export const cardWhy = (why: string): string => why.replace(/(^|: )([a-z][a-z0-9]*(?:-[a-z0-9]+)+)\.?$/, (_all, lead: string, code: string) => `${lead}${lead ? whyNot(code) : whyNot(code).replace(/^./, (c) => c.toUpperCase())}.`)

const STEP: Record<string, string> = { refused: 'Not allowed', rejected: 'You said no', expired: 'Waited too long', failed: 'Did not work', unsure: 'Not sure it happened: please check', cancelled: 'Cancelled', approved: 'You said OK', running: 'Doing it now' }
/** Reasons that say more than the status does. */
const WHY: Record<string, string> = { 'done-by-person': 'You did it yourself', 'said-no': 'You had already said no to this', 'no-web-now': 'You had already said no to looks like this', 'changed-since': 'Not done, because it was changed since', 'site-resting': 'Not opened: the website asked for a pause', 'own-browser-first': 'Not opened in your Chrome: it tries its own browser first', 'page-stands-still': 'Not opened again: the page had not changed', 'person-did-this': 'Not asked again: you had already signed in there, so it looks at the page first' }
/** What stands behind a step that did not simply go well. Empty when there is nothing to say. */
export const stepSays = (status: string, reason: string | null): string => (STEP[status] === undefined ? '' : WHY[reason ?? ''] ?? STEP[status]!)

/**
 * When to ask again whether a page is open: at each new step on a website, and once more when it has ended. While the
 * first step runs, the browser may not have opened its page yet. Ready steps open pages too.
 */
export const websiteMoves = (steps: ReadonlyArray<{ tool: string; status: string }>): number =>
  steps.filter((s) => s.tool === 'site' || s.tool === 'recipe').reduce((n, s) => n + (s.status === 'approved' || s.status === 'running' ? 1 : 2), 0)

export interface BoardRow { key: number; title: string; task: string; /** It begins when the one above is done. */ after: boolean }

/** Each card waits for the one above it, unless the person says that it may begin at once. */
export const cardsOf = (rows: readonly BoardRow[]): Array<{ title: string; task: string; needs: number[]; coworker: null; notBefore: null }> => rows.map((r, i) => ({ title: r.title.trim(), task: r.task.trim(), needs: r.after && i > 0 ? [i] : [], coworker: null, notBefore: null }))

type One = Data['computers'][number]

/** What stands in the way there, if anything does. */
export const stateOf = (c: Pick<One, 'online' | 'state' | 'kind'>): string => (!c.online ? (c.kind === 'chrome' ? 'not open' : 'off or not connected') : { open: 'connected', locked: 'the screen is locked', permission: 'Windows is asking something there', paused: 'you paused it there' }[c.state])

/** Which step made which file: the newest file of a name belongs to the newest step with that name, and so on back. */
export function madeBy(job: Pick<Job, 'steps' | 'team' | 'files'>): Map<string, Made> {
  const steps = [...job.steps, ...job.team.flatMap((h) => h.steps)].filter((s) => s.seen?.made).sort((a, b) => b.at.localeCompare(a.at)).map((s) => s.seen!.made!)
  const out = new Map<string, Made>()
  for (const f of job.files.filter((x) => x.source === 'coworker').sort((a, b) => b.at.localeCompare(a.at))) {
    const i = steps.findIndex((m) => m.name === f.name)
    if (i >= 0) out.set(f.id, steps.splice(i, 1)[0]!)
  }
  return out
}

/** Names of the files with pages that were read from a picture. */
export const scannedIn = (job: Pick<Job, 'steps' | 'team'>): ReadonlySet<string> => new Set([...job.steps, ...job.team.flatMap((h) => h.steps)].flatMap((s) => s.seen?.scan ?? []))

export type Forgot = Pick<Awaited<ReturnType<typeof forgetLessons>>, 'left' | 'held'>
/** What could not be forgotten, and who can. Null: all of it is gone. */
export function staysOf({ left, held }: Forgot): string | null {
  const stay = (n: number): string => `${n} ${n === 1 ? 'stays' : 'stay'}`
  const others = left - held
  return [held > 0 && `${stay(held)} for now, because an admin keeps ${held === 1 ? 'it' : 'them'}.`, others > 0 && `${stay(others)}: only an admin or the lead of the project can take ${others === 1 ? 'it' : 'them'} away.`].filter(Boolean).join(' ') || null
}

export const tasksOf = (lines: MeetingNotes['lines']): string => `Make tasks of these actions:\n${lines.map((l) => `- ${l.what} (who: ${l.who ?? 'not said'}, by: ${l.by ?? 'not said'})`).join('\n')}`

export interface OwnDraft { thing: string; kind: '' | 'project' | 'folder'; place: string }

/** Null while something is missing. */
export const ownRuleOf = (d: OwnDraft): { thing: string; place: { kind: 'project' | 'folder'; id: string } | null } | null => (!d.thing || (d.kind !== '' && d.place.trim() === '') ? null : { thing: d.thing, place: d.kind === '' ? null : { kind: d.kind, id: d.place.trim() } })

export const SOUNDS = '.mp3,.m4a,.wav,.ogg,.oga,.opus,.webm,.flac,.aac'

export const isSound = (name: string): boolean => SOUNDS.split(',').some((end) => name.toLowerCase().endsWith(end))

/** "12 of 58 minutes written down". Before the length is known, nothing is guessed. */
export const howFar = (r: Pick<Recording, 'doneTo' | 'of'>): string => (r.of === 0 ? 'Waiting to be written down' : `${Math.floor(r.doneTo / 60)} of ${Math.max(1, Math.ceil(r.of / 60))} minutes written down`)

export interface ReminderDay { key: number; on: string; time: string; what: string }

export interface NewReminder { title: string; dates: Array<{ on: string; time: string; what: string; daysBefore?: number; due?: true }> }

/** `before`: each date is also told so many days earlier. Without words of its own a date says what the reminder says. */
export const reminderOf = (title: string, dates: readonly ReminderDay[], before: number, due = false): NewReminder => ({ title: title.trim(), dates: dates.map((d) => ({ on: d.on, time: d.time, what: d.what.trim() || title.trim(), ...(before > 0 ? { daysBefore: before } : {}), ...(due ? { due: true as const } : {}) })) })

export type ToolAction = AddedTool['actions'][number]

/** The details an action asks for, as the simple fields of its form. */
export const fieldsOf = (a: ToolAction | undefined): string[] => Object.keys((a?.schema.properties as Record<string, unknown> | undefined) ?? {}).slice(0, 12)

/** What was typed, in the kind the form asks for. Empty fields are left out. */
export function detailsOf(a: ToolAction, typed: Readonly<Record<string, string>>): Record<string, unknown> {
  const kinds = (a.schema.properties ?? {}) as Record<string, { type?: unknown }>
  return Object.fromEntries(fieldsOf(a).filter((f) => (typed[f] ?? '').trim() !== '').map((f) => {
    const [kind, text] = [kinds[f]?.type, typed[f]!.trim()]
    if ((kind === 'number' || kind === 'integer') && Number.isFinite(Number(text))) return [f, Number(text)]
    if (kind === 'boolean' && /^(?:yes|no|true|false)$/i.test(text)) return [f, /^(?:yes|true)$/i.test(text)]
    return [f, text]
  }))
}

/** A small table comes as text: one line for each row, its cells parted by " | ". Null: it is only text. */
export function tableOf(value: string): string[][] | null {
  const rows = value.trim().split('\n').map((l) => l.split(' | ').map((c) => c.trim()))
  const wide = rows[0]?.length ?? 0
  return rows.length > 1 && wide > 1 && rows.every((r) => r.length === wide) ? rows : null
}
