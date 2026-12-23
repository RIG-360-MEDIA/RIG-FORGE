/** What the call that started this job had sent. Only in a job that a call started, and only its own call. */
import { z } from 'zod'

import type { CallRow } from './calls'
import type { CoworkerDb } from './db'
import { all, maybe, T } from './gives'
import { noHidden } from './letters'
import { cutText } from './record'
import { defineAction, NotDoneError, type ToolDef } from './tools'

const MOST_OF_BEFORE = 3000

export function callTools(o: { db: CoworkerDb }): ToolDef[] {
  return [{
    id: 'calls', name: 'The call that started this', about: 'what was sent with the call that started this job',
    actions: {
      read: defineAction({
        returns: all({ from: T, at: T, sent: T, before: maybe(all({ at: T, answer: T })) }),
        risk: 'R', describe: 'Read what was sent with the call that started this job, and the answer of the last job about the same thing.', args: z.strictObject({}), summary: () => 'Read the call that started this job',
        run: async (_a, c) => o.db.tx(async (q) => {
          const [call] = await q<CallRow & { name: string }>(`SELECT x.*, r."name" FROM "CoworkerCall" x JOIN "CoworkerCaller" r ON r."id" = x."callerId" WHERE x."organizationId" = $1 AND x."userId" = $2 AND x."jobId" = $3`, c.orgId, c.userId, c.jobId)
          if (!call) throw new NotDoneError('this job was not started by a call')
          if (call.body === null) throw new NotDoneError('what was sent is no longer kept')
          const [before] = call.thing === null ? [] : await q<{ at: Date; answer: string }>(
            `SELECT x."at", j."answer" FROM "CoworkerCall" x JOIN "CoworkerJob" j ON j."organizationId" = $1 AND j."id" = x."jobId" AND j."userId" = $2 WHERE x."organizationId" = $1 AND x."callerId" = $3 AND x."thing" = $4 AND x."no" < $5::bigint AND j."status" = 'done' AND j."answer" IS NOT NULL ORDER BY x."no" DESC LIMIT 1`,
            c.orgId, c.userId, call.callerId, call.thing, Number(call.no))
          return {
            result: { from: call.name, at: call.at.toISOString(), sent: noHidden(call.body), before: before ? { at: before.at.toISOString(), answer: cutText(before.answer, MOST_OF_BEFORE) } : null },
            label: 'private', outsideText: true, cover: { opened: [{ id: `call:${call.id}`, name: `What ${call.name} sent` }] },
          }
        }),
      }),
    },
  }]
}
