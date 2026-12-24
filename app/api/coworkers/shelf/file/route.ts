import { MAX_FILE } from '@/lib/coworkers/files'
import { putSkillFile } from '@/lib/coworkers/skill-files'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** One file that stays with a skill, such as an empty form. */
export const POST = route<Buffer>(async (c, bytes, _params, request) => {
  const q = request.nextUrl.searchParams
  const r = await putSkillFile(c.db, c.who, q.get('skill') ?? '', (q.get('name') ?? 'file').slice(0, 200), bytes)
  return r.ok ? { id: r.file.id } : refused(r.why, r.why === 'not-found' ? 404 : 422)
}, undefined, MAX_FILE)
