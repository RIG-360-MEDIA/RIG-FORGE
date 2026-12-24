import { bringIn } from '@/lib/coworkers/skill-pack'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Skills from a file. None of them is used before the person has read and accepted it. */
export const POST = route<Buffer>(async (c, bytes, _params, request) => {
  const r = await bringIn(c.db, c.who, [{ name: (request.nextUrl.searchParams.get('name') ?? 'skills.zip').slice(0, 200), bytes }], new Date())
  return r.ok ? { skills: r.skills } : refused(r.why, 422)
}, undefined, 10 * 1024 * 1024)
