import { z } from 'zod'

import { askReport, jobReport, takeReport } from '@/lib/coworkers/job-report'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** The report of one job, for the page. */
export const GET = route(async (c, _body, params) => (await jobReport(c.db, c.who, params.id ?? '')) ?? refused('not-found', 404))
/** `ask`: make a Word file of it. `take`: the file, or how far it is. */
export const POST = route(async (c, b, params) => {
  const id = params.id ?? ''
  if (b.what === 'ask') return (await askReport(c.db, c.who, id)) ? { ok: true } : refused('not-found', 404)
  const r = await takeReport(c.db, c.who, id)
  if (r.state !== 'ready') return { state: r.state }
  return new Response(new Uint8Array(r.bytes), {
    headers: { 'content-type': 'application/octet-stream', 'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox; default-src 'none'", 'content-disposition': 'attachment; filename="report-of-a-job.docx"' },
  })
}, z.object({ what: z.enum(['ask', 'take']) }).strict())
