import { z } from 'zod'

import { MailStarts } from '@/lib/coworkers/mail-starts'
import { refused, route } from '@/lib/coworkers/web'

export const POST = route(async (c, body) => ((await new MailStarts({ db: c.db }).turn(c.who, body.id, body.on)) ? { ok: true } : refused('not-allowed', 404)), z.object({ id: z.string().max(60), on: z.boolean() }).strict())
