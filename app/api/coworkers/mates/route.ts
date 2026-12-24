import { z } from 'zod'

import { GROUPS, Mates } from '@/lib/coworkers/mates'
import { closedFor, closedTools } from '@/lib/coworkers/rights'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => {
  const closed = closedTools(await c.db.tx((q) => closedFor(q, c.who)))
  // A group of which every tool is closed for this person is not offered.
  return { mine: await new Mates({ db: c.db }).list(c.who), groups: GROUPS.filter((g) => !g.tools.every((t) => closed.has(t.split('.')[0]!))).map(({ id, name }) => ({ id, name })) }
})

const save = z.object({ id: z.string().max(60).nullable(), name: z.string().min(1).max(40), does: z.string().min(1).max(160), instructions: z.string().min(1).max(6000), tools: z.array(z.string().max(20)).max(GROUPS.length), /** The version this was changed from. */ seen: z.number().int().optional() }).strict()
export const POST = route(async (c, b) => {
  const r = await new Mates({ db: c.db }).save(c.who, b, b.id, b.seen ?? null)
  return r.ok ? { id: r.id } : refused(r.why)
}, save)
