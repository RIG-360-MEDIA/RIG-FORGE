import { z } from 'zod'

import { browserRoute } from '@/lib/coworkers/browser-web'

export const dynamic = 'force-dynamic'

/** Is there a page open in this job, and whose hands are on it? */
export const POST = browserRoute(z.strictObject({ job: z.string().max(100) }), (v, who, b) => v.state(who, b.job))
