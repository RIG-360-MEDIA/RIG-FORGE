import { z } from 'zod'

import { confirmationText, FirmLeaves } from '@/lib/coworkers/firm-leaves'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const file = (bytes: Uint8Array, name: string, type: string): Response => new Response(new Uint8Array(bytes), {
  headers: { 'content-type': type, 'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox; default-src 'none'", 'content-disposition': `attachment; filename="${name}"` },
})
/** One of the packed files, or the written confirmation once everything is deleted. Taking one is written down, so it is no link. */
export const POST = route(async (c, b) => {
  const f = new FirmLeaves(c)
  if (b.what === 'part') {
    const p = await f.part(c.who, b.no)
    return p ? file(p.bytes, p.name, 'application/zip') : refused('not-found', 404)
  }
  const done = (await f.show(c.who))?.confirmations[0]
  return done ? file(Buffer.from(confirmationText(done), 'utf8'), 'confirmation-of-deletion.txt', 'text/plain; charset=utf-8') : refused('not-found', 404)
}, z.discriminatedUnion('what', [z.object({ what: z.literal('part'), no: z.number().int().min(1).max(100_000) }).strict(), z.object({ what: z.literal('confirmation') }).strict()]))
