import { z } from 'zod'

import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const body = z.object({ setupId: z.string().max(200), name: z.string().max(200), answer: z.unknown(), proof: z.unknown().optional() }).strict()
export const POST = route(async (c, b) => {
  const r = await c.passkeys.finishAdd(c.who, b.setupId, b.name, b.answer, b.proof)
  return r.ok ? { id: r.id } : refused(r.why)
}, body)
