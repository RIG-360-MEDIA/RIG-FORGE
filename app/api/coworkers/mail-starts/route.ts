import { z } from 'zod'

import { MailStarts } from '@/lib/coworkers/mail-starts'
import { MAX_GOAL } from '@/lib/coworkers/start'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => { const m = new MailStarts({ db: c.db }); return { starts: await m.list(c.who), held: await m.held(c.who) } })

const make = z.object({ from: z.string().max(254), words: z.string().max(200).nullable(), goal: z.string().max(MAX_GOAL), coworkerId: z.string().max(100), modelId: z.string().max(200), projectId: z.string().max(60).nullable() }).strict()
export const POST = route(async (c, body) => {
  const r = await new MailStarts({ db: c.db }).create(c.who, body)
  return r.ok ? { id: r.id } : refused(r.why)
}, make)
