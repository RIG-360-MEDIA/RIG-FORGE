/**
 * A short-lived permission slip for app facts. The app writes it when a signed-in
 * person asks a question, the engine only hands it back. It is signed with a key
 * of the app that the engine does not have, so neither the engine nor the AI can
 * make one or change whose it is.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

import { z } from 'zod'

/** A hard question takes up to six minutes. */
export const GRANT_SECONDS = 10 * 60
const LABEL = 'forge-door facts grant v1'

const GRANT = z.object({
  firm: z.string().min(1),
  org: z.string().min(1),
  /** Everyone who will see the answer; the first one asks. */
  readers: z.array(z.string().min(1)).min(1).max(30),
  /** The fixed questions this message may be answered with. */
  asks: z.array(z.number().int()).max(12),
  /** A chat of one person only; a team chat never is, even with one member. */
  private: z.boolean(),
  until: z.number().int(),
  /** Makes each question's slip its own, so each has its own count of uses. */
  once: z.string().min(1),
})
export type Grant = z.infer<typeof GRANT>

/** The app's own secret. Without it no facts are given out. */
export function grantSecret(env: Record<string, string | undefined> = process.env): string | null {
  const secret = env.JWT_SECRET?.trim()
  return secret && secret.length >= 16 ? createHmac('sha256', secret).update(LABEL).digest('hex') : null
}

const mark = (secret: string, body: string): string => createHmac('sha256', secret).update(body).digest('base64url')

export function makeGrant(secret: string, grant: Omit<Grant, 'until' | 'once'>, now: number = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ ...grant, until: Math.floor(now / 1000) + GRANT_SECONDS, once: randomBytes(9).toString('base64url') })).toString('base64url')
  return `${body}.${mark(secret, body)}`
}

export function readGrant(secret: string, given: string, now: number = Date.now()): Grant | null {
  const [body, sign, ...rest] = given.split('.')
  if (!body || !sign || rest.length > 0) return null
  const right = Buffer.from(mark(secret, body))
  const got = Buffer.from(sign)
  if (right.length !== got.length || !timingSafeEqual(right, got)) return null
  try {
    const grant = GRANT.safeParse(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')))
    return grant.success && grant.data.until > now / 1000 ? grant.data : null
  } catch {
    return null
  }
}
