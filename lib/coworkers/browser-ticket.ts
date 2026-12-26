/**
 * Tickets for the coworker's own browser (S1, S4). Every request to that program carries one: signed, for one firm, person
 * and job, for one path and exactly this content, good for a minute and only once. The program itself holds only the
 * public halves, so there is no key in it to steal. The worker may give commands; the web app may only show and take over.
 */
import { createPrivateKey, createPublicKey, randomUUID, sign, verify } from 'node:crypto'

import { z } from 'zod'

import { sha256Hex } from './canonical'

export const BROWSER_TICKET_MS = 60_000
const CLOCK_SKEW_MS = 5_000
const MAX_CHARS = 4096

export type Signer = 'worker' | 'web'
export type LiveMode = 'watch' | 'drive'
/** What each side may ask for. Anything not named here is refused. `line-…` are not for the browser but for Forge itself (browser-line.ts). */
export const MAY: Record<Signer, readonly string[]> = { worker: ['do', 'sign-in', 'end', 'health', 'open', 'line-next', 'line-answer'], web: ['view', 'live', 'hands', 'state', 'end'] }

const id = z.string().min(1).max(200)
const claims = z.strictObject({
  v: z.literal(1), by: z.enum(['worker', 'web']), path: z.string().max(40), jti: id, orgId: id, userId: id, jobId: id,
  /** The job the person started, for that job and every helper in it. They share one browser, and no other job gets in. */
  family: id,
  /** Only for a "view" ticket: the one the person's own page holds to look, or to take the wheel. */
  mode: z.enum(['watch', 'drive']).nullable(),
  /** Fingerprint of the content it was made for. */
  body: z.string().length(64), iat: z.number().int(), exp: z.number().int(),
})
export type BrowserClaims = z.infer<typeof claims>
/** Without `family` the job stands alone: it shares its browser with nobody. */
export interface BrowserWho { orgId: string; userId: string; jobId: string; family?: string }

const signed = (payload: string): Buffer => Buffer.from(`forge-browser-ticket.v1.${payload}`)

export function browserTicket(key: { by: Signer; privateKey: string }, who: BrowserWho, path: string, body: string | Buffer, o: { mode?: LiveMode; now?: number } = {}): string {
  const now = o.now ?? Date.now()
  const c = claims.parse({ v: 1, by: key.by, path, jti: randomUUID(), orgId: who.orgId, userId: who.userId, jobId: who.jobId, family: who.family ?? who.jobId, mode: o.mode ?? null, body: hashOf(body), iat: now, exp: now + BROWSER_TICKET_MS })
  const payload = Buffer.from(JSON.stringify(c)).toString('base64url')
  const k = createPrivateKey({ key: Buffer.from(key.privateKey, 'base64'), format: 'der', type: 'pkcs8' })
  return `${payload}.${sign('sha256', signed(payload), { key: k, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
}

export type TicketWhy = 'malformed' | 'bad-signature' | 'expired' | 'wrong-use' | 'other-content' | 'used'

/** Remembers which tickets were used. A ticket is short-lived, so this never grows large. */
export class UsedTickets {
  private readonly seen = new Map<string, number>()
  /** False when it was used before. */
  use(c: BrowserClaims, now = Date.now()): boolean {
    for (const [k, until] of this.seen) if (until < now) this.seen.delete(k)
    if (this.seen.has(c.jti)) return false
    this.seen.set(c.jti, c.exp + CLOCK_SKEW_MS)
    return true
  }
}

export function readBrowserTicket(ticket: unknown, keys: Partial<Record<Signer, string>>, path: string, body: string | Buffer, now = Date.now()): { ok: true; claims: BrowserClaims } | { ok: false; why: TicketWhy } {
  if (typeof ticket !== 'string' || ticket.length > MAX_CHARS) return { ok: false, why: 'malformed' }
  const [payload, sig, more] = ticket.split('.')
  if (!payload || !sig || more !== undefined) return { ok: false, why: 'malformed' }
  let raw: unknown
  try { raw = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) } catch { return { ok: false, why: 'malformed' } }
  const p = claims.safeParse(raw)
  if (!p.success) return { ok: false, why: 'malformed' }
  const c = p.data
  const pub = keys[c.by]
  // The signer named in the ticket only picks the key; the signature must then fit that key.
  if (!pub || !verify('sha256', signed(payload), { key: createPublicKey({ key: Buffer.from(pub, 'base64'), format: 'der', type: 'spki' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url'))) return { ok: false, why: 'bad-signature' }
  if (now >= c.exp || c.iat > now + CLOCK_SKEW_MS || c.exp - c.iat > BROWSER_TICKET_MS) return { ok: false, why: 'expired' }
  if (c.path !== path || !MAY[c.by].includes(path) || (path === 'view') !== (c.mode !== null)) return { ok: false, why: 'wrong-use' }
  if (c.body !== hashOf(body)) return { ok: false, why: 'other-content' }
  return { ok: true, claims: c }
}

const hashOf = (body: string | Buffer): string => sha256Hex(typeof body === 'string' ? body : body.toString('utf8'))

export function publicHalf(privateKey: string): string {
  return (createPublicKey(createPrivateKey({ key: Buffer.from(privateKey, 'base64'), format: 'der', type: 'pkcs8' })).export({ format: 'der', type: 'spki' })).toString('base64')
}
