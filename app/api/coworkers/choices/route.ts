import { COWORKERS } from '@/lib/coworkers/people'
import { route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => ({
  coworkers: COWORKERS.map(({ id, name, does }) => ({ id, name, does })),
  models: await c.desk.models(c.who.orgId),
  projects: await c.desk.projects(c.who),
  devices: await c.passkeys.list(c.who),
}))
