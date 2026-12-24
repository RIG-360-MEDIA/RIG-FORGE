import { Mates } from '@/lib/coworkers/mates'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c, _body, _params, request) => {
  const versions = await new Mates({ db: c.db }).versions(c.who, (request.nextUrl.searchParams.get('id') ?? '').slice(0, 60))
  return versions ? { versions } : refused('no-such-coworker', 404)
})
