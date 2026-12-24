import { z } from 'zod'

import { errorResponse } from '@/lib/api-helpers'
import { MAX_VALUE } from '@/lib/coworkers/blanks'
import { MAX_GOAL } from '@/lib/coworkers/start'
import { MAX_PER_MESSAGE } from '@/lib/coworkers/files'
import { ModelPicker } from '@/lib/coworkers/model-pick'
import { switchesFor } from '@/lib/coworkers/switches'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => ({ jobs: await c.desk.jobs(c.who), waiting: await c.desk.waiting(c.who), off: await c.db.tx((q) => switchesFor(q, c.who)) }))

/** `mayCost`: the person saw what a costly job may cost and said yes. */
const start = z.object({ mayCost: z.boolean().optional(), goal: z.string().min(1).max(MAX_GOAL * 10), coworkerId: z.string().max(100), modelId: z.string().max(200).nullable().optional(), projectId: z.string().max(60).nullable().optional(), skillId: z.string().max(60).nullable().optional(), blanks: z.record(z.string().max(60), z.string().max(MAX_VALUE)).optional(), shownId: z.string().max(60).nullable().optional(), files: z.array(z.string().max(60)).max(MAX_PER_MESSAGE).optional(), planFirst: z.boolean().optional(), parts: z.array(z.strictObject({ from: z.number().int().min(0), to: z.number().int().min(0), how: z.enum(['typed', 'pasted', 'link']) })).max(200).optional(), strongModelId: z.string().max(200).nullable().optional() }).strict()
export const POST = route(async (c, { mayCost, ...body }) => {
  const cost = mayCost ? null : await new ModelPicker({ db: c.db }).costToAgree(c.who, { coworkerId: body.coworkerId, goal: body.goal, files: (body.files?.length ?? 0) > 0, ...(body.skillId ? { skillId: body.skillId } : {}) }, body.modelId)
  if (cost) return errorResponse(`may-cost: ${cost}`, 409)
  const r = await c.desk.start(c.who, body)
  return r.ok ? { id: r.id } : 'which' in r && r.which ? errorResponse(`${r.why}: ${r.which.join(' · ')}`, 409) : refused(r.why)
}, start)
