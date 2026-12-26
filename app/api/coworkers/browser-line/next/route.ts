import { z } from 'zod'

import { lineRoute } from '@/lib/coworkers/browser-web'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const WAIT_MS = 20_000

export const POST = lineRoute('line-next', z.strictObject({}), async (line, _body, signal) => ({ asks: await line.next(WAIT_MS, signal) }))
