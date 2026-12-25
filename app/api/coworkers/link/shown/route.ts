import { shownSchema } from '@/lib/coworkers/shown'
import { linkRoute } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Steps the person showed on this computer. */
export const POST = linkRoute(shownSchema, (link, signed, b) => link.shown(signed('shown'), b))
