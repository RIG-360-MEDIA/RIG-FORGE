import { recordAsk } from '@/lib/coworkers/record-ask'
import { recordFile } from '@/lib/coworkers/record-view'
import { route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** A table to keep. Taking it is itself written into the record. */
export const POST = route(async (c, ask) => {
  const { csv } = await recordFile(c.db, c.who, ask)
  return new Response(csv, {
    headers: { 'content-type': 'application/octet-stream', 'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox; default-src 'none'", 'content-disposition': `attachment; filename="coworkers-record-${new Date().toISOString().slice(0, 10)}.csv"` },
  })
}, recordAsk)
