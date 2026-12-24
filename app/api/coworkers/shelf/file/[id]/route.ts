import { skillFileBytes } from '@/lib/coworkers/skill-files'
import { refused, route, saved } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c, _body, { id = '' }, request) => {
  const f = await c.db.tx((q) => skillFileBytes(q, c.who, request.nextUrl.searchParams.get('skill') ?? '', id))
  return f ? saved(f.name, f.bytes) : refused('not-found', 404)
})
