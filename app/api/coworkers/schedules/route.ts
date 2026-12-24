import { z } from 'zod'

import { folderSet } from '@/lib/coworkers/folder-eyes'
import { SCHEDULE_FILES } from '@/lib/coworkers/schedule-files'
import { Schedules } from '@/lib/coworkers/schedules'
import { MAX_GOAL } from '@/lib/coworkers/start'
import { extrasSchema, NO_EXTRAS } from '@/lib/coworkers/standing-set'
import { refused, route } from '@/lib/coworkers/web'
import { anyRuleSchema } from '@/lib/coworkers/when'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => ({ schedules: await new Schedules({ db: c.db }).list(c.who) }))

const make = z.object({ kind: z.enum(['job', 'deadlines']), goal: z.string().max(MAX_GOAL * 10), coworkerId: z.string().max(100), modelId: z.string().max(200).nullable().optional(), projectId: z.string().max(60).nullable(), rule: anyRuleSchema, needsComputer: z.boolean(), extras: extrasSchema.optional(), files: z.array(z.string().max(60)).max(SCHEDULE_FILES.many).optional() }).strict()
export const POST = route(async (c, body) => {
  const f = await folderSet(c, body.extras ?? NO_EXTRAS)
  if (!f.ok) return refused(f.why)
  const r = await new Schedules({ db: c.db }).create(c.who, body.extras ? { ...body, extras: f.x } : body)
  return r.ok ? { id: r.id, missing: r.missing } : refused(r.why)
}, make)
