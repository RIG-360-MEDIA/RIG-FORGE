import { z } from 'zod'

import { PARTS } from '@/lib/coworkers/microsoft-parts'
import { microsoftOf } from '@/lib/coworkers/microsoft-web'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Whether this person is signed in to Microsoft, with which account and for what. Never a key. */
export const GET = route(async (c) => microsoftOf(c).view(c.who))

const parts = z.array(z.enum(PARTS)).min(1).max(3)
const body = z.discriminatedUnion('what', [z.object({ what: z.enum(['begin', 'choose']), parts }).strict(), z.object({ what: z.literal('out') }).strict()])
export const POST = route(async (c, b, _params, request) => {
  const m = microsoftOf(c)
  // `route` has checked that this is one of Forge's own addresses.
  const r = b.what === 'out' ? await m.signOut(c.who) : b.what === 'choose' ? await m.choose(c.who, b.parts) : await m.begin(c.who, b.parts, request.headers.get('origin') ?? '')
  return r.ok ? { address: r.address ?? null } : refused(r.why)
}, body)
