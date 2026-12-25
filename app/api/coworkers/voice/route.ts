import { hear, MAX_SOUND } from '@/lib/coworkers/speech'
import { speechOn } from '@/lib/coworkers/side-models'
import { spokenNames } from '@/lib/coworkers/voice-store'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** The person's own voice becomes text for their message box. The sound is not kept. */
export const POST = route<Buffer>(async (c, sound, _params, request) => {
  if (!c.speech || !(await c.db.tx((q) => speechOn(q, c.who.orgId)))) return refused('no-voice', 404)
  const r = await hear(c.speech, sound, request.signal, await spokenNames(c.db, c.who))
  return r.ok ? { text: r.text } : refused(r.why, 422)
}, undefined, MAX_SOUND)
