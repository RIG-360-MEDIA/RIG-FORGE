import { z } from 'zod'

import { FirmLeaves } from '@/lib/coworkers/firm-leaves'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const check = z.object({ stepUpId: z.string().max(200), assertion: z.unknown() }).strict()
const body = z.discriminatedUnion('what', [
  z.object({ what: z.literal('begin'), check }).strict(),
  z.object({ what: z.literal('stay') }).strict(),
  z.object({ what: z.literal('delete'), name: z.string().max(300), hash: z.string().max(200), withoutFiles: z.boolean(), check }).strict(),
])

/** Where it stands. Admins only. */
export const GET = route(async (c) => (await new FirmLeaves(c).show(c.who)) ?? refused('not-allowed', 403))
/** `begin`: stop everything and pack it. `stay`: call it off. `delete`: the second yes, with the company's name typed. */
export const POST = route(async (c, b) => {
  const f = new FirmLeaves(c)
  const answer = 'check' in b ? { stepUpId: b.check.stepUpId, assertion: b.check.assertion } : undefined
  const r = b.what === 'begin' ? await f.begin(c.who, answer) : b.what === 'stay' ? await f.callOff(c.who) : await f.confirm(c.who, { name: b.name, hash: b.hash, withoutFiles: b.withoutFiles, check: answer })
  return r.ok ? r : refused(r.why, r.why === 'not-allowed' || r.why === 'only-the-head' ? 403 : 409)
}, body)
