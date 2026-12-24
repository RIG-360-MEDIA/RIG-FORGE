import { packSkills } from '@/lib/coworkers/skill-pack'
import { refused, route, saved } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** The person's own skills as one file, to keep or to give to somebody. */
export const GET = route(async (c, _body, _params, request) => {
  const only = request.nextUrl.searchParams.getAll('skill').slice(0, 50)
  const zip = await packSkills(c.db, c.who, only.length > 0 ? only : null, new Date())
  return zip ? saved('skills.zip', zip) : refused('not-found', 404)
})
