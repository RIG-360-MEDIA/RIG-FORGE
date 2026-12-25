/**
 * Is a call from outside really from the program that holds the key? The open "Standard Webhooks" form: the sender signs its
 * own number of the call, the time and the exact bytes. Many services and libraries can do this already.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export interface CallHead { id: string; time: string; signature: string }

const START = 'whsec_'
/** An old call that somebody caught is worth nothing after this. */
const FRESH_S = 5 * 60
const MOST_SIGNATURES = 5
export const newCallKey = (): string => START + randomBytes(32).toString('base64')
const bytesOf = (key: string): Buffer => Buffer.from(key.startsWith(START) ? key.slice(START.length) : key, 'base64')

export const signCall = (key: string, id: string, time: string, body: Uint8Array): string => `v1,${createHmac('sha256', bytesOf(key)).update(`${id}.${time}.`).update(body).digest('base64')}`

/** Does the same work when there is no such address (`key` null), so the time it takes tells nobody which addresses exist. */
export function isSigned(key: string | null, h: CallHead, body: Uint8Array, now: number): boolean {
  const want = Buffer.from(signCall(key ?? START, h.id, h.time, body))
  // While a key is being changed a sender may sign with two of them.
  const right = h.signature.split(' ').slice(0, MOST_SIGNATURES).map((s) => Buffer.from(s)).filter((s) => s.length === want.length && timingSafeEqual(s, want)).length > 0
  return right && key !== null && bytesOf(key).length >= 24 && /^[\w:-]{1,100}$/.test(h.id) && /^\d{10}$/.test(h.time) && Math.abs(now / 1000 - Number(h.time)) <= FRESH_S
}
