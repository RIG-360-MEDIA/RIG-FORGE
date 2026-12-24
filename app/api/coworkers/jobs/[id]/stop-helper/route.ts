import { z } from 'zod'

import { stopHelper } from '@/lib/coworkers/team-view'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const POST = route(async (c, b, { id = '' }) => ((await stopHelper(c.db, c.who, id, b.helper)) ? { stopped: true } : refused('not-running')), z.object({ helper: z.string().min(1).max(200) }).strict())
