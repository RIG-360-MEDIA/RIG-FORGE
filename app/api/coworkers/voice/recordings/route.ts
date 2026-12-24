import { addRecording, MAX_RECORDING, recordings } from '@/lib/coworkers/recordings'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** How far each recording is written down. A ready one has a `fileId`, to be sent with a message like any file. */
export const GET = route(async (c) => ({ recordings: await recordings(c.db, c.who) }))

/** A long recording, as plain bytes. It is written down on our own machine and then deleted. */
export const POST = route<Buffer>(async (c, bytes, _params, request) => {
  if (!c.speech) return refused('no-voice', 404)
  let name = 'recording'
  try {
    name = decodeURIComponent((request.headers.get('x-file-name') ?? '').slice(0, 2000)) || name
  } catch { /* an unreadable name: the plain one is used */ }
  const r = await addRecording(c.db, c.who, name, bytes)
  return r.ok ? { id: r.id } : refused(r.why, 422)
}, undefined, MAX_RECORDING)
