import type { JobLine, JobView, WaitingView } from '@/lib/coworkers/desk'

/** Dates arrive as text. */
export type Sent<T> = { [K in keyof T]: T[K] extends Date ? string : T[K] extends Date | null ? string | null : T[K] extends Array<infer U> ? Array<Sent<U>> : T[K] }
export type Job = Sent<JobView>
export type Line = Sent<JobLine>
export type Waiting = Sent<WaitingView>
export interface Choices {
  coworkers: Array<{ id: string; name: string; does: string }>
  models: Array<{ id: string; name: string; private: boolean }>
  devices: Array<{ id: string; name: string }>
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

const WORDS: Record<string, string> = {
  'content-changed': 'This changed after you opened it. Read it again before you decide.',
  'already-answered': 'This was already answered.',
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
