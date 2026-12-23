/**
 * Job ticket: a short-lived signed statement of person, firm, project, coworker and job. The gate and the
 * model door trust only this, never an identity field sent by the engine.
 */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

export const TICKET_TTL_MS = 10 * 60 * 1000
const CLOCK_SKEW_MS = 5_000
const MIN_KEY_BYTES = 32
const MAX_TICKET_CHARS = 4096

const id = z.string().min(1).max(200)
const claimsSchema = z
  .object({
    v: z.literal(1),
    aud: z.enum(['gate', 'model-door']),
    jti: id,
    orgId: id,
    userId: id,
    projectId: id.nullable(),
    coworkerId: id,
    jobId: id,
    /** The claim of the job it was made for. Missing in tickets that are not made by a runner. */
    run: z.number().int().min(0).optional(),
    iat: z.number().int(),
    exp: z.number().int(),
  })
  .strict()
export type TicketClaims = z.infer<typeof claimsSchema>
export type TicketAudience = TicketClaims['aud']
export type TicketSubject = Pick<TicketClaims, 'orgId' | 'userId' | 'projectId' | 'coworkerId' | 'jobId'> & { run?: number }

export interface TicketKey {
  kid: string
  secret: Buffer
}
export interface TicketKeys {
  /** Key used to sign. */
  current: TicketKey
  /** Older keys still accepted while they are being rotated out. */
  previous?: readonly TicketKey[]
}

export type TicketFailure = 'malformed' | 'unknown-key' | 'bad-signature' | 'expired' | 'wrong-audience'
export type TicketResult = { ok: true; claims: TicketClaims } | { ok: false; reason: TicketFailure }

function mac(secret: Buffer, body: string): Buffer {
  if (secret.length < MIN_KEY_BYTES) throw new Error('ticket key must be at least 32 bytes')
  return createHmac('sha256', secret).update(`forge-coworker-ticket.${body}`).digest()
}

export function issueTicket(
  subject: TicketSubject,
  aud: TicketAudience,
  keys: TicketKeys,
  now = Date.now(),
  ttlMs = TICKET_TTL_MS,
): string {
  if (ttlMs <= 0 || ttlMs > TICKET_TTL_MS) throw new Error('ticket lifetime out of range')
  const { orgId, userId, projectId, coworkerId, jobId, run } = subject
  const claims = claimsSchema.parse({
    v: 1, aud, jti: randomUUID(), orgId, userId, projectId, coworkerId, jobId, ...(run === undefined ? {} : { run }), iat: now, exp: now + ttlMs,
  })
  const body = `${keys.current.kid}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}`
  return `${body}.${mac(keys.current.secret, body).toString('base64url')}`
}

export function verifyTicket(ticket: unknown, aud: TicketAudience, keys: TicketKeys, now = Date.now()): TicketResult {
  if (typeof ticket !== 'string' || ticket.length > MAX_TICKET_CHARS) return { ok: false, reason: 'malformed' }
  const parts = ticket.split('.')
  if (parts.length !== 3 || parts.some((p) => p.length === 0)) return { ok: false, reason: 'malformed' }
  const [kid, payload, sig] = parts as [string, string, string]
  const key = [keys.current, ...(keys.previous ?? [])].find((k) => k.kid === kid)
  if (!key) return { ok: false, reason: 'unknown-key' }
  const want = Buffer.from(mac(key.secret, `${kid}.${payload}`).toString('base64url'))
  const given = Buffer.from(sig)
  // Compared as text: base64url decoding would ignore stray trailing bits.
  if (given.length !== want.length || !timingSafeEqual(given, want)) return { ok: false, reason: 'bad-signature' }
  let raw: unknown
  try {
    raw = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    return { ok: false, reason: 'malformed' }
  }
  const parsed = claimsSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, reason: 'malformed' }
  const c = parsed.data
  if (c.aud !== aud) return { ok: false, reason: 'wrong-audience' }
  if (now >= c.exp || c.iat > now + CLOCK_SKEW_MS || c.exp - c.iat > TICKET_TTL_MS) return { ok: false, reason: 'expired' }
  return { ok: true, claims: c }
}
