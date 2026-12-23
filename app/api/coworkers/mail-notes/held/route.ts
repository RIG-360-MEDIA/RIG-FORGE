import { z } from 'zod'

import { putAnswerAway } from '@/lib/coworkers/mail-notes'
import { refused, route } from '@/lib/coworkers/web'

/** Somebody else answered a note. It can only be put away: their words never become the person's. */
export const POST = route(async (c, body) => ((await c.db.tx((q) => putAnswerAway(q, c.who, body.mailId))) ? { ok: true } : refused('not-allowed', 404)), z.object({ mailId: z.string().max(200) }).strict())
