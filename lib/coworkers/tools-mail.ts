/** Email (F09, T16): reading in one file, writing in another. Anything another person will see needs a yes. */
import type { CoworkerDb } from './db'
import type { GoogleDoor } from './google'
import type { ToolDef } from './tools'
import { mailReading } from './tools-mail-read'
import { mailWriting } from './tools-mail-write'

export const mailTool = (g: GoogleDoor, db: CoworkerDb): ToolDef => ({ id: 'mail', name: 'Email', about: 'find, read, write and answer email; drafts, labels', actions: { ...mailReading(g, db), ...mailWriting(g, db) } })
