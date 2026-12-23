import { usageOf } from '@/lib/coworkers/usage'
import { route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => usageOf(c.db, c.who))
