import { z } from 'zod'

import { errorResponse } from '@/lib/api-helpers'
import { MAX_VALUE } from '@/lib/coworkers/blanks'
import { MAX_GOAL } from '@/lib/coworkers/start'
import { MAX_PER_MESSAGE } from '@/lib/coworkers/files'
import { switchesFor } from '@/lib/coworkers/switches'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => ({ jobs: await c.desk.jobs(c.who), waiting: await c.desk.waiting(c.who), off: await c.db.tx((q) => switchesFor(q, c.who)) }))

const start = z.object({ goal: z.string().min(1).max(MAX_GOAL * 10), coworkerId: z.string().max(100), modelId: z.string().max(200).nullable().optional(), projectId: z.string().max(60).nullable().optional(), skillId: z.string().max(60).nullable().optional(), blanks: z.record(z.string().max(60), z.string().max(MAX_VALUE)).optional(), shownId: z.string().max(60).nullable().optional(), files: z.array(z.string().max(60)).max(MAX_PER_MESSAGE).optional(), planFirst: z.boolean().optional(), parts: z.array(z.strictObject({ from: z.number().int().min(0), to: z.number().int().min(0), how: z.enum(['typed', 'pasted', 'link']) })).max(200).optional(), strongModelId: z.string().max(200).nullable().optional() }).strict()
export const POST = route(async (c, body) => {
  const r = await c.desk.start(c.who, body)
  return r.ok ? { id: r.id } : 'which' in r && r.which ? errorResponse(`${r.why}: ${r.which.join(' · ')}`, 409) : refused(r.why)
}, start)
