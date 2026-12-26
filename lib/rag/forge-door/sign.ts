/**
 * Signs a request to the door, exactly as services/forge-memory/forge_memory/
 * door/sign.py does. `path` is the door's own path ("/v1/start"), never the
 * prefix it is reached through.
 */
import { createHash, createHmac, randomBytes } from 'node:crypto'

export type SignedHeaders = Record<'x-forge-firm' | 'x-forge-time' | 'x-forge-once' | 'x-forge-sign', string>

export function signedHeaders(key: string, firm: string, path: string, body: string, fixed: { at?: number; once?: string } = {}): SignedHeaders {
  const at = String(fixed.at ?? Math.floor(Date.now() / 1000))
  const once = fixed.once ?? randomBytes(16).toString('hex')
  const text = [firm, at, once, path, createHash('sha256').update(body, 'utf8').digest('hex')].join('\n')
  return {
    'x-forge-firm': firm,
    'x-forge-time': at,
    'x-forge-once': once,
    'x-forge-sign': createHmac('sha256', key).update(text, 'utf8').digest('hex'),
  }
}
