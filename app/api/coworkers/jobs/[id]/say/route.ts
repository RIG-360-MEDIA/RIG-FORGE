import { z } from 'zod'

import { MAX_MESSAGE, say } from '@/lib/coworkers/chat'
import { MAX_PER_MESSAGE } from '@/lib/coworkers/files'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const POST = route(async (c, body, { id = '' }) => {
  const r = await say(c.db, c.who, id, body.text, new Date(), body.files, [], body.heardTo ?? null)
  return r.ok ? { reopened: r.reopened } : refused(r.why)
}, z.object({ text: z.string().min(1).max(MAX_MESSAGE), files: z.array(z.string().max(60)).max(MAX_PER_MESSAGE).optional(), heardTo: z.number().int().min(0).max(1_000_000).nullable().optional() }).strict())
