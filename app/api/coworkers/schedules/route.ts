import { z } from 'zod'

import { errorResponse } from '@/lib/api-helpers'
import { folderSet } from '@/lib/coworkers/folder-eyes'
import { ModelPicker } from '@/lib/coworkers/model-pick'
import { SCHEDULE_FILES } from '@/lib/coworkers/schedule-files'
import { Schedules } from '@/lib/coworkers/schedules'
import { MAX_GOAL } from '@/lib/coworkers/start'
import { extrasSchema, NO_EXTRAS } from '@/lib/coworkers/standing-set'
import { refused, route } from '@/lib/coworkers/web'
import { anyRuleSchema } from '@/lib/coworkers/when'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => ({ schedules: await new Schedules({ db: c.db }).list(c.who) }))

/** `mayCost`: the person saw what a costly run may cost and said yes. */
const make = z.object({ mayCost: z.boolean().optional(), kind: z.enum(['job', 'deadlines']), goal: z.string().max(MAX_GOAL * 10), coworkerId: z.string().max(100), modelId: z.string().max(200).nullable().optional(), projectId: z.string().max(60).nullable(), rule: anyRuleSchema, needsComputer: z.boolean(), extras: extrasSchema.optional(), files: z.array(z.string().max(60)).max(SCHEDULE_FILES.many).optional() }).strict()
export const POST = route(async (c, { mayCost, ...body }) => {
  const cost = mayCost ? null : await new ModelPicker({ db: c.db }).costToAgree(c.who, { coworkerId: body.coworkerId, goal: body.goal, files: (body.files?.length ?? 0) > 0 }, body.modelId)
  if (cost) return errorResponse(`may-cost: ${cost}`, 409)
  const f = await folderSet(c, body.extras ?? NO_EXTRAS)
  if (!f.ok) return refused(f.why)
  const r = await new Schedules({ db: c.db }).create(c.who, body.extras ? { ...body, extras: f.x } : body)
  return r.ok ? { id: r.id, missing: r.missing } : refused(r.why)
}, make)
