/** A coworker may lay out a board and look at it. It can never start, accept or change one: that is the person's. */
import { z } from 'zod'

import { boardSchema, makeBoard, type BoardFault } from './board'
import { boards, boardView } from './board-view'
import type { CoworkerDb } from './db'
import { all, list, N, T, YES } from './gives'
import { defineAction, NotDoneError, type ToolDef } from './tools'

const FAULT: Readonly<Record<BoardFault, string>> = {
  empty: 'say what the goal is and make at least one card', 'needs-a-card-that-is-not-there': 'a card needs a number that is not on the board: the first card is 1', 'cards-wait-for-each-other': 'some cards wait for each other in a circle: none of them could begin',
  'no-such-coworker': 'one of the coworkers does not exist', 'no-such-model': 'the model is switched off', 'no-such-project': 'no access to that project', 'too-many-boards': 'ten boards are open already: the person has to close one first', 'too-many-cards': 'at most 40 cards', 'not-found': 'not-found', 'not-now': 'not now', 'others-need-it': 'others need it',
}
const SAY: Readonly<Record<string, string>> = { todo: 'not begun', working: 'being worked on', check: 'waits for the person to accept it', done: 'accepted', stuck: 'stuck', dropped: 'dropped' }

export function boardTools(db: CoworkerDb, now: () => number = Date.now): ToolDef[] {
  return [{
    id: 'board', name: 'Work board', about: 'lay out work of many days as cards that need each other, such as a tender',
    actions: {
      propose: defineAction({
        returns: all({ made: YES, board: T }), longText: true,
        risk: 'D', describe: 'Lay out long work as a board of cards, each a job of its own, with what must be accepted first. For work of many steps over days, such as a tender. Nothing starts: the person looks at it, changes it and presses Start.',
        args: boardSchema, summary: (a) => `Work board with ${a.cards.length} cards: ${a.goal.slice(0, 100)}`,
        run: async (a, c) => ({ result: await db.tx(async (q) => {
          const [j] = await q<{ coworkerId: string; modelId: string; projectId: string | null; sawOutsideText: boolean; label: number }>(`SELECT "coworkerId","modelId","projectId","sawOutsideText","label" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL FOR UPDATE`, c.orgId, c.jobId, c.userId)
          if (!j) throw new NotDoneError('only the coworker that leads the job may do this')
          // Written once for this job. Asked again after a lost answer, or to change it: the old one makes room.
          await q(`DELETE FROM "CoworkerBoard" WHERE "organizationId" = $1 AND "userId" = $2 AND "fromJobId" = $3 AND "state" = 'proposed'`, c.orgId, c.userId, c.jobId)
          const r = await makeBoard(q, c, { ...a, coworkerId: j.coworkerId, modelId: j.modelId, projectId: j.projectId }, new Date(now()), { jobId: c.jobId, outside: j.sawOutsideText, label: j.label })
          if (!r.ok) throw new NotDoneError(FAULT[r.why])
          return { made: true, board: r.id }
        }), label: 'private', outsideText: false }),
      }),
      look: defineAction({
        returns: all({ boards: list({ board: T, goal: T, state: T, cards: N, accepted: N }) }),
        risk: 'R', describe: 'The person’s work boards. Name one to see its cards and how far each is.', args: z.strictObject({ board: z.string().max(60).optional() }), summary: () => 'Look at the work boards',
        run: async (a, c) => {
          if (!a.board) return { result: { boards: (await db.tx((q) => boards(q, c))).slice(0, 20).map((b) => ({ board: b.id, goal: b.goal, state: b.state, cards: b.cards, accepted: b.done })) }, label: 'private', outsideText: true }
          const b = await db.tx((q) => boardView(q, c, a.board!, new Date(now())))
          if (!b) throw new NotDoneError('not-found')
          const cards = b.cards.filter((x) => x.state !== 'dropped')
          return { result: { boards: [{ board: b.id, goal: b.goal, state: b.state, cards: cards.length, accepted: cards.filter((x) => x.state === 'done').length, list: cards.map((x) => ({ card: x.no, title: x.title, state: SAY[x.state], ...(x.why ? { why: x.why } : {}), ...(x.waitsFor.length > 0 ? { waitsFor: x.waitsFor } : {}) })) }] }, label: 'private', outsideText: true }
        },
      }),
    },
  }]
}
