import { z } from 'zod'

import * as board from '@/lib/coworkers/board'
import { boards, boardView } from '@/lib/coworkers/board-view'
import { usualModel } from '@/lib/coworkers/model-choice'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Big work laid out as cards. `?id=`: one board with its cards. */
export const GET = route(async (c, _body, _params, request) => {
  const id = request.nextUrl.searchParams.get('id')
  if (id === null) return { boards: await c.db.tx((q) => boards(q, c.who)) }
  return (await c.db.tx((q) => boardView(q, c.who, id, new Date()))) ?? refused('not-found', 404)
})

const id = z.string().min(1).max(100)
const no = z.int().min(1).max(1000)
const body = z.discriminatedUnion('what', [
  z.strictObject({ what: z.literal('make'), ...board.boardSchema.shape, coworkerId: z.string().max(60), modelId: z.string().max(200).nullable().optional(), projectId: z.string().max(60).nullable().optional(), perDay: z.int().min(1).max(50).optional() }),
  z.object({ what: z.enum(['start', 'pause', 'stop', 'finish']), id }).strict(),
  z.object({ what: z.literal('pace'), id, perDay: z.int().min(1).max(50) }).strict(),
  z.object({ what: z.enum(['accept', 'again', 'drop']), id, no }).strict(),
  z.object({ what: z.literal('back'), id, no, words: z.string().trim().min(1).max(2000) }).strict(),
  z.object({ what: z.literal('move'), id, no, place: z.int().min(0).max(1000) }).strict(),
  z.object({ what: z.literal('change'), id, no, card: board.cardSchema }).strict(),
  z.object({ what: z.literal('add'), id, card: board.cardSchema }).strict(),
])
export const POST = route(async (c, b) => {
  const now = new Date()
  // One the person lays out begins at once. One a coworker lays out waits for "start".
  if (b.what === 'make') {
    const { what: _what, ...given } = b
    const made = await c.db.tx(async (q) => {
      const modelId = given.modelId || (await usualModel(q, c.who, given.coworkerId, now))
      return modelId ? board.makeBoard(q, c.who, { ...given, modelId }, now) : { ok: false as const, why: 'no-such-model' as const }
    })
    return made.ok ? { id: made.id } : refused(made.why)
  }
  const r = b.what === 'back' ? await board.sendBack(c.db, c.who, b.id, b.no, b.words, now) : await c.db.tx((q) => {
    switch (b.what) {
      case 'start': return board.startBoard(q, c.who, b.id, now)
      case 'pause': return board.pauseBoard(q, c.who, b.id, now)
      case 'stop': return board.stopBoard(q, c.who, b.id, now)
      case 'finish': return board.finishBoard(q, c.who, b.id, now)
      case 'pace': return board.setPerDay(q, c.who, b.id, b.perDay, now)
      case 'accept': return board.acceptCard(q, c.who, b.id, b.no, now)
      case 'again': return board.retryCard(q, c.who, b.id, b.no, now)
      case 'drop': return board.dropCard(q, c.who, b.id, b.no, now)
      case 'move': return board.moveCard(q, c.who, b.id, b.no, b.place, now)
      case 'change': return board.changeCard(q, c.who, b.id, b.no, b.card, now)
      case 'add': return board.addCard(q, c.who, b.id, b.card, now)
    }
  })
  return r.ok ? { ok: true } : refused(r.why, r.why === 'not-found' ? 404 : 409)
}, body)
