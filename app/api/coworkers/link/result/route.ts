import { z } from 'zod'

import { linkRoute } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const POST = linkRoute(
  z.strictObject({ session: z.string().max(100), commandId: z.string().max(100), status: z.enum(['done', 'failed', 'unsure', 'going']), result: z.unknown() }),
  (link, signed, b) => link.result(signed('result'), b.session, b.commandId, { status: b.status, result: b.result }),
)
