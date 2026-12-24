import { z } from 'zod'

import { Alerts } from '@/lib/coworkers/alerts'
import { Problems } from '@/lib/coworkers/problem'
import { RigAccess } from '@/lib/coworkers/rig-access'
import { onRigList, rigView } from '@/lib/coworkers/rig-view'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const id = z.string().min(1).max(100)
const body = z.discriminatedUnion('what', [
  z.object({ what: z.literal('look'), id }).strict(),
  z.object({ what: z.literal('answer'), id, reply: z.string().max(2000), close: z.boolean() }).strict(),
  z.object({ what: z.literal('tell'), userId: id }).strict(),
])

/** How it goes in every firm, in numbers. Only for the people on RIG's list; for all others this address is not there. */
export const GET = route(async (c) => {
  if (!c.rig) return refused('Not found', 404)
  const alerts = await new Alerts({ db: c.db }).showRig(c.who)
  // Only someone who may see this page is told about it.
  return { ...(await rigView(c.db, c.orgs)), reports: await new Problems({ db: c.db }).forRig(), told: { ...alerts, people: alerts.people.filter((p) => onRigList(c.rigPeople, { orgId: c.who.orgId, userId: p.id })) } }
})
/** `look`: a job that a firm lets RIG see. `answer`: to a problem somebody sent. `tell`: who hears when Forge itself fails. */
export const POST = route(async (c, b) => {
  if (!c.rig) return refused('Not found', 404)
  if (b.what === 'look') return (await new RigAccess({ db: c.db }).look(b.id)) ?? refused('not-found', 404)
  if (b.what === 'answer') return (await new Problems({ db: c.db }).answer(b.id, b)) ? {} : refused('not-found', 404)
  if (!onRigList(c.rigPeople, { orgId: c.who.orgId, userId: b.userId })) return refused('not-found', 404)
  const r = await new Alerts({ db: c.db }).name(c.who, b.userId, true)
  return r.ok ? {} : refused(r.why, 404)
}, body)
