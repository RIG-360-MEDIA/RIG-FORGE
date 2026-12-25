import { z } from 'zod'

import { ModelChanges } from '@/lib/coworkers/model-change'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const id = z.string().min(1).max(100)

/** Another model for a talk that is under way, from its next step on. `auto`: Forge chooses. */
export const POST = route(async (c, b) => {
  const r = await new ModelChanges({ db: c.db }).ask(c.who, b.jobId, b.modelId)
  return r.ok ? r : refused(r.why, r.why === 'no-such-job' ? 404 : 409)
}, z.object({ jobId: id, modelId: id }).strict())
