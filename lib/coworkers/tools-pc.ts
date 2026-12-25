/**
 * Folders on the person's own PC, through Forge Helper (F12). Only the folders the person ticked there. Finding and
 * fetching change nothing. Saving, copying, moving and the bin each need a yes; one yes can cover a whole list, shown in
 * full. A file is written over only by `replace`, which keeps the old one first. Deleting always means the Windows bin.
 * Every change says what would take it back (pc-back.ts).
 */
import { createHash, randomUUID } from 'node:crypto'

import { z } from 'zod'

import { fateOf } from './computers'
import type { CoworkerDb } from './db'
import { keep, MAX_FILE, openFile, shortName } from './files'
import type { CommandSender } from './link'
import { isClosed, KEPT_CLOSED } from './key-files'
import { all, FILE, list, N, T, YES } from './gives'
import { appeared, several } from './look-back'
import { sinceLeft, undoOf } from './pc-back'
import { NOT_OPENED, openedHere, overNotes } from './pc-over'
import { defineAction, NotDoneError, type LookContext, type LookedBack, type Noted, type ToolContext, type ToolDef, type ToolOutcome } from './tools'

const PART = 512 * 1024
export const path = z.string().min(4).max(240).describe('Full path, such as C:\\Work\\plan.pdf')
const seen = z.string().max(60).describe('The seen value from pc.list or pc.search')
const many = z.array(z.strictObject({ from: path, to: path.describe('Full new path, with the same ending'), seen })).min(1).max(100)
const copyArgs = z.strictObject({ files: many })
const binArgs = z.strictObject({ files: z.array(z.strictObject({ path, seen })).min(1).max(100) })
const entry = z.object({ path: z.string(), bytes: z.number(), changed: z.string(), seen: z.string() })
/** More than short parts of a file never comes this way: a helper that sends more is not believed. */
const insideOf = z.strictObject({
  files: z.array(entry.extend({ parts: z.array(z.strictObject({ place: z.string().max(100), text: z.string().max(200) })).max(3) }).strict()).max(50), more: z.boolean(),
  notRead: z.strictObject({ pdf: z.number(), older: z.number(), away: z.number(), big: z.number(), broken: z.number() }),
})
const NOT_READ: ReadonlyArray<[keyof z.infer<typeof insideOf>['notRead'], string]> = [
  ['pdf', 'PDF files'], ['older', 'files of an older kind (.doc, .xls, .ppt, .rtf)'], ['away', 'files that lie only in the cloud'], ['big', 'files over 20 MB'], ['broken', 'files that cannot be opened (a password, in use, or damaged)'],
]
const listed = z.object({ folders: z.array(z.string()), files: z.array(entry), more: z.boolean() })
export const manyDone = z.object({ done: z.number(), notDone: z.array(z.object({ number: z.number(), why: z.string() })) })
const ofJob = { file: z.string().max(60).describe('A file id'), name: z.string().max(120).describe('The name of that file, as listed') }
const saveArgs = z.strictObject({ ...ofJob, path: path.describe('Full path to save it as') })
const replaceArgs = z.strictObject({ ...ofJob, path: path.describe('Full path of the file that is written over'), seen })
export const MANY_GIVES = all({ done: N, notDone: list({ number: N, why: T }) })
const changed = { label: 'private' as const, outsideText: false }
/** Said before the person sees a card: a yes could not open such a file either. */
export const keptClosed = (paths: readonly string[]): Noted => (paths.some((p) => isClosed(p)) ? { stop: KEPT_CLOSED, notes: [] } : { notes: [] })

/** For a watched folder: the same listing, asked by the program itself. The PC still answers only for folders the person ticked. */
export const folderLook = (sender: CommandSender) => async (who: { orgId: string; userId: string }, folder: string, signal: AbortSignal, computer?: string): Promise<z.infer<typeof listed>> => {
  const out = listed.safeParse(await sender.send({ orgId: who.orgId, userId: who.userId, jobId: 'watch', actionId: randomUUID(), signal, ...(computer ? { computerId: computer } : {}) }, 'windows', 'pc.list', { folder }, false))
  if (!out.success) throw new NotDoneError('unreadable-answer')
  return out.data
}

export async function askPc<T>(sender: CommandSender, ctx: ToolContext, what: string, args: unknown, effect: boolean, shape: z.ZodType<T>): Promise<T> {
  const out = shape.safeParse(await sender.send(ctx, 'windows', what, args, effect))
  if (out.success) return out.data
  if (effect) throw new Error('unreadable-answer')
  throw new NotDoneError('unreadable-answer')
}
const PLACES_A_CALL = 250
/** How these places stand now: the seen value, `folder`, or empty for nothing there. */
export async function placesNow(sender: CommandSender, ctx: ToolContext, paths: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const want = [...new Set(paths)]
  for (let i = 0; i < want.length; i += PLACES_A_CALL) {
    const r = await askPc(sender, ctx, 'pc.now', { paths: want.slice(i, i + PLACES_A_CALL), copies: [], sums: false }, false, z.object({ files: z.array(z.object({ path: z.string(), seen: z.string() })) }))
    for (const f of r.files) out.set(f.path, f.seen)
  }
  return out
}
const leftShape = z.array(z.object({ path: z.string(), seen: z.string() })).min(1)
/** Before an undo: is everything still as the coworker left it? */
export const changedOnPc = (sender: CommandSender) => async (still: unknown, _args: unknown, ctx: ToolContext): Promise<string | null> => {
  const left = leftShape.parse(still)
  return sinceLeft(left, await placesNow(sender, ctx, left.map((l) => l.path)))
}
/** The answer to a list of files, whether it came at once or after long work. */
export function manyOutcome(action: string, args: unknown, result: z.infer<typeof manyDone>): ToolOutcome {
  const undo = undoOf(action, args, result)
  return { result, ...changed, ...(undo ? { undo } : {}) }
}
/** The PC may have told how long work ended after Forge gave up waiting. Then that counts, and nobody has to look. */
export async function longEnd(db: CoworkerDb, ctx: LookContext, now: number, look: () => Promise<LookedBack>): Promise<LookedBack> {
  const f = await db.tx((q) => fateOf(q, ctx.orgId, ctx.actionId, now))
  if (!f || f.lost || f.status === 'unsure') return look()
  if (f.status === 'going') return { happened: 'unknown' }
  if (f.status === 'failed') return { happened: 'no' }
  const r = manyDone.safeParse(f.result)
  if (!r.success) return look()
  return r.data.notDone.length === 0 ? { happened: 'yes' } : { happened: 'part', said: `Done: ${r.data.done}. Not done: number ${r.data.notDone.slice(0, 20).map((n) => n.number).join(', ')} of the list` }
}

export function pcTools(cfg: { db: CoworkerDb; sender: CommandSender; now?: () => number }): ToolDef[] {
  const time = cfg.now ?? Date.now
  const ask = <T>(ctx: ToolContext, what: string, args: unknown, effect: boolean, shape: z.ZodType<T>): Promise<T> => askPc(cfg.sender, ctx, what, args, effect, shape)
  /** Brings a file of this job over, part by part. Nothing of the person's is touched by that. */
  const bring = async (a: { file: string; name: string; path: string }, ctx: ToolContext): Promise<{ id: string; sha256: string }> => {
    const f = await cfg.db.tx((q) => openFile(q, ctx.orgId, ctx.jobId, a.file))
    // The person said yes to the name on the card, so it must be this file's name.
    if (!f || f.name !== a.name) throw new NotDoneError('no-such-file')
    if (!a.path.toLowerCase().endsWith(`.${f.type}`)) throw new NotDoneError('another-kind-of-file')
    const id = randomUUID()
    for (let part = 0; part * PART < f.bytes.length; part++) await ask(ctx, 'pc.part', { id, part, data: f.bytes.subarray(part * PART, (part + 1) * PART).toString('base64') }, false, z.object({ kept: z.number() }))
    return { id, sha256: createHash('sha256').update(f.bytes).digest('hex') }
  }
  const withUndo = (action: string, args: unknown, result: unknown): ToolOutcome => { const undo = undoOf(action, args, result); return { result, ...changed, ...(undo ? { undo } : {}) } }
  /** A list of files: at once, or when long work has ended. */
  const changedSince = changedOnPc(cfg.sender)
  const long = <A extends { files: readonly unknown[] }>(action: 'copy' | 'move' | 'bin', look: (a: A, ctx: LookContext) => Promise<LookedBack>) => ({
    returns: MANY_GIVES, passingAfterNo: ['files[].seen'], ...(action === 'copy' ? {} : { changedSince }),
    run: async (a: A, ctx: ToolContext) => manyOutcome(action, a, await ask(ctx, `pc.${action}`, a, true, manyDone)),
    late: (a: A, said: unknown) => manyOutcome(action, a, manyDone.parse(said)),
    check: (a: A, ctx: LookContext) => longEnd(cfg.db, ctx, time(), () => look(a, ctx)),
  })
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
  const seenFiles = (r: { files: ReadonlyArray<{ path: string }>; more: boolean }) => ({ listed: r.files.map((f) => ({ id: f.path, name: f.path.slice(f.path.lastIndexOf('\\') + 1) })), more: r.more })
  return [{
    id: 'pc', name: 'Your folders', about: 'find, fetch, save and tidy files in the person’s own folders', oneAtATime: true,
    actions: {
      list: defineAction({
        returns: all({ folders: z.array(T), files: list({ path: T, bytes: N, changed: T, seen: T }), more: YES }),
        risk: 'R', describe: 'List a folder on the person’s PC. null = the folders you may use.', args: z.strictObject({ folder: z.string().max(240).nullable() }), summary: (a) => (a.folder ? `Look in ${a.folder}` : 'See which folders you may use'),
        run: async (a, ctx) => { const result = await ask(ctx, 'pc.list', a, false, listed); return { result, cover: seenFiles(result), ...look } },
      }),
      // One tool for both: two that both look for files are picked wrongly.
      search: defineAction({
        returns: all({ files: list({ path: T, bytes: N, changed: T, seen: T }), more: YES }),
        risk: 'R', describe: 'Find files in the allowed folders by words in their name, or with "inside" by what is written in them: Word, Excel, PowerPoint and text files, no PDFs. Then all words must stand in the file, words in "quotation marks" stay together, and you get the places and short parts, read on the PC.',
        args: z.strictObject({ words: z.string().min(1).max(200), inside: z.strictObject({ folder: z.string().max(240).nullable().describe('null = every allowed folder') }).nullable().optional().describe('Give this to look at what is written in the files. null = only their names') }),
        summary: (a) => (a.inside ? `Look for "${a.words}" inside the files ${a.inside.folder ? `in ${a.inside.folder}` : 'of your folders'}` : `Look for "${a.words}" on your PC`),
        run: async (a, ctx) => {
          if (!a.inside) { const result = await ask(ctx, 'pc.search', { words: a.words }, false, z.object({ files: z.array(entry), more: z.boolean() })); return { result, cover: seenFiles(result), ...look } }
          const { notRead, ...found } = await ask(ctx, 'pc.inside', { words: a.words, folder: a.inside.folder }, false, insideOf)
          return { result: { ...found, notLookedInto: NOT_READ.filter(([k]) => notRead[k] > 0).map(([k, what]) => `${notRead[k]} ${what}`) }, cover: seenFiles(found), ...look }
        },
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
        risk: 'C', describe: 'Save a file of this job into a folder on the PC, under a new name. It never replaces a file: that is pc.replace.', args: saveArgs, summary: (a) => `Save ${a.name} as ${a.path}`, before: async (a) => keptClosed([a.path]), place: (a) => a.path.slice(0, a.path.lastIndexOf('\\')),
        run: async (a, ctx) => {
          const f = await bring(a, ctx)
          return withUndo('save', a, await ask(ctx, 'pc.save', { ...f, path: a.path }, true, z.object({ saved: z.string(), bytes: z.number(), seen: z.string().optional() })))
        },
        // Saving never replaces a file, so a file of that size at that place is this one.
        check: async (a, ctx) => { const f = await cfg.db.tx((q) => openFile(q, ctx.orgId, ctx.jobId, a.file)); return f ? appeared((await at(ctx, [a.path]))[0]?.bytes === f.bytes.length, ctx) : { happened: 'unknown' } },
      }),
      replace: defineAction({
        returns: all({ replaced: T, bytes: N, seen: T, copy: T, keptUntil: T }), passingAfterNo: ['seen'],
        risk: 'C', describe: 'Write a file of this job over one on the PC. Bring that one in first with pc.get. The old one is kept there for 30 days, and undo.back puts it back.', args: replaceArgs, summary: (a) => `Write ${a.name} over ${a.path}. The old one is kept for 30 days`, place: (a) => a.path.slice(0, a.path.lastIndexOf('\\')),
        before: async (a, c) => (isClosed(a.path) ? keptClosed([a.path]) : cfg.db.tx(async (q) => overNotes(q, c, a.path, (await openFile(q, c.orgId, c.jobId, a.file))?.id ?? null))),
        run: async (a, ctx) => {
          // Asked again here: a yes for all such changes shows no card, and then nothing was looked at before.
          if (!(await cfg.db.tx((q) => openedHere(q, ctx.orgId, ctx.jobId, a.path)))) throw new NotDoneError(NOT_OPENED)
          const f = await bring(a, ctx)
          return withUndo('replace', a, await ask(ctx, 'pc.replace', { ...f, path: a.path, seen: a.seen }, true, z.object({ replaced: z.string(), bytes: z.number(), seen: z.string(), copy: z.string(), keptUntil: z.string() })))
        },
        check: async (a, ctx) => {
          const f = await cfg.db.tx((q) => openFile(q, ctx.orgId, ctx.jobId, a.file))
          if (!f) return { happened: 'unknown' }
          const now = await ask(ctx, 'pc.now', { paths: [a.path], copies: [], sums: true }, false, z.object({ files: z.array(z.object({ seen: z.string(), sha256: z.string() })) }))
          return appeared(now.files[0]?.sha256 === createHash('sha256').update(f.bytes).digest('hex'), ctx)
        },
      }),
      copy: defineAction<z.infer<typeof copyArgs>>({ risk: 'C', describe: 'Copy files on the PC. Put all of them in one call.', args: copyArgs, summary: (a) => (a.files.length === 1 ? `Copy ${a.files[0]!.from} to ${a.files[0]!.to}` : `Copy ${a.files.length} files`), before: async (a) => keptClosed(a.files.flatMap((f) => [f.from, f.to])), ...long('copy', async (a, ctx) => several(a.files.map((f) => f.to), (await at(ctx, a.files.map((f) => f.to))).map((x) => x !== null), ctx)) }),
      move: defineAction<z.infer<typeof copyArgs>>({ risk: 'C', describe: 'Move or rename files on the PC. Put all of them in one call.', args: copyArgs, summary: (a) => (a.files.length === 1 ? `Move ${a.files[0]!.from} to ${a.files[0]!.to}` : `Move ${a.files.length} files`), before: async (a) => keptClosed(a.files.flatMap((f) => [f.from, f.to])), ...long('move', async (a, ctx) => { const [to, from] = [await at(ctx, a.files.map((f) => f.to)), await at(ctx, a.files.map((f) => f.from))]; return several(a.files.map((f) => f.from), to.map((x, i) => x !== null && from[i] === null), ctx) }) }),
      folder: defineAction({ returns: all({ made: T }), risk: 'C', describe: 'Make a new folder on the PC.', args: z.strictObject({ path }), summary: (a) => `Make the folder ${a.path}`, before: async (a) => keptClosed([a.path]), run: async (a, ctx) => withUndo('folder', a, await ask(ctx, 'pc.folder', a, true, z.object({ made: z.string() }))), check: async (a, ctx) => appeared((await at(ctx, [a.path]))[0] !== null, ctx) }),
      bin: defineAction<z.infer<typeof binArgs>>({ risk: 'X', describe: 'Put files in the Windows bin. Put all of them in one call.', args: binArgs, summary: (a) => (a.files.length === 1 ? `Put ${a.files[0]!.path} in the bin` : `Put ${a.files.length} files in the bin`), before: async (a) => keptClosed(a.files.map((f) => f.path)), ...long('bin', async (a, ctx) => several(a.files.map((f) => f.path), (await at(ctx, a.files.map((f) => f.path))).map((x) => x === null), ctx)) }),
    },
  }]
}
