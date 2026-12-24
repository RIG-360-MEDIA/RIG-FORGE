import { z } from 'zod'

import { isAdmin } from '@/lib/coworkers/staff'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** For somebody who lost their device: an admin of the same firm takes all of that person's devices off. Never one's own. */
export const POST = route(async (c, b) => {
  const [admin, one] = await c.db.tx(async (q) => [await isAdmin(q, c.who), await q(`SELECT 1 AS x FROM "User" WHERE "organizationId" = $1 AND "id" = $2`, c.who.orgId, b.userId)] as const)
  if (!admin) return refused('not-allowed', 403)
  if (one.length === 0) return refused('not-found', 404)
  if (b.userId === c.who.userId) return refused('not-your-own')
  return { removed: await c.passkeys.removeAll({ orgId: c.who.orgId, userId: b.userId }, c.who.userId) }
}, z.object({ userId: z.string().max(60) }).strict())
