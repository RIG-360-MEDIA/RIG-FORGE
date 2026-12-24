import { z } from 'zod'

import { pressedOffers as offers } from '@/lib/coworkers/offer-task'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const KINDS = ['work', 'goal-met', 'skill', 'skill-change', 'skill-keep', 'skill-unused', 'wording', 'book', 'repeat', 'own-word'] as const

/** Cards Forge puts before this person, and the kinds that went quiet. */
export const GET = route(async (c) => ({ offers: await offers(c.db).list(c.who), quiet: await offers(c.db).quiet(c.who) }))

const id = z.string().min(1).max(100)
const answer = z.discriminatedUnion('what', [
  z.object({ what: z.literal('yes'), id, how: z.enum(['task']).optional(), projectId: z.string().max(60).nullable().optional() }).strict(),
  z.object({ what: z.literal('no'), id, words: z.string().trim().max(1000).nullable().optional() }).strict(),
  z.object({ what: z.literal('turn'), kind: z.enum(KINDS), on: z.boolean() }).strict(),
])
export const POST = route(async (c, b) => {
  const o = offers(c.db)
  if (b.what === 'turn') { await o.turn(c.who, b.kind, b.on); return { ok: true } }
  if (b.what === 'no') return (await o.no(c.who, b.id, b.words || null)) ? { ok: true } : refused('already-answered')
  const r = await o.yes(c.who, b.id, { how: b.how, projectId: b.projectId })
  return r.ok ? { id: r.id } : refused(r.why, r.why === 'not-found' ? 404 : 409)
}, answer)
