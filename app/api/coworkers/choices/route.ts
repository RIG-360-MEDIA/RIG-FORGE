import { noticesOf } from '@/lib/coworkers/notices'
import { Mates } from '@/lib/coworkers/mates'
import { Notes } from '@/lib/coworkers/notes'
import { watchWorker } from '@/lib/coworkers/overseer'
import { COWORKERS } from '@/lib/coworkers/people'
import { closedFor } from '@/lib/coworkers/rights'
import { speechOn } from '@/lib/coworkers/side-models'
import { route } from '@/lib/coworkers/web'
import { welcomeOf } from '@/lib/coworkers/welcome'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => {
  // What an admin closed for this person is not offered. The gate says no as well.
  const closed = await c.db.tx((q) => closedFor(q, c.who))
  return {
    // The worker cannot say itself that it is away.
    away: (await watchWorker(c.db, new Date())) === 'away',
    coworkers: [...COWORKERS.filter((x) => !closed.includes(`coworker:${x.id}`)), ...(await new Mates({ db: c.db }).list(c.who))].map(({ id, name, does }) => ({ id, name, does })),
    models: await c.desk.models(c.who.orgId),
    projects: await c.desk.projects(c.who),
    isAdmin: await new Notes({ db: c.db }).isAdmin(c.who),
    canHear: c.speech !== null && (await c.db.tx((q) => speechOn(q, c.who.orgId))),
    me: c.who.userId,
    notices: await c.db.tx((q) => noticesOf(q, c.who.orgId, c.who.userId)),
    devices: await c.passkeys.list(c.who),
    welcome: await c.db.tx((q) => welcomeOf(q, c.who, c.canConnect)),
  }
})
