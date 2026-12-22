import { z } from 'zod'

import { linkRoute } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const POST = linkRoute(z.strictObject({}), (link, signed) => link.hello(signed('hello')))
