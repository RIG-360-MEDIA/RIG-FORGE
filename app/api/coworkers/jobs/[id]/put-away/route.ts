import { z } from 'zod'

import { putAway } from '@/lib/coworkers/take-back'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** "Stop here" on the card of a job that stopped. */
export const POST = route(async (c, _b, { id = '' }) => ((await putAway(c.db, c.who, id)) ? { ok: true } : refused('no-such-job')), z.object({}).strict())
