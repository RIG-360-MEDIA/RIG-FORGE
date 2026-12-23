import { z } from 'zod'

import { bellSeniors } from '@/lib/coworkers/notify'
import { askUndo } from '@/lib/coworkers/undo'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const WHY = { 'not-found': 'cannot-undo', 'nothing-to-undo': 'cannot-undo', 'already-undone': 'already-undone', 'too-old': 'undo-too-old' } as const

/** Puts the change back on a card. Nothing happens before the person says yes to that card. */
export const POST = route(async (c, body) => {
  const r = await askUndo(c.db, c.who, body.id, new Date(), bellSeniors)
  return r.ok ? { id: r.id } : refused(WHY[r.why])
}, z.object({ id: z.string().max(60) }).strict())
