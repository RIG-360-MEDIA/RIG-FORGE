/**
 * The engine's signed request for a fact and the app's signed answer. Same
 * scheme as ../sign (services/forge-memory/forge_memory/door/sign.py). A request
 * works once; an answer is tied to the request it answers.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export const FACTS_PATH = '/api/forge-door/facts'
const WINDOW = 90 // seconds a signed request stays good

const sha = (body: string): string => createHash('sha256').update(body, 'utf8').digest('hex')
const hmac = (key: string, lines: string[]): string => createHmac('sha256', key).update(lines.join('\n'), 'utf8').digest('hex')

function same(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)]
  return x.length === y.length && timingSafeEqual(x, y)
}

export interface Signed { firm: string; once: string }

/**
 * Remembers used requests, so a copied one is worth nothing. In the memory of
 * one process: with several app servers a copy could be used once on each, for
 * 90 seconds. It only reads, and only what the grant allows anyway.
 */
export class Gate {
  private readonly seen = new Map<string, number>()

  constructor(private readonly now: () => number = () => Date.now() / 1000) {}

  check(headers: Headers, body: string, keyOf: (firm: string) => string | null): Signed | null {
    const [firm, at, once, given] = ['x-forge-firm', 'x-forge-time', 'x-forge-once', 'x-forge-sign'].map((name) => headers.get(name) ?? '') as [string, string, string, string]
    const key = keyOf(firm)
    const right = same(hmac(key ?? 'no such firm', [firm, at, once, FACTS_PATH, sha(body)]), given)
    const now = this.now()
    if (!key || !right || !/^\d+$/.test(at) || once.length < 16 || Math.abs(now - Number(at)) > WINDOW) return null
    for (const [k, until] of this.seen) if (until <= now) this.seen.delete(k)
    const id = `${firm}:${once}`
    if (this.seen.has(id)) return null
    this.seen.set(id, now + 2 * WINDOW)
    return { firm, once }
  }
}

/** Headers of the answer: the engine checks that it is from the app and belongs to its request. */
export function answerHeaders(key: string, request: Signed, body: string, at: number = Math.floor(Date.now() / 1000)): Record<string, string> {
  return {
    'x-forge-time': String(at),
    'x-forge-sign': hmac(key, ['answer', request.firm, String(at), request.once, sha(body)]),
  }
}
