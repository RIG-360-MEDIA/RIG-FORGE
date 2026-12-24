import { z } from 'zod'

import { linkRoute } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** The person's open jobs, so that they can pick in the add-on's window which one gets the page they offer. */
export const POST = linkRoute(z.strictObject({}), async (link, signed) => link.jobs(signed('jobs')))
