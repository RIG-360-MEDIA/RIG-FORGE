import { z } from 'zod'

import { Programs } from '@/lib/coworkers/programs'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const body = z.discriminatedUnion('what', [
  z.object({ what: z.literal('add'), name: z.string().min(1).max(60), path: z.string().min(1).max(260), signer: z.string().min(1).max(120), drawn: z.boolean() }).strict(),
  z.object({ what: z.literal('remove'), id: z.string().min(1).max(40) }).strict(),
])

/** Windows programs coworkers may use. Everyone may read the list; an admin changes it, and each person ticks on their PC. */
export const GET = route(async (c) => new Programs({ db: c.db }).list(c.who))
export const POST = route(async (c, b) => {
  const programs = new Programs({ db: c.db })
  const r = b.what === 'add' ? await programs.add(c.who, b) : await programs.remove(c.who, b.id)
  return r.ok ? r : refused(r.why)
}, body)
