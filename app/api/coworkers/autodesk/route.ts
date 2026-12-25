import { z } from 'zod'

import { AutodeskSignIns, type AutodeskResult } from '@/lib/coworkers/autodesk-sign-in'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Is Autodesk set up, turned on, and connected for this person? Never anything of a key. */
export const GET = route(async (c) => new AutodeskSignIns({ db: c.db, clientId: c.autodeskId }).look(c.who))

const body = z.discriminatedUnion('what', [
  z.object({ what: z.literal('begin'), comments: z.boolean() }).strict(),
  z.object({ what: z.literal('out') }).strict(),
  z.object({ what: z.literal('turn'), on: z.boolean() }).strict(),
])
export const POST = route(async (c, b, _params, request) => {
  const s = new AutodeskSignIns({ db: c.db, clientId: c.autodeskId })
  // `route` has checked that this is one of Forge's own addresses.
  const r: AutodeskResult = b.what === 'begin' ? await s.begin(c.who, { comments: b.comments }, request.headers.get('origin') ?? '') : b.what === 'out' ? await s.signOut(c.who) : await s.turn(c.who, b.on)
  return r.ok ? { ok: true, address: r.address ?? null } : refused(r.why, r.why === 'not-allowed' ? 403 : 409)
}, body)
