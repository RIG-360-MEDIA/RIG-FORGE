import { MAX_FILE } from '@/lib/coworkers/files'
import { FOLDER, folderFiles, putInFolder } from '@/lib/coworkers/folder'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** What this person's coworkers keep from job to job. */
export const GET = route(async (c) => ({ files: await c.db.tx((q) => folderFiles(q, c.who)), room: FOLDER.bytes }))

/** One file as plain bytes. `?name=` is what it is called; the same name takes the place of the old one. */
export const POST = route<Buffer>(async (c, bytes, _params, request) => {
  const r = await c.db.tx((q) => putInFolder(q, c.who, { name: (request.nextUrl.searchParams.get('name') ?? 'file').slice(0, 200), bytes, projectId: null }, new Date()))
  return r.ok ? { id: r.file.id, name: r.file.name, size: r.file.size } : refused(r.why, 422)
}, undefined, MAX_FILE)
