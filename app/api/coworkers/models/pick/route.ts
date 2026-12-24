import { z } from 'zod'

import { ModelPicker } from '@/lib/coworkers/model-pick'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const id = z.string().min(1).max(100)
const body = z.object({ coworkerId: id.optional(), jobId: id.optional(), goal: z.string().max(8000).optional(), files: z.boolean().optional(), skillId: id.optional() }).strict()

/** What the picker shows. It changes nothing; it is sent as a POST because what was typed so far must not stand in an address. */
export const POST = route(async (c, b) => (await new ModelPicker({ db: c.db }).view(c.who, b)) ?? refused('not-found', 404), body)
