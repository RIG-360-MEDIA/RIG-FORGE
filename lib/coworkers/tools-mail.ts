/** Email (F09, T16): reading in one file, writing in another. Anything another person will see needs a yes. */
import type { CoworkerDb } from './db'
import type { GoogleDoor } from './google'
import type { ToolDef } from './tools'
import { mailReading } from './tools-mail-read'
import { mailWriting } from './tools-mail-write'

export function mailTools(g: GoogleDoor, db: CoworkerDb): ToolDef[] {
  const w = mailWriting(g, db)
  return [
    { id: 'mail', name: 'Email', about: 'find, read, send and answer email', actions: { ...mailReading(g, db), ...w.send } },
    ...(w.box ? [{ id: 'mailbox', name: 'Drafts and labels', about: 'draft emails, labels, take emails out of the inbox', actions: w.box }] : []),
  ]
}
