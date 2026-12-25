import { z } from 'zod'

import { FirmChecks } from '@/lib/coworkers/firm-checks'
import { LEVELS, THING_KINDS } from '@/lib/coworkers/look-over-words'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const id = z.string().min(1).max(60)
const body = z.discriminatedUnion('what', [
  z.object({ what: z.literal('add'), check: z.object({ name: z.string().min(1).max(80), kinds: z.array(z.enum(THING_KINDS)).min(1).max(5), onlyFor: z.string().max(120).nullable(), level: z.enum(LEVELS), text: z.string().min(1).max(600), projectId: id.nullable().optional(), clientId: id.nullable().optional() }).strict() }).strict(),
  z.object({ what: z.literal('accept'), id, hash: z.string().min(1).max(100) }).strict(),
  z.object({ what: z.literal('end'), id }).strict(),
])

/** The firm's own checks of finished work. Everyone may read them and put one forward; an admin turns it on. */
export const GET = route(async (c) => new FirmChecks({ db: c.db }).list(c.who))
export const POST = route(async (c, b) => {
  const checks = new FirmChecks({ db: c.db })
  const r = b.what === 'add' ? await checks.add(c.who, b.check) : b.what === 'accept' ? await checks.accept(c.who, b.id, b.hash) : await checks.end(c.who, b.id)
  return r.ok ? r : refused(r.why)
}, body)
