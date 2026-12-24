// A stand-in for the chat engine's web service: checks the signature of every
// request with the key of the firm it names, and gives a ticket only back to
// the firm and person it belongs to. No network.
import { createHash, createHmac } from 'node:crypto'

import type { DoorFetch } from '../../../lib/rag/forge-door/client'

export const ENV = {
  FORGE_DOOR: 'on',
  FORGE_DOOR_URL: 'https://door.example/door',
  FORGE_DOOR_FIRMS: JSON.stringify({
    'org-a': { firm: 'firm_one', key: 'key-of-firm-one-for-tests' },
    'org-b': { firm: 'firm_two', key: 'key-of-firm-two-for-tests' },
  }),
}

export const QUESTION = 'What is the minimum setback for a 200 sq m residential plot in Dehradun?'

export function source(more: Record<string, unknown> = {}): Record<string, unknown> {
  return { origin: 'law', piece: 41, paper: 'Building Rules', page: 12, spots: [], dated: '2021-05-01', clause: '4.2', project: '', standing: 'in force', place: 'Dehradun', read_from: 'text', ...more }
}

export function reply(more: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    answer: 7, status: 'answered', language: 'en', text: 'Leave 3 m open in front.', missing: '', warnings: [], note: 'Open the page before you rely on a figure.',
    place: { number: 5, name: 'Dehradun', not_held: '' }, open: [], looked: [], closest: [], seconds: { answered: 2.1 }, held: true,
    parts: [{ text: 'Leave 3 m open in front.', words: 'front set back 3.00 m', unclear: false, source: source(), based_on: [] }],
    ...more,
  }
}

export interface Seen { url: string; path: string; firm: string; headers: Record<string, string>; body: Record<string, unknown>; raw: string }

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

export interface FakeDoor { fetch: DoorFetch; seen: Seen[] }

/** `answers`: what each look says, in order; the last one repeats. `on` overrides one path. */
export function fakeDoor(answers: unknown[] = [{ state: 'done', steps: [], reply: reply() }], on: Record<string, (n: number) => Response | Promise<Response>> = {}): FakeDoor {
  const keys: Record<string, string> = { firm_one: 'key-of-firm-one-for-tests', firm_two: 'key-of-firm-two-for-tests' }
  const tickets = new Map<string, string>()
  const seen: Seen[] = []
  const times: Record<string, number> = {}
  let looks = 0
  const fetchFn: DoorFetch = async (url, init) => {
    const path = new URL(url).pathname.replace(/^\/door/, '')
    const headers = (init?.headers ?? {}) as Record<string, string>
    const raw = String(init?.body ?? '')
    const firm = headers['x-forge-firm'] ?? ''
    const body = JSON.parse(raw) as Record<string, unknown>
    seen.push({ url, path, firm, headers, body, raw })
    times[path] = (times[path] ?? 0) + 1
    if (on[path]) return on[path]!(times[path]!)
    const text = [firm, headers['x-forge-time'], headers['x-forge-once'], path, createHash('sha256').update(raw).digest('hex')].join('\n')
    if (!keys[firm] || createHmac('sha256', keys[firm]!).update(text).digest('hex') !== headers['x-forge-sign']) return json(401, { detail: 'not let in' })
    if (path === '/v1/start') {
      const ticket = `ticket-of-${firm}-number-${tickets.size + 1}`
      tickets.set(ticket, `${firm}:${(body.readers as Array<{ user: string }>)[0]!.user}`)
      return json(202, { ticket })
    }
    if (path === '/v1/look') {
      if (tickets.get(String(body.ticket)) !== `${firm}:${String(body.user)}`) return json(404, { detail: 'no such ticket of yours' })
      return json(200, answers[Math.min(looks++, answers.length - 1)])
    }
    if (path === '/v1/page') return new Response(new Uint8Array([137, 80, 78, 71]), { status: 200, headers: { 'content-type': 'image/png' } })
    if (path === '/v1/picture') return new Response(new Uint8Array([255, 216, 255]), { status: 200, headers: { 'content-type': 'image/jpeg' } })
    if (path === '/v1/mark') return json(200, { kept: true })
    return json(404, { detail: 'not found' })
  }
  return { fetch: fetchFn, seen }
}
