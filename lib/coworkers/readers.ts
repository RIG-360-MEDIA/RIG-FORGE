/**
 * The ways a tool may ask the firm's model about a text while the tool is still running. Until its answer is back, the job
 * does not count as having seen that text. So `closed` marks the job as private first: then the model door shows the text
 * only to a model that may see it. `open` is for pages anybody can open and for what the job has seen already.
 * Words written for AI programs are taken out of the text in both, so no tool can forget it (S15).
 */
import type { LookAt } from './close-look'
import type { CoworkerDb } from './db'
import { labelRank } from './labels'
import type { DoorAnswer, ModelAsk } from './model-door'
import { withoutOrders } from './planted'
import type { AskReader } from './reader'
import type { TicketSubject } from './ticket'
import type { ToolContext } from './tools'

export interface ReadersConfig {
  db: CoworkerDb
  ask: (who: TicketSubject, key: string, ask: ModelAsk, signal?: AbortSignal) => Promise<DoorAnswer>
}
export interface Readers {
  closed: AskReader
  open: AskReader
  /** One picture and one question. A picture of a screen can hold anything. */
  look: LookAt
}

const BLOCK = /<data>\n([^]*?)\n<\/data>/g
/** Only what stands between the marks comes from outside. The question itself is the coworker's own. */
const cleaned = (text: string): string => text.replace(BLOCK, (_all, inner: string) => `<data>\n${withoutOrders(inner).text}\n</data>`)
const cleanAsk = (ask: ModelAsk): ModelAsk => ({ ...ask, messages: ask.messages.map((m) => (m.role === 'user' ? { ...m, text: cleaned(m.text) } : m)) })
const subject = (c: ToolContext): TicketSubject => ({ orgId: c.orgId, userId: c.userId, projectId: c.projectId, coworkerId: c.coworkerId, jobId: c.jobId })

export function readersFor(o: ReadersConfig): Readers {
  const mark = (c: ToolContext): Promise<unknown> => o.db.tx((q) => q(
    `UPDATE "CoworkerJob" SET "label" = $3::smallint WHERE "organizationId" = $1 AND "id" = $2 AND "label" < $3::smallint`, c.orgId, c.jobId, labelRank('private')))
  const open: AskReader = (ctx, key, ask) => o.ask(subject(ctx), key, cleanAsk(ask), ctx.signal)
  const closed: AskReader = async (ctx, key, ask) => { await mark(ctx); return open(ctx, key, ask) }
  return { open, closed, look: (ctx, ask, nth = 1) => closed(ctx, `look:${ctx.actionId}${nth > 1 ? `:${nth}` : ''}`, ask) }
}
