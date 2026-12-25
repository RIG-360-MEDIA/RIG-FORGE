import { z } from 'zod'

import { ALONG, ALONG_WORDS, Problems, WORDS_MAX } from '@/lib/coworkers/problem'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const ask = { jobId: z.string().min(1).max(100), along: z.array(z.enum(ALONG)).max(ALONG.length), words: z.string().max(WORDS_MAX) }
const body = z.discriminatedUnion('what', [z.object({ what: z.literal('look'), ...ask }).strict(), z.object({ what: z.literal('send'), ...ask, hash: z.string().max(200) }).strict()])

/** What this person told RIG before, with the answers. */
export const GET = route(async (c, _b, _p, request) => ({ choices: ALONG.map((id) => ({ id, name: ALONG_WORDS[id] })), mine: await new Problems({ db: c.db }).mine(c.who, request.nextUrl.searchParams.get('job')) }))
/** `look`: exactly what would be sent. `send`: that, and nothing else. */
export const POST = route(async (c, b) => {
  const p = new Problems({ db: c.db })
  if (b.what === 'look') return (await p.prepare(c.who, b.jobId, b)) ?? refused('not-found', 404)
  const r = await p.send(c.who, b.jobId, b)
  return r.ok ? r : refused(r.why, r.why === 'not-found' ? 404 : r.why === 'too-many-today' ? 429 : 409)
}, body)
