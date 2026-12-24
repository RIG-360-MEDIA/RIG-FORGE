import type { JobLine, JobView, WaitingView } from '@/lib/coworkers/desk'
import type { MateView } from '@/lib/coworkers/mates'
import type { NoteView } from '@/lib/coworkers/notes'
import type { PluginView } from '@/lib/coworkers/plugins'
import type { ShownView } from '@/lib/coworkers/shown'
import type { ScheduleView } from '@/lib/coworkers/schedules'

/** Dates arrive as text. */
export type Sent<T> = { [K in keyof T]: T[K] extends Date ? string : T[K] extends Date | null ? string | null : T[K] extends Array<infer U> ? Array<Sent<U>> : T[K] }
export type Job = Sent<JobView>
export type Line = Sent<JobLine>
export type Note = Sent<NoteView>
export interface SkillLists { forge: Array<{ id: string; name: string; useWhen: string; coworker: string; steps: string }>; own: Note[]; isAdmin: boolean }
export type AddedTool = PluginView
export type Mate = Omit<MateView, 'tools'> & { tools: string[] }
export interface Mates { mine: Mate[]; groups: Array<{ id: string; name: string }> }
export type ShownRow = Sent<ShownView>
export interface ChosenSkill { id: string; name: string; coworker: string | null }
export type Repeat = Omit<Sent<ScheduleView>, 'rule'>
export type Waiting = Sent<WaitingView>
export interface Choices {
  coworkers: Array<{ id: string; name: string; does: string }>
  models: Array<{ id: string; name: string; private: boolean }>
  devices: Array<{ id: string; name: string }>
  projects: Array<{ id: string; name: string }>
  isAdmin: boolean
  /** This installation has its own speech program. */
  canHear: boolean
}

export interface Computers { canConnect: boolean; computers: Array<{ id: string; name: string; online: boolean }> }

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

/** Sends one file. It joins the job when the message is sent. */
export async function sendFile(file: File, forget = false): Promise<{ id: string; name: string; size: number }> {
  if (file.size > 20 * 1024 * 1024) throw new ApiError('too-big', 413)
  const res = await fetch('/api/coworkers/files', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name), ...(forget ? { 'x-forget': 'yes' } : {}) }, body: file })
  const json = (await res.json().catch(() => null)) as { data: { id: string; name: string; size: number }; error: string | null } | null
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

const WORDS: Record<string, string> = {
  'no-words': 'No words were heard. Try again, closer to the microphone.',
  'speech-busy': 'Others are speaking too. Try again in a moment.',
  'speech-not-working': 'Speaking does not work right now. Please type.',
  empty: 'This is empty.',
  'too-big': 'Too big. 20 MB is the most.',
  'unknown-type': 'Not a kind of file coworkers can use.',
  'old-or-locked': 'Old or locked with a password. Save it again as a new file without one.',
  'has-macros': 'Has macros inside. Save it without them.',
  'too-many-files': 'Too many files.',
  'files-not-found': 'A file is no longer here. Remove it and add it again.',
  'content-changed': 'This changed after you opened it. Read it again before you decide.',
  'already-answered': 'This was already answered.',
  'cannot-be-changed': 'This part cannot be changed here. Say no and write what should be different.',
  'nothing-changed': 'Nothing was changed.',
  'too-long': 'This is too long. Put the long part in a file and add the file.',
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
  'never-comes': 'That time has already passed. Choose a later one.',
  'too-many-schedules': 'You have as many of these as you can have. Remove one first.',
  'no-such-project': 'You are not on that project any more.',
  'no-such-model': 'That model is no longer available. Choose another.',
  unreachable: 'Forge could not be reached. Check your connection.',
}
const explain = (why: string): string => WORDS[why] ?? why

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

export async function sayYes(card: Waiting): Promise<void> {
  const shown = [{ id: card.id, hash: card.hash }]
  if (!card.needsDevice) return void (await api('yes', { shown }))
  const { stepUpId, options } = await api<{ stepUpId: string; options: unknown }>('yes/begin', { shown })
  await api('yes', { shown, check: { stepUpId, assertion: await askDevice('get', options) } })
}
