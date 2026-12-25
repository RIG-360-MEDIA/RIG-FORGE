import { z } from 'zod'

import { ModelChecks } from '@/lib/coworkers/model-checks'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** The models of this firm with their last check. Empty for anyone who is not an admin. */
export const GET = route(async (c) => ({ models: await new ModelChecks({ db: c.db }).list(c.who) }))
/** "Check this model": the worker asks it four small things. No setting is changed. */
export const POST = route(async (c, b) => { const r = await new ModelChecks({ db: c.db }).ask(c.who, b.id); return r.ok ? { ok: true } : refused(r.why) }, z.object({ id: z.string().min(1).max(100) }).strict())
