import { z } from 'zod'

import { linkRoute } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** The add-on hands in the code the person typed, and its public key. */
export const POST = linkRoute(
  z.strictObject({ code: z.string().min(1).max(40), kind: z.enum(['chrome', 'windows']), name: z.string().max(200), publicKey: z.string().min(1).max(1000) }),
  async (link, _signed, body) => {
    const p = await link.pair(body)
    return p.ok ? { computerId: p.computerId, commandKey: p.commandKey } : null
  },
)
