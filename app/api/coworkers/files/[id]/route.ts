import { download } from '@/lib/coworkers/files'
import { refused, route, saved } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c, _body, { id = '' }) => {
  const f = await c.db.tx((q) => download(q, c.who, id))
  return f ? saved(f.name, f.bytes) : refused('Not found', 404)
})
