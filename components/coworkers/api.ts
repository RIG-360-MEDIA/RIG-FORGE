import type { Blank } from '@/lib/coworkers/blanks'
import type { JobLine, JobView, WaitingView } from '@/lib/coworkers/desk'
import type { MateView } from '@/lib/coworkers/mates'
import type { NoteView } from '@/lib/coworkers/notes'
import type { PluginView } from '@/lib/coworkers/plugins'
import type { ShownView } from '@/lib/coworkers/shown'
import type { Notices } from '@/lib/coworkers/notices'
import type { SwitchView } from '@/lib/coworkers/switches'
import type { Welcome } from '@/lib/coworkers/welcome'
import type { ScheduleView } from '@/lib/coworkers/schedules'

import { REASONS } from './reasons'

/** Dates arrive as text. */
export type Sent<T> = T extends Date ? string : T extends Array<infer U> ? Array<Sent<U>> : T extends object ? { [K in keyof T]: Sent<T[K]> } : T
export type Job = Sent<JobView>
export type Line = Sent<JobLine>
export type Note = Sent<NoteView>
export interface SkillLists { forge: Array<{ id: string; name: string; useWhen: string; coworker: string; steps: string }>; own: Note[]; isAdmin: boolean }
export type AddedTool = PluginView
export type Mate = Omit<MateView, 'tools'> & { tools: string[] }
export interface Mates { mine: Mate[]; groups: Array<{ id: string; name: string }> }
export type ShownRow = Sent<ShownView>
export interface ChosenSkill { id: string; name: string; coworker: string | null; /** What the person has to fill in before it can begin. */ fields: Blank[] }
export type Repeat = Omit<Sent<ScheduleView>, 'rule'> & { rule: ScheduleView['rule'] }
export type Waiting = Sent<WaitingView>
export type Switch = Sent<SwitchView>
export type Step = Job['steps'][number]
export type Helper = Job['team'][number]
export type JobFile = Job['files'][number]
export interface Choices {
  coworkers: Array<{ id: string; name: string; does: string }>
  models: Array<{ id: string; name: string; private: boolean }>
  devices: Array<{ id: string; name: string }>
  projects: Array<{ id: string; name: string }>
  isAdmin: boolean
  /** The program that does the work does not answer. */
  away: boolean
  /** This installation has its own speech program. */
  canHear: boolean
  me: string
  notices: Notices
  /** The first visit. Null when there is nothing left of it. */
  welcome: Welcome | null
}

export interface Computers { canConnect: boolean; computers: Array<{ id: string; kind: 'chrome' | 'windows'; name: string; online: boolean; state: 'open' | 'locked' | 'permission' | 'paused'; /** Forge Helper there must be updated. */ old: boolean }> }

export class ApiError extends Error {
  constructor(readonly why: string, readonly status: number) {
    super(explain(why))
  }
}

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/coworkers/${path}`, {
    credentials: 'include',
    ...(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })
  const json = (await res.json().catch(() => null)) as { data: T; error: string | null } | null
  if (!res.ok || !json || json.error) throw new ApiError(json?.error ?? 'unreachable', res.status)
  return json.data
}

/** One long answer in pieces, each as it comes. Ends when Forge ends it; `signal` ends it from here. */
export async function* pieces<T>(path: string, body: unknown, signal: AbortSignal): AsyncGenerator<T> {
  const res = await fetch(`/api/coworkers/${path}`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
  if (!res.ok || !res.body || !(res.headers.get('content-type') ?? '').startsWith('text/event-stream')) {
    const json = (await res.json().catch(() => null)) as { error: string | null } | null
    throw new ApiError(json?.error ?? 'unreachable', res.status)
  }
  const from = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let rest = ''
  try {
    for (;;) {
      const { done, value } = await from.read()
      if (done) return
      rest += value
      for (let at = rest.indexOf('\n\n'); at >= 0; at = rest.indexOf('\n\n')) {
        const one = rest.slice(0, at)
        rest = rest.slice(at + 2)
        if (!one.startsWith('data: ')) continue
        const said = JSON.parse(one.slice(6)) as T & { why?: string }
        if (typeof said.why === 'string') throw new ApiError(said.why, 409)
        yield said as Awaited<T>
      }
    }
  } finally { await from.cancel().catch(() => {}) }
}

/** Sends one file. It joins the job when the message is sent. */
export async function sendFile(file: File, forget = false): Promise<{ id: string; name: string; size: number }> {
  if (file.size > 20 * 1024 * 1024) throw new ApiError('too-big', 413)
  const res = await fetch('/api/coworkers/files', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name), ...(forget ? { 'x-forget': 'yes' } : {}) }, body: file })
  const json = (await res.json().catch(() => null)) as { data: { id: string; name: string; size: number }; error: string | null } | null
  if (!res.ok || !json || json.error) throw new ApiError(json?.error ?? 'unreachable', res.status)
  return json.data
}

/** Plain bytes to one of our own addresses. */
export async function sendBytes<T>(path: string, bytes: Blob, name?: string): Promise<T> {
  const res = await fetch(`/api/coworkers/${path}`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/octet-stream', ...(name === undefined ? {} : { 'x-file-name': encodeURIComponent(name) }) }, body: bytes })
  const json = (await res.json().catch(() => null)) as { data: T; error: string | null } | null
  if (!res.ok || !json || json.error) throw new ApiError(json?.error ?? 'unreachable', res.status)
  return json.data
}

/** The person's voice, turned into text on our own machine. */
export async function sendVoice(sound: Blob): Promise<string> {
  const res = await fetch('/api/coworkers/voice', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/octet-stream' }, body: sound })
  const json = (await res.json().catch(() => null)) as { data: { text: string }; error: string | null } | null
  if (!res.ok || !json || json.error) throw new ApiError(json?.error ?? 'unreachable', res.status)
  return json.data.text
}

/** The person's record as a table, saved to this device. */
export async function saveRecord(ask: Record<string, string>): Promise<void> {
  const res = await fetch('/api/coworkers/record/file', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ask) })
  if (!res.ok) throw new ApiError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? 'unreachable', res.status)
  keepHere(await res.blob(), 'coworkers-record.csv')
}

/** Saves bytes to this device under a name. */
export function keepHere(bytes: Blob, name: string): void {
  const at = URL.createObjectURL(bytes)
  Object.assign(document.createElement('a'), { href: at, download: name }).click()
  setTimeout(() => URL.revokeObjectURL(at), 60_000)
}

/** The report of a job as a Word file. False while it is still being made. */
export async function takeReport(jobId: string): Promise<boolean> {
  const res = await fetch(`/api/coworkers/jobs/${encodeURIComponent(jobId)}/report`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ what: 'take' }) })
  if (!res.ok) throw new ApiError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? 'unreachable', res.status)
  if (res.headers.get('content-type')?.includes('json')) {
    const { data } = (await res.json()) as { data: { state: string } }
    if (data.state === 'making') return false
    throw new ApiError('no-report', 409)
  }
  keepHere(await res.blob(), 'report-of-a-job.docx')
  return true
}

export const TOO_LONG = 'This is too long. Put the long part in a file and add the file.'
const WORDS: Record<string, string> = {
  ...REASONS,
  'may-cost': 'Nothing was started. Say yes to the cost first, then press again.',
  'no-report': 'The Word file could not be made. Try again.',
  'no-words': 'No words were heard. Try again, closer to the microphone.',
  'speech-busy': 'Others are speaking too. Try again in a moment.',
  'speech-not-working': 'Speaking does not work right now. Please type.',
  empty: 'This is empty.',
  'too-big': 'Too big. 20 MB is the most.',
  'unknown-type': 'Not a kind of file coworkers can use.',
  locked: 'Locked with a password. Save it again without one.',
  'other-packing': 'Packed as RAR or 7-Zip. Pack it as a ZIP file.',
  'has-macros': 'Has macros inside. Save it without them.',
  'too-many-files': 'Too many files.',
  'files-not-found': 'A file is no longer here. Remove it and add it again.',
  'one-at-a-time': 'One side question at a time. The last one is still being answered.',
  'already-read': 'Too late: it was already read. Write what should be different.',
  'switched-off': 'An admin has stopped this coworker for now.',
  'not-found': 'This is no longer here.',
  'already-gone': 'This was already taken back.',
  'already-there': 'There is a rule for this already. End that one first.',
  'answer-missing': 'Answer every question first.',
  'not-running': 'This has already ended.',
  'no-such-job': 'This is no longer here.',
  'content-changed': 'This changed after you opened it. Read it again before you decide.',
  'already-answered': 'This was already answered.',
  'cannot-be-changed': 'This part cannot be changed here. Say no and write what should be different.',
  'nothing-changed': 'Nothing was changed.',
  'too-long': TOO_LONG,
  expired: 'This waited too long and has ended. Nothing was sent.',
  'job-not-active': 'This job has ended, so nothing was sent.',
  'check-failed': 'Your device could not confirm it was you. Nothing was sent.',
  'check-needed': 'Confirm with your fingerprint, face or PIN.',
  'not-your-decision': 'Someone else has to decide this.',
  'sign-in-again': 'Sign out and sign in again first. This keeps a stolen login from adding a device or computer.',
  'existing-device-needed': 'Confirm with a device you already added.',
  'too-many-jobs': 'You have 20 jobs open. Finish or stop one first.',
  'too-many-messages': 'This talk has become very long. Start a new job.',
  'not-set-up': 'Connecting a computer is not set up here yet.',
  'holds-a-secret': 'This looks like it holds a password, code, card or id number. Coworkers never keep those.',
  'holds-private-details': 'This still holds names, numbers or amounts from one job. Take them out first.',
  'bad-tool': 'Something here cannot be used safely. Check the address starts with https:// and the action is right.',
  'name-taken': 'That name is already in use. Choose another.',
  'no-lock': 'Forge has no lock for keys set up yet, so this key was not stored. Ask whoever runs Forge.',
  'too-many-tools': 'You have as many tools as you can have. Remove one first.',
  'too-many-coworkers': 'You have made as many coworkers as you can. Remove one first.',
  'no-such-coworker': 'This coworker is gone. Choose another.',
  'too-old': 'What you showed was deleted after seven days, so this talk has ended. Start a new job.',
  'no-such-skill': 'This skill is gone. Choose another.',
  'too-many-notes': 'This list is full. Delete some first.',
  'not-allowed': 'You cannot change this one.',
  'on-hold': 'An admin keeps this for now, so it cannot be deleted. You can delete it when that ends.',
  'nothing-to-undo': 'There is nothing older to go back to.',
  'cannot-undo': 'This step cannot be taken back.',
  'already-undone': 'This step was already taken back.',
  'undo-too-old': 'This step is more than 30 days old, so it cannot be taken back here any more.',
  'never-comes': 'With this it would never run. Choose a later time or another last day.',
  'too-many-schedules': 'You have as many of these as you can have. Remove one first.',
  'no-such-project': 'You are not on that project any more.',
  'folder-full': 'The folder is full. Remove something first.',
  'no-such-model': 'That model is no longer available. Choose another.',
  unreachable: 'Forge could not be reached. Check your connection.',
}
/** "values-missing: A · B" names the words that are meant. */
export const explain = (why: string): string => {
  const [code, more] = why.split(/: ([^]*)/) as [string, string?]
  return WORDS[why] ?? (more && WORDS[code] ? `${WORDS[code]!.replace(/\.$/, '')}: ${more}` : /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(why) ? 'That did not work. Nothing was changed.' : why)
}

interface JsonPasskeys {
  parseCreationOptionsFromJSON: (o: unknown) => PublicKeyCredentialCreationOptions
  parseRequestOptionsFromJSON: (o: unknown) => PublicKeyCredentialRequestOptions
}

async function askDevice(kind: 'create' | 'get', options: unknown): Promise<unknown> {
  const P = (typeof PublicKeyCredential === 'undefined' ? {} : PublicKeyCredential) as unknown as Partial<JsonPasskeys>
  if (!P.parseCreationOptionsFromJSON || !P.parseRequestOptionsFromJSON) throw new ApiError('This browser is too old to confirm it is you. Update it, or use Chrome or Edge.', 0)
  try {
    const made = kind === 'create'
      ? await navigator.credentials.create({ publicKey: P.parseCreationOptionsFromJSON(options) })
      : await navigator.credentials.get({ publicKey: P.parseRequestOptionsFromJSON(options) })
    return (made as unknown as { toJSON: () => unknown }).toJSON()
  } catch {
    throw new ApiError('The check was cancelled or did not work. Nothing was sent.', 0)
  }
}

export async function addDevice(): Promise<void> {
  const b = await api<{ setupId: string; options: unknown; existing: unknown }>('devices/begin', {})
  const proof = b.existing ? await askDevice('get', b.existing) : undefined
  await api('devices', { setupId: b.setupId, name: 'My device', answer: await askDevice('create', b.options), proof })
}

/** One device of the person's own takes another one off. */
export async function removeDevice(id: string): Promise<void> {
  const b = await api<{ setupId: string; options: unknown }>('devices/remove/begin', {})
  await api('devices/remove', { id, setupId: b.setupId, assertion: await askDevice('get', b.options) })
}

/** Fingerprint, face or PIN, for exactly what was shown and nothing else. */
export async function confirmed(shown: { id: string; hash: string }): Promise<{ stepUpId: string; assertion: unknown }> {
  const { stepUpId, options } = await api<{ stepUpId: string; options: unknown }>('yes/begin', { shown: [shown] })
  return { stepUpId, assertion: await askDevice('get', options) }
}

export async function sayYes(card: Waiting): Promise<void> {
  const shown = { id: card.id, hash: card.hash }
  await api('yes', { shown: [shown], ...(card.needsDevice ? { check: await confirmed(shown) } : {}) })
}
