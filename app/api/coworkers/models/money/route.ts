import { z } from 'zod'

import { MoneyPage, type MoneyFailure } from '@/lib/coworkers/money-page'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const id = z.string().min(1).max(100)
const rupees = z.number().min(0).max(10_000_000).nullable()
const body = z.discriminatedUnion('what', [
  z.object({ what: z.literal('limit'), scope: z.enum(['firm', 'user', 'job']), person: id.nullable(), rupees }).strict(),
  z.object({ what: z.literal('ask'), jobId: id, words: z.string().max(500) }).strict(),
  z.object({ what: z.literal('answer'), id, rupees }).strict(),
])
const STATUS: Partial<Record<MoneyFailure, number>> = { 'not-allowed': 403, 'not-found': 404 }

/** The person's own money, and for an admin the firm's with who asks for more. */
export const GET = route(async (c) => { const m = new MoneyPage({ db: c.db }); return { mine: await m.mine(c.who), firm: await m.firm(c.who) } })
export const POST = route(async (c, b) => {
  const m = new MoneyPage({ db: c.db })
  const r = b.what === 'limit' ? await m.set(c.who, b) : b.what === 'ask' ? await m.askMore(c.who, b.jobId, b.words) : await m.answer(c.who, b.id, b.rupees)
  return r.ok ? r : refused(r.why, STATUS[r.why] ?? 409)
}, body)
