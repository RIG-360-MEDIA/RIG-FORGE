import { z } from 'zod'

import { Recipes } from '@/lib/coworkers/browser-recipes'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Ready steps for websites: what a coworker suggests, and what the person kept. */
export const GET = route(async (c) => ({ recipes: await new Recipes({ db: c.db }).list({ orgId: c.who.orgId, userId: c.who.userId }) }))

/** The person keeps a suggestion, or removes a recipe. Nothing runs before it is kept. */
export const POST = route(async (c, b) => ((await new Recipes({ db: c.db }).decide({ orgId: c.who.orgId, userId: c.who.userId }, b.id, b.keep)) ? { id: b.id, kept: b.keep } : refused('not-found', 404)), z.strictObject({ id: z.string().max(100), keep: z.boolean() }))
