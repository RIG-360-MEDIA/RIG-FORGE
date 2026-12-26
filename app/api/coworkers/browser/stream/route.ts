import { z } from 'zod'

import { BrowserDoorError } from '@/lib/coworkers/browser-door'
import { pictureStream } from '@/lib/coworkers/browser-stream'
import { browserRoute } from '@/lib/coworkers/browser-web'

export const dynamic = 'force-dynamic'

/** Each new picture as soon as the page looks different, for about a minute. Then the page asks again. */
export const POST = browserRoute(z.strictObject({ job: z.string().max(100), line: z.string().max(100), since: z.number().int().optional() }), (v, who, b, request) =>
  pictureStream((since, wait) => v.look(who, b.job, b.line, since, wait), b.since, request.signal, { whyOf: (e) => (e instanceof BrowserDoorError ? e.why : 'own-browser-broken') }))
