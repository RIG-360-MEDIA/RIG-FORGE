/**
 * Locks what belongs to one person: each firm has a key of its own, made from the installation's secret, and whose it is
 * and what it is for is part of the lock. A row that was moved to another person, firm or place does not open.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'

export interface Owner { orgId: string; userId: string }
/** A shorter secret is no secret. Without one nothing may be kept. */
export const canLock = (secret: string): boolean => secret.length >= 16

const keyOf = (secret: string, orgId: string): Buffer => Buffer.from(hkdfSync('sha256', secret, 'forge-coworker-sign-ins', `firm:${orgId}`, 32))
const bound = (w: Owner, what: string): Buffer => Buffer.from(JSON.stringify([w.orgId, w.userId, what]))

export function lockFor(secret: string, w: Owner, what: string, text: string): string {
  if (!canLock(secret)) throw new Error('no lock for keys')
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', keyOf(secret, w.orgId), iv)
  c.setAAD(bound(w, what))
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()])
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${body.toString('base64')}`
}

/** Null: it is not theirs, or it was locked with another secret. */
export function openFor(secret: string, w: Owner, what: string, locked: string | null): string | null {
  const [v, iv, tag, body] = (locked ?? '').split(':')
  if (v !== 'v1' || !iv || !tag || body === undefined || !canLock(secret)) return null
  try {
    const d = createDecipheriv('aes-256-gcm', keyOf(secret, w.orgId), Buffer.from(iv, 'base64'), { authTagLength: 16 })
    d.setAAD(bound(w, what))
    d.setAuthTag(Buffer.from(tag, 'base64'))
    return Buffer.concat([d.update(Buffer.from(body, 'base64')), d.final()]).toString('utf8')
  } catch {
    return null
  }
}
