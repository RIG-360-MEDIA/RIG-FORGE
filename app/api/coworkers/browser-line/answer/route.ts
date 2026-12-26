import { z } from 'zod'

import { lineRoute } from '@/lib/coworkers/browser-web'

export const dynamic = 'force-dynamic'

export const POST = lineRoute('line-answer', z.strictObject({ id: z.uuid(), status: z.number().int().min(200).max(599), body: z.string() }), (line, a) => ({ taken: line.answer(a) }))
