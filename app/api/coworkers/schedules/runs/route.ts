import { runsOf } from '@/lib/coworkers/schedule-runs'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** The runs of one repeating job, newest first, thirty at a time. `?id=`, and `&before=` for older ones. */
export const GET = route(async (c, _body, _params, request) => {
  const p = request.nextUrl.searchParams
  return (await c.db.tx((q) => runsOf(q, c.who, (p.get('id') ?? '').slice(0, 60), p.get('before')?.slice(0, 60) ?? null, new Date()))) ?? refused('not-found', 404)
})
