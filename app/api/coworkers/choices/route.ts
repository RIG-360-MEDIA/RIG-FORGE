import { noticesOf } from '@/lib/coworkers/notices'
import { Mates } from '@/lib/coworkers/mates'
import { Notes } from '@/lib/coworkers/notes'
import { COWORKERS } from '@/lib/coworkers/people'
import { route } from '@/lib/coworkers/web'
import { welcomeOf } from '@/lib/coworkers/welcome'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => ({
  coworkers: [...COWORKERS, ...(await new Mates({ db: c.db }).list(c.who))].map(({ id, name, does }) => ({ id, name, does })),
  models: await c.desk.models(c.who.orgId),
  projects: await c.desk.projects(c.who),
  isAdmin: await new Notes({ db: c.db }).isAdmin(c.who),
  canHear: c.speech !== null,
  me: c.who.userId,
  notices: await c.db.tx((q) => noticesOf(q, c.who.orgId, c.who.userId)),
  devices: await c.passkeys.list(c.who),
  welcome: await c.db.tx((q) => welcomeOf(q, c.who, c.canConnect)),
}))
