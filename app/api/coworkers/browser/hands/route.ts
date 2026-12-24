import { z } from 'zod'

import { handsEvent } from '@/lib/coworkers/browser-view'
import { browserRoute } from '@/lib/coworkers/browser-web'

export const dynamic = 'force-dynamic'

const ask = z.strictObject({ job: z.string().max(100), line: z.string().max(100), do: z.enum(['take', 'give', 'input']), keep: z.boolean().optional(), keepSignIn: z.boolean().optional(), events: z.array(handsEvent).max(200).optional() })

/** Take over, the person's own mouse and keys, and "carry on". */
export const POST = browserRoute(ask, (v, who, { job, ...b }) => v.hands(who, job, b))
