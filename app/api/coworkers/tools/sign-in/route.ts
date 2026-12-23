import { z } from 'zod'

import { SignIns, type SignInResult } from '@/lib/coworkers/sign-in'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** How far each sign-in is. The address in it is for the admin who began: shown in full, opened only by their own click. */
export const GET = route(async (c) => ({ signIns: await new SignIns({ db: c.db }).list(c.who) }))

const id = z.string().max(60)
const body = z.discriminatedUnion('what', [
  z.object({ what: z.enum(['begin', 'out']), id }).strict(),
  z.object({ what: z.literal('number'), id, clientId: z.string().min(1).max(2000), clientSecret: z.string().min(1).max(4000).nullable() }).strict(),
])
export const POST = route(async (c, b, _params, request) => {
  const s = new SignIns({ db: c.db })
  // `route` has checked that this is one of Forge's own addresses.
  const r: SignInResult = b.what === 'number' ? await s.number(c.who, b.id, b) : b.what === 'begin' ? await s.begin(c.who, b.id, request.headers.get('origin') ?? '') : await s.signOut(c.who, b.id)
  return r.ok ? { ok: true } : refused(r.why)
}, body)
