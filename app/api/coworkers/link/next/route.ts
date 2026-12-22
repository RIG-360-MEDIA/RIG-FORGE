import { z } from 'zod'

import { linkRoute } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const WAIT_MS = 20_000

export const POST = linkRoute(z.strictObject({ session: z.string().max(100) }), (link, signed, b) => link.next(signed('next'), b.session, WAIT_MS))
