import { z } from 'zod'

import { dropRecording } from '@/lib/coworkers/recordings'
import { refused, route } from '@/lib/coworkers/web'

export const POST = route(async (c, b) => ((await dropRecording(c.db, c.who, b.id)) ? { ok: true } : refused('not-found', 404)), z.strictObject({ id: z.string().max(60) }))
