import { z } from 'zod'

import { editCard } from '@/lib/coworkers/edit-card'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** The person's own words on a card. It is no yes: the new card, with its new fingerprint, still needs one. */
export const POST = route(async (c, b) => {
  const r = await editCard(c.db, c.who, { id: b.id, hash: b.hash }, b.changes)
  return r.ok ? { id: r.id, hash: r.hash } : refused(r.why)
}, z.object({ id: z.string().max(200), hash: z.string().max(200), changes: z.record(z.string().max(40), z.string().max(60_000)).refine((c) => Object.keys(c).length <= 5) }).strict())
