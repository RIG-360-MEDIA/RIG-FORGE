import { z } from 'zod'

import { ModelAdmin, type AdminFailure } from '@/lib/coworkers/model-admin'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const id = z.string().min(1).max(100)
const details = z.object({
  name: z.string().max(200), reads: z.number(), writes: z.number(), rupeesIn: z.number(), rupeesOut: z.number(), free: z.boolean(), work: z.boolean(), paid: z.boolean(),
  roles: z.array(z.string().max(40)).max(30), people: z.array(id).max(500), spareId: id.nullable(),
}).strict()
const body = z.discriminatedUnion('what', [
  z.object({ what: z.literal('look'), service: z.string().max(40), address: z.string().max(300).nullable(), key: z.string().min(1).max(600) }).strict(),
  z.object({ what: z.literal('add'), lookId: id, remote: z.string().min(1).max(200), details }).strict(),
  z.object({ what: z.literal('change'), id, details }).strict(),
  z.object({ what: z.literal('key'), id, key: z.string().min(1).max(600) }).strict(),
  z.object({ what: z.literal('turn'), id, on: z.boolean() }).strict(),
  z.object({ what: z.literal('remove'), id }).strict(),
])
const STATUS: Partial<Record<AdminFailure, number>> = { 'not-allowed': 403, 'not-found': 404, 'no-lock': 503 }

/** Without `look`: the firm's models, for an admin. With it: how far the worker is with asking the service. */
export const GET = route(async (c, _body, _params, request) => {
  const admin = new ModelAdmin({ db: c.db })
  const look = request.nextUrl.searchParams.get('look')
  return (look === null ? await admin.list(c.who) : await admin.lookAt(c.who, look.slice(0, 100))) ?? refused(look === null ? 'not-allowed' : 'not-found', look === null ? 403 : 404)
})
export const POST = route(async (c, b) => {
  const admin = new ModelAdmin({ db: c.db })
  const r = b.what === 'look' ? await admin.look(c.who, b) : b.what === 'add' ? await admin.add(c.who, b) : b.what === 'change' ? await admin.change(c.who, b.id, b.details)
    : b.what === 'key' ? await admin.newKey(c.who, b.id, b.key) : b.what === 'turn' ? await admin.turn(c.who, b.id, b.on) : await admin.remove(c.who, b.id)
  return r.ok ? r : refused(r.why, STATUS[r.why] ?? 409)
}, body)
