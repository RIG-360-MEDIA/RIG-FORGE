import { z } from 'zod'

import { Mates } from '@/lib/coworkers/mates'
import { refused, route } from '@/lib/coworkers/web'

/** Puts an older text and tool list back. `seen` is the version on the person's screen. */
export const POST = route(async (c, b) => {
  const r = await new Mates({ db: c.db }).putBack(c.who, b.id, b.no, b.seen)
  return r.ok ? { ok: true } : refused(r.why)
}, z.object({ id: z.string().max(60), no: z.number().int().min(1).max(1_000_000), seen: z.number().int().min(1).max(1_000_000) }).strict())
