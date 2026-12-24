import { z } from 'zod'

import { askAside } from '@/lib/coworkers/aside'
import { MAX_MESSAGE, say } from '@/lib/coworkers/chat'
import { MAX_PER_MESSAGE } from '@/lib/coworkers/files'
import { asksHowFar, howFar } from '@/lib/coworkers/quick'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** `justAsk`: a question beside the job, which the coworker never sees. `askThem`: the coworker itself shall hear it, also when code could answer. */
export const POST = route(async (c, body, { id = '' }) => {
  const tongue = body.askThem || (body.files ?? []).length > 0 ? null : asksHowFar(body.text)
  if (tongue) {
    const job = await c.desk.job(c.who, id)
    // `still` is only there while it runs. After the end the coworker answers, as before.
    if (job?.still) { const a = await askAside(c.db, c.who, id, body.text, howFar(job, tongue)); return a.ok ? { beside: a.id } : refused(a.why) }
  }
  if (body.justAsk) { const a = await askAside(c.db, c.who, id, body.text); return a.ok ? { beside: a.id } : refused(a.why) }
  const r = await say(c.db, c.who, id, body.text, new Date(), body.files, [], body.heardTo ?? null, body.parts)
  return r.ok ? { reopened: r.reopened } : refused(r.why)
}, z.object({ text: z.string().min(1).max(MAX_MESSAGE), files: z.array(z.string().max(60)).max(MAX_PER_MESSAGE).optional(), askThem: z.boolean().optional(), justAsk: z.boolean().optional(), heardTo: z.number().int().min(0).max(1_000_000).nullable().optional(), parts: z.array(z.strictObject({ from: z.number().int().min(0), to: z.number().int().min(0), how: z.enum(['typed', 'pasted', 'link']) })).max(200).optional() }).strict())
