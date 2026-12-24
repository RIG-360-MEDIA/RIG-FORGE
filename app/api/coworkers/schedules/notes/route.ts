import { z } from 'zod'

import { notesOf, writeNotes } from '@/lib/coworkers/standing'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** What a repeating job keeps for its next run. The person may read and correct it. */
export const GET = route(async (c, _body, _params, request) => (await c.db.tx((q) => notesOf(q, c.who, request.nextUrl.searchParams.get('id') ?? ''))) ?? refused('not-found', 404))

export const POST = route(async (c, b) => {
  const r = await c.db.tx((q) => writeNotes(q, c.who, b.id, b.text, b.seenNo, new Date()))
  return r === 'saved' ? { ok: true } : refused(r, r === 'not-found' ? 404 : 409)
}, z.object({ id: z.string().max(60), text: z.string().max(4000), seenNo: z.int().min(0) }).strict())
