import { z } from 'zod'

import { bookView, books, dropBook, putBookAway, useBook } from '@/lib/coworkers/library'
import { goOnReading, learnDocument } from '@/lib/coworkers/library-learn'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Documents coworkers learned. `?id=`: one with what stands in each chapter. */
export const GET = route(async (c, _body, _params, request) => c.db.tx(async (q) => {
  const id = request.nextUrl.searchParams.get('id')
  return id === null ? { books: await books(q, c.who) } : (await bookView(q, c.who, id)) ?? refused('not-found', 404)
}))

const id = z.string().min(1).max(100)
const body = z.discriminatedUnion('what', [
  z.object({ what: z.literal('learn'), fileId: id, name: z.string().trim().min(1).max(200), useWhen: z.string().trim().min(1).max(500), scope: z.enum(['me', 'firm']), modelId: z.string().min(1).max(200) }).strict(),
  z.object({ what: z.enum(['use', 'off', 'remove', 'go-on']), id }).strict(),
])
export const POST = route(async (c, b) => c.db.tx(async (q) => {
  const now = new Date()
  if (b.what === 'learn') { const r = await learnDocument(q, c.who, b, now); return r.ok ? { id: r.id } : refused(r.why) }
  const act = { use: useBook, off: putBookAway, remove: dropBook, 'go-on': goOnReading }[b.what]
  return (await act(q, c.who, b.id, now)) ? { ok: true } : refused('not-allowed', 404)
}), body)
