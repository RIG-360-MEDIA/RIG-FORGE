import { z } from 'zod'

import { Skills } from '@/lib/coworkers/skills'
import { refused, route } from '@/lib/coworkers/web'

const change = z.object({ id: z.string().max(60), what: z.enum(['keep', 'drop', 'undo', 'remove']), seen: z.string().max(8000) }).strict()
export const POST = route(async (c, { id, what, seen }) => {
  const { own } = new Skills({ db: c.db })
  if (what === 'undo') return (await own.undo(c.who, id)) ? { ok: true } : refused('nothing-to-undo')
  if (what === 'remove') return (await own.remove(c.who, id)) ? { ok: true } : refused('not-allowed', 404)
  const r = await own.answer(c.who, id, what === 'keep', seen)
  return r.ok ? { ok: true } : refused(r.why === 'not-found' ? 'content-changed' : r.why)
}, change)
