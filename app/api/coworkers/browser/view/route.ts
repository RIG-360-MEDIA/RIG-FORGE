import { z } from 'zod'

import { browserRoute } from '@/lib/coworkers/browser-web'

export const dynamic = 'force-dynamic'

/** Begins a line to the live picture of one job: to watch, or to take over. Good while the page keeps asking. */
export const POST = browserRoute(z.strictObject({ job: z.string().max(100), mode: z.enum(['watch', 'drive']) }), (v, who, b) => v.begin(who, b.job, b.mode))
