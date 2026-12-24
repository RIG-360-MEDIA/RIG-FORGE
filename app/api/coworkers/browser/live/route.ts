import { z } from 'zod'

import { browserRoute } from '@/lib/coworkers/browser-web'

export const dynamic = 'force-dynamic'

/** The picture of now. With the number of the last one, an unchanged picture is not sent again. */
export const POST = browserRoute(z.strictObject({ job: z.string().max(100), line: z.string().max(100), since: z.number().int().optional() }), (v, who, b) => v.look(who, b.job, b.line, b.since))
