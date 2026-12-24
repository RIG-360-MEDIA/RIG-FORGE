import { z } from 'zod'

import { ModelChoices } from '@/lib/coworkers/model-choice'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const id = z.string().min(1).max(100)

/** The usual models: a person's own, for one coworker or for all, and the admin's for the firm. */
export const GET = route(async (c) => { const m = new ModelChoices({ db: c.db }); return { choices: await m.list(c.who), models: await m.open(c.who) } })
export const POST = route(async (c, b) => {
  const r = await new ModelChoices({ db: c.db }).set(c.who, b)
  return r.ok ? r : refused(r.why, r.why === 'not-allowed' ? 403 : 409)
}, z.object({ coworkerId: id.nullable(), forAll: z.boolean(), modelId: id.nullable() }).strict())
