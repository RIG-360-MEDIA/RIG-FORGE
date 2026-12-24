import { MAX_FILE } from '@/lib/coworkers/files'
import { putScheduleFile, scheduleFiles } from '@/lib/coworkers/schedule-files'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Files that go with every run of a repeating job. Empty for one that is not this person's. */
export const GET = route(async (c, _body, _params, request) => ({ files: await c.db.tx((q) => scheduleFiles(q, c.who, (request.nextUrl.searchParams.get('id') ?? '').slice(0, 60))) }))

/** One file as plain bytes. `?id=` says for which repeating job, `&name=` what it is called; the same name takes the place of the old one. */
export const POST = route<Buffer>(async (c, bytes, _params, request) => {
  const r = await c.db.tx((q) => putScheduleFile(q, c.who, (request.nextUrl.searchParams.get('id') ?? '').slice(0, 60), (request.nextUrl.searchParams.get('name') ?? 'file').slice(0, 200), bytes, new Date()))
  return r.ok ? { id: r.file.id, name: r.file.name, size: r.file.size } : refused(r.why, r.why === 'not-found' ? 404 : 422)
}, undefined, MAX_FILE)
