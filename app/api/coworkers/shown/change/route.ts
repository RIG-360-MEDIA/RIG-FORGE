import { z } from 'zod'

import { MAX_STEPS, Shown } from '@/lib/coworkers/shown'
import { refused, route } from '@/lib/coworkers/web'

const change = z.discriminatedUnion('what', [
  z.object({ what: z.literal('remove'), id: z.string().max(60) }).strict(),
  z.object({ what: z.literal('cut'), id: z.string().max(60), keep: z.array(z.number().int().min(0).max(MAX_STEPS)).max(MAX_STEPS), seen: z.number().int() }).strict(),
])
export const POST = route(async (c, b) => {
  const s = new Shown({ db: c.db })
  return (b.what === 'remove' ? await s.remove(c.who, b.id) : await s.cut(c.who, b.id, b.keep, b.seen)) ? { ok: true } : refused('content-changed')
}, change)
