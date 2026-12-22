import { MAX_FILE, upload } from '@/lib/coworkers/files'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** One file, as plain bytes. It waits here until the message it belongs to is sent. */
export const POST = route<Buffer>(async (c, bytes, _params, request) => {
  let name = 'file'
  try {
    name = decodeURIComponent((request.headers.get('x-file-name') ?? '').slice(0, 2000)) || name
  } catch { /* an unreadable name: the plain one is used */ }
  const r = await upload(c.db, c.who, name, bytes, new Date(), request.headers.get('x-forget') === 'yes')
  return r.ok ? { id: r.file.id, name: r.file.name, size: r.file.size } : refused(r.why, 422)
}, undefined, MAX_FILE)
