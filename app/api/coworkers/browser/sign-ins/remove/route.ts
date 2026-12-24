import { z } from 'zod'

import { browserRoute } from '@/lib/coworkers/browser-web'

export const dynamic = 'force-dynamic'

/** Removes one kept sign-in, and closes the browser that may still know it. */
export const POST = browserRoute(z.strictObject({ site: z.string().min(1).max(300) }), (v, who, b) => v.removeSignIn(who, b.site))
