/**
 * The lasting folder as tools. Nobody but the person and their own coworkers sees it, and nothing leaves Forge, so it
 * needs no yes. Taking a file away for good is for the person alone, on their page.
 */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { cleanName, keep, openFile, shortName } from './files'
import { folderBytes, folderFiles, putInFolder } from './folder'
import { all, list, N, T } from './gives'
import { indiaDate } from './when'
import { ours } from './planted'
import { defineAction, NotDoneError, type ToolContext, type ToolDef } from './tools'

const HELP: Readonly<Record<string, string>> = {
  'name-taken': ours('name-taken: a file of this name is there. Set "replaces" when yours is the newer one, or give it another name'),
  'put-there-by-the-person': ours('put-there-by-the-person: their own file stays as it is. Give yours another name'),
  'folder-full': ours('folder-full: the person has to remove something first, under Settings, Devices'),
}

export function folderTools(cfg: { db: CoworkerDb; now?: () => number }): ToolDef[] {
  const now = (): Date => new Date(cfg.now?.() ?? Date.now())
  const who = (c: ToolContext) => ({ orgId: c.orgId, userId: c.userId })
  return [{
    id: 'folder', name: 'Lasting folder', about: 'files that stay from job to job, for you and the other coworkers of this person',
    actions: {
      list: defineAction({
        returns: all({ files: list({ name: T, bytes: N, since: T, by: T }) }),
        risk: 'R', describe: 'What stands in the lasting folder. Look here first when the person speaks of a file or a result of an earlier job.',
        args: z.strictObject({}), summary: () => 'Look into the lasting folder',
        run: async (_a, c) => {
          const files = await cfg.db.tx((q) => folderFiles(q, who(c), { projectId: c.projectId }))
          return { result: { files: files.map((f) => ({ name: f.name, bytes: f.size, since: indiaDate(f.at.getTime()), by: f.by === 'person' ? ours('the person') : ours('a coworker') })) }, label: 'private', outsideText: true }
        },
      }),
      take: defineAction({
        returns: all({ file: T, name: T, bytes: N }),
        risk: 'R', describe: 'Bring a copy of a file from the lasting folder into this job, where the file tools can open it. The one in the folder stays as it is.',
        args: z.strictObject({ name: z.string().min(1).max(200).describe('Its name, as folder.list gives it') }), summary: (a) => `Take "${a.name}" out of the lasting folder`,
        run: async (a, c) => {
          const f = await cfg.db.tx((q) => folderBytes(q, who(c), a.name, { projectId: c.projectId }))
          if (!f) throw new NotDoneError('no-such-file')
          const k = await keep(cfg.db, c, 'coworker', f.name, f.bytes, now())
          if (!k.ok) throw new NotDoneError(k.why)
          return { result: { file: shortName(k.file), name: k.file.name, bytes: k.file.size }, label: 'private', outsideText: true }
        },
      }),
      keep: defineAction({
        returns: all({ kept: T, bytes: N }),
        risk: 'D', describe: 'Put a file of this job into the lasting folder, so that later jobs find it. Only what will be needed again: a finished list, a template, a result the next run goes on from.',
        args: z.strictObject({
          file: z.string().min(1).max(60).describe('A file of this job'),
          name: z.string().trim().min(1).max(120).nullable().describe('What to call it there. Null keeps its name'),
          replaces: z.boolean().describe('True when it is the newer one of a file with this name that a coworker put there'),
        }),
        summary: (a) => `Keep ${a.name ? `"${a.name}"` : a.file} in the lasting folder`,
        run: async (a, c) => {
          const f = await cfg.db.tx((q) => openFile(q, c.orgId, c.jobId, a.file))
          if (!f) throw new NotDoneError('no-such-file')
          const r = await cfg.db.tx((q) => putInFolder(q, who(c), { name: a.name ? cleanName(a.name, f.type) : f.name, bytes: f.bytes, projectId: c.projectId, step: { id: c.actionId, jobId: c.jobId, replaces: a.replaces } }, now()))
          if (!r.ok) throw new NotDoneError(HELP[r.why] ?? r.why)
          return { result: { kept: r.file.name, bytes: r.file.size }, label: 'private', outsideText: false }
        },
      }),
    },
  }]
}
