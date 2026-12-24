import { lookInside } from '@/lib/coworkers/file-view'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** The words of a file, for the page. Not ready yet: the worker is taking them out, ask again. */
export const GET = route(async (c, _body, { id = '' }) => (await lookInside(c.db, c.who, id)) ?? refused('files-not-found', 404))
