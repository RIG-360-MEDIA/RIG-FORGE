import { z } from 'zod'

import { MAX_SKILL, MAX_TOPIC, MAX_WHEN } from '@/lib/coworkers/sizes'
import { MAX_SAYS, Skills } from '@/lib/coworkers/skills'
import { BUILT_IN } from '@/lib/coworkers/skills-list'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => {
  const { own } = new Skills({ db: c.db })
  return { forge: BUILT_IN.map(({ id, name, useWhen, coworker, steps }) => ({ id, name, useWhen, coworker, steps })), own: await own.list(c.who), isAdmin: await own.isAdmin(c.who) }
})

const write = z.object({ scope: z.enum(['me', 'firm']), name: z.string().min(1).max(MAX_TOPIC), useWhen: z.string().min(1).max(MAX_WHEN), steps: z.string().min(1).max(MAX_SKILL), says: z.array(z.string().max(200)).max(MAX_SAYS).optional(), why: z.string().max(300).nullable().optional() }).strict()
export const POST = route(async (c, body) => {
  const r = await new Skills({ db: c.db }).write(c.who, body)
  return r.ok ? { id: r.id, status: r.status } : refused(r.why)
}, write)
