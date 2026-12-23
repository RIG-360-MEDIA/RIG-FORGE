/** Email (F09, T16): reading in one file, writing in another. Anything another person will see needs a yes. */
import type { CoworkerDb } from './db'
import type { GoogleDoor } from './google'
import type { ToolDef } from './tools'
import { mailAsText, mailReading } from './tools-mail-read'
import { mailSorting, type AskModel } from './tools-mail-sort'
import { mailWriting } from './tools-mail-write'
import { askMailAction } from './web-ask'

export interface MailExtras { ask?: AskModel; now?: () => number }
export function mailTools(g: GoogleDoor, db: CoworkerDb, x: MailExtras = {}): ToolDef[] {
  const w = mailWriting(g, db)
  return [
    { id: 'mail', name: 'Email', about: 'find, read, sort, send and answer email', actions: { ...mailReading(g, db), ...(x.ask ? { ask: askMailAction({ ask: x.ask, read: (c, id) => mailAsText(g, c, id) }) } : {}), ...mailSorting(g, db, x.ask ?? null, x.now ?? Date.now), ...w.send } },
    ...(w.box ? [{ id: 'mailbox', name: 'Drafts and labels', about: 'draft emails, labels, take emails out of the inbox', actions: w.box }] : []),
  ]
}
