import { z } from 'zod'

import { stopAllMine } from '@/lib/coworkers/switches'
import { route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Only ever the person's own jobs. */
export const POST = route(async (c) => ({ stopped: await stopAllMine(c.db, c.who) }), z.object({}).strict())
