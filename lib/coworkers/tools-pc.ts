/**
 * Folders on the person's own PC, through Forge Helper (F12). Only the folders the person ticked there. Finding and
 * fetching change nothing. Saving, copying, moving and the bin each need a yes; one yes can cover a whole list, shown in
 * full. Nothing is ever replaced, and deleting always means the Windows bin.
 */
import { createHash, randomUUID } from 'node:crypto'

import { z } from 'zod'

import type { CoworkerDb } from './db'
import { keep, MAX_FILE, openFile, shortName } from './files'
import type { CommandSender } from './link'
import { all, FILE, list, N, T, YES } from './gives'
import { appeared, several } from './look-back'
import { defineAction, NotDoneError, type LookContext, type ToolContext, type ToolDef } from './tools'

const PART = 512 * 1024
const path = z.string().min(4).max(240).describe('Full path, such as C:\\Work\\plan.pdf')
const seen = z.string().max(60).describe('The seen value from pc.list or pc.search')
const many = z.array(z.strictObject({ from: path, to: path.describe('Full new path, with the same ending'), seen })).min(1).max(100)
const entry = z.object({ path: z.string(), bytes: z.number(), changed: z.string(), seen: z.string() })
const listed = z.object({ folders: z.array(z.string()), files: z.array(entry), more: z.boolean() })
const manyDone = z.object({ done: z.number(), notDone: z.array(z.object({ number: z.number(), why: z.string() })) })
const saveArgs = z.strictObject({ file: z.string().max(60).describe('A file id'), name: z.string().max(120).describe('The name of that file, as listed'), path: path.describe('Full path to save it as') })

/** For a watched folder: the same listing, asked by the program itself. The PC still answers only for folders the person ticked. */
export const folderLook = (sender: CommandSender) => async (who: { orgId: string; userId: string }, folder: string, signal: AbortSignal): Promise<z.infer<typeof listed>> => {
  const out = listed.safeParse(await sender.send({ orgId: who.orgId, userId: who.userId, jobId: 'watch', actionId: randomUUID(), signal }, 'windows', 'pc.list', { folder }, false))
  if (!out.success) throw new NotDoneError('unreadable-answer')
  return out.data
}

export function pcTools(cfg: { db: CoworkerDb; sender: CommandSender }): ToolDef[] {
  const ask = async <T>(ctx: ToolContext, what: string, args: unknown, effect: boolean, shape: z.ZodType<T>): Promise<T> => {
    const out = shape.safeParse(await cfg.sender.send(ctx, 'windows', what, args, effect))
    if (out.success) return out.data
    if (effect) throw new Error('unreadable-answer')
    throw new NotDoneError('unreadable-answer')
  }
  const look = { label: 'private' as const, outsideText: true }
  const folderOf = (p: string): string => { const f = p.slice(0, p.lastIndexOf('\\')); return /^[a-z]:$/i.test(f) ? `${f}\\` : f }
  /** What stands on the PC now at these places: null for nothing there. A folder that cannot be listed in full says nothing, so it throws. */
  const at = async (ctx: LookContext, paths: readonly string[]): Promise<Array<{ bytes: number | null } | null>> => {
    const there = new Map<string, { bytes: number | null }>()
    for (const folder of new Set(paths.map(folderOf))) {
      const r = await ask(ctx, 'pc.list', { folder }, false, listed)
      for (const f of r.files) there.set(f.path.toLowerCase(), { bytes: f.bytes })
      for (const d of r.folders) there.set(d.toLowerCase(), { bytes: null })
      if (r.more && paths.some((p) => folderOf(p) === folder && !there.has(p.toLowerCase()))) throw new Error('folder-too-long-to-see')
    }
    return paths.map((p) => there.get(p.toLowerCase()) ?? null)
  }
  const changed = { label: 'private' as const, outsideText: false }
  const seenFiles = (r: { files: ReadonlyArray<{ path: string }>; more: boolean }) => ({ listed: r.files.map((f) => ({ id: f.path, name: f.path.slice(f.path.lastIndexOf('\\') + 1) })), more: r.more })
  return [{
    id: 'pc', name: 'Your folders', about: 'find, fetch, save and tidy files in the person’s own folders', oneAtATime: true,
    actions: {
      list: defineAction({
        returns: all({ folders: z.array(T), files: list({ path: T, bytes: N, changed: T, seen: T }), more: YES }),
        risk: 'R', describe: 'List a folder on the person’s PC. null = the folders you may use.', args: z.strictObject({ folder: z.string().max(240).nullable() }), summary: (a) => (a.folder ? `Look in ${a.folder}` : 'See which folders you may use'),
        run: async (a, ctx) => { const result = await ask(ctx, 'pc.list', a, false, listed); return { result, cover: seenFiles(result), ...look } },
      }),
      search: defineAction({
        returns: all({ files: list({ path: T, bytes: N, changed: T, seen: T }), more: YES }),
        risk: 'R', describe: 'Find files by words in their name, in the allowed folders.', args: z.strictObject({ words: z.string().min(1).max(200) }), summary: (a) => `Look for "${a.words}" on your PC`,
        run: async (a, ctx) => { const result = await ask(ctx, 'pc.search', a, false, z.object({ files: z.array(entry), more: z.boolean() })); return { result, cover: seenFiles(result), ...look } },
      }),
      get: defineAction({
        returns: FILE,
        risk: 'R', describe: 'Bring a file from the PC into this job, to read or work on. Gives a file id. The one on the PC stays as it is.', args: z.strictObject({ path }), summary: (a) => `Bring in ${a.path}`,
        run: async (a, ctx) => {
          const parts: Buffer[] = []
          const shape = z.object({ data: z.string(), bytes: z.number(), seen: z.string(), last: z.boolean() })
          for (let part = 0, was = ''; ; part++) {
            const p = await ask(ctx, 'pc.read', { path: a.path, part, seen: was }, false, shape)
            parts.push(Buffer.from(p.data, 'base64'))
            if (p.last || (part + 1) * PART > MAX_FILE) {
              if (parts.reduce((n, b) => n + b.length, 0) !== p.bytes) throw new NotDoneError('file-changed')
              break
            }
            was = p.seen
          }
          const k = await keep(cfg.db, ctx, 'computer', a.path, Buffer.concat(parts))
          if (!k.ok) throw new NotDoneError(k.why)
          return { result: { file: shortName(k.file), name: k.file.name, bytes: k.file.size }, cover: { same: [[a.path, shortName(k.file)]] }, ...look }
        },
      }),
      save: defineAction({
        returns: all({ saved: T, bytes: N }),
        risk: 'C', describe: 'Save a file of this job into a folder on the PC. It never replaces a file.', args: saveArgs, summary: (a) => `Save ${a.name} as ${a.path}`, place: (a) => a.path.slice(0, a.path.lastIndexOf('\\')),
        run: async (a, ctx) => {
          const f = await cfg.db.tx((q) => openFile(q, ctx.orgId, ctx.jobId, a.file))
          // The person said yes to the name on the card, so it must be this file's name.
          if (!f || f.name !== a.name) throw new NotDoneError('no-such-file')
          if (!a.path.toLowerCase().endsWith(`.${f.type}`)) throw new NotDoneError('another-kind-of-file')
          const id = randomUUID()
          for (let part = 0; part * PART < f.bytes.length; part++) await ask(ctx, 'pc.part', { id, part, data: f.bytes.subarray(part * PART, (part + 1) * PART).toString('base64') }, false, z.object({ kept: z.number() }))
          const sha256 = createHash('sha256').update(f.bytes).digest('hex')
          return { result: await ask(ctx, 'pc.save', { id, path: a.path, sha256 }, true, z.object({ saved: z.string(), bytes: z.number() })), ...changed }
        },
        // Saving never replaces a file, so a file of that size at that place is this one.
        check: async (a, ctx) => { const f = await cfg.db.tx((q) => openFile(q, ctx.orgId, ctx.jobId, a.file)); return f ? appeared((await at(ctx, [a.path]))[0]?.bytes === f.bytes.length, ctx) : { happened: 'unknown' } },
      }),
      copy: defineAction({ returns: all({ done: N, notDone: list({ number: N, why: T }) }), risk: 'C', describe: 'Copy files on the PC. Put all of them in one call.', args: z.strictObject({ files: many }), summary: (a) => (a.files.length === 1 ? `Copy ${a.files[0]!.from} to ${a.files[0]!.to}` : `Copy ${a.files.length} files`), run: async (a, ctx) => ({ result: await ask(ctx, 'pc.copy', a, true, manyDone), ...changed }), check: async (a, ctx) => several(a.files.map((f) => f.to), (await at(ctx, a.files.map((f) => f.to))).map((x) => x !== null), ctx) }),
      move: defineAction({ returns: all({ done: N, notDone: list({ number: N, why: T }) }), risk: 'C', describe: 'Move or rename files on the PC. Put all of them in one call.', args: z.strictObject({ files: many }), summary: (a) => (a.files.length === 1 ? `Move ${a.files[0]!.from} to ${a.files[0]!.to}` : `Move ${a.files.length} files`), run: async (a, ctx) => ({ result: await ask(ctx, 'pc.move', a, true, manyDone), ...changed }), check: async (a, ctx) => { const [to, from] = [await at(ctx, a.files.map((f) => f.to)), await at(ctx, a.files.map((f) => f.from))]; return several(a.files.map((f) => f.from), to.map((x, i) => x !== null && from[i] === null), ctx) } }),
      folder: defineAction({ returns: all({ made: T }), risk: 'C', describe: 'Make a new folder on the PC.', args: z.strictObject({ path }), summary: (a) => `Make the folder ${a.path}`, run: async (a, ctx) => ({ result: await ask(ctx, 'pc.folder', a, true, z.object({ made: z.string() })), ...changed }), check: async (a, ctx) => appeared((await at(ctx, [a.path]))[0] !== null, ctx) }),
      bin: defineAction({ returns: all({ done: N, notDone: list({ number: N, why: T }) }), risk: 'X', describe: 'Put files in the Windows bin. Put all of them in one call.', args: z.strictObject({ files: z.array(z.strictObject({ path, seen })).min(1).max(100) }), summary: (a) => (a.files.length === 1 ? `Put ${a.files[0]!.path} in the bin` : `Put ${a.files.length} files in the bin`), run: async (a, ctx) => ({ result: await ask(ctx, 'pc.bin', a, true, manyDone), ...changed }), check: async (a, ctx) => several(a.files.map((f) => f.path), (await at(ctx, a.files.map((f) => f.path))).map((x) => x === null), ctx) }),
    },
  }]
}
