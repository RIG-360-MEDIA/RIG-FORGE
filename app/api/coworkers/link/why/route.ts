import { z } from 'zod'

import { hear, speechFrom } from '@/lib/coworkers/speech'
import { linkRoute } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const phrase = z.strictObject({ sound: z.string().min(1).max(900_000).regex(/^[A-Za-z0-9+/]+=*$/) })

/** One phrase the person said while showing something, as text. The sound is not kept, and neither is the text here. */
export const POST = linkRoute(phrase, async (link, signed, b) => {
  if (!(await link.known(signed('why')))) return null
  const place = speechFrom(process.env)
  const r = place ? await hear(place, Buffer.from(b.sound, 'base64')) : null
  return { text: r?.ok ? r.text : null }
})
