import { ALSO } from '@/lib/coworkers/approvals'
import { noticesOf } from '@/lib/coworkers/notices'
import { Mates } from '@/lib/coworkers/mates'
import { Notes } from '@/lib/coworkers/notes'
import { COWORKERS } from '@/lib/coworkers/people'
import { route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => ({
  coworkers: [...COWORKERS, ...(await new Mates({ db: c.db }).list(c.who))].map(({ id, name, does }) => ({ id, name, does })),
  models: await c.desk.models(c.who.orgId),
  projects: await c.desk.projects(c.who),
  isAdmin: await new Notes({ db: c.db }).isAdmin(c.who),
  canHear: c.speech !== null,
  canSayDone: ALSO.includes('done-by-person'),
  me: c.who.userId,
  notices: await c.db.tx((q) => noticesOf(q, c.who.orgId, c.who.userId)),
  devices: await c.passkeys.list(c.who),
}))
