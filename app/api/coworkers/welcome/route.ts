import { z } from 'zod'

import { route } from '@/lib/coworkers/web'
import { putWelcomeAway } from '@/lib/coworkers/welcome'

/** "Not now" on the first visit. */
export const POST = route(async (c) => { await putWelcomeAway(c.db, c.who); return {} }, z.object({}).strict())
