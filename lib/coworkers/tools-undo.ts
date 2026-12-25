/**
 * Putting things on the PC back (AZ19): everything this job changed there, or an old version of one file. First it is
 * looked up what fits how the files stand right now; then one yes covers the list. A file somebody changed since stays as
 * it is, and what is written over by going back is kept as well, so going back can itself be taken back.
 */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { all, list, T, YES } from './gives'
import { JOB_FAMILY } from './job-family'
import type { CommandSender } from './link'
import { several } from './look-back'
import { backOf, fitting, type Back } from './pc-back'
import { askPc, changedOnPc, keptClosed, longEnd, manyDone, MANY_GIVES, manyOutcome, path } from './tools-pc'
import { defineAction, type LookContext, type ToolContext, type ToolDef } from './tools'

const MOST = 100
const PATHS_A_CALL = 250
const item = z.strictObject({ how: z.enum(['move', 'bin', 'old-version', 'folder']), path, to: path.nullable(), copy: z.string().max(40).nullable(), seen: z.string().max(60) })
const nowShape = z.object({ files: z.array(z.object({ path: z.string(), seen: z.string() })), copies: z.array(z.object({ copy: z.string(), seen: z.string() })) })
const keptShape = z.object({ copies: z.array(z.object({ copy: z.string(), path: z.string(), kept: z.string(), until: z.string(), why: z.string(), seen: z.string() })), more: z.boolean() })
const WORDS: Record<Back['how'], (b: Back) => string> = {
  move: (b) => `Move ${b.path} back to ${b.to ?? ''}`, bin: (b) => `Put ${b.path} in the Windows bin`,
  'old-version': (b) => `Put the old version of ${b.path} back`, folder: (b) => `Take away the folder ${b.path} if it is empty`,
}

export function undoTools(cfg: { db: CoworkerDb; sender: CommandSender; now?: () => number }): ToolDef[] {
  const time = cfg.now ?? Date.now
  /** How these places stand now, and which old versions are still kept. */
  const nowAt = async (ctx: ToolContext, paths: readonly string[], copies: readonly string[]): Promise<{ files: Map<string, string>; copies: Map<string, string> }> => {
    const [files, kept] = [new Map<string, string>(), new Map<string, string>()]
    const want = [...new Set(paths)]
    for (let i = 0; i < Math.max(want.length, 1); i += PATHS_A_CALL) {
      const r = await askPc(cfg.sender, ctx, 'pc.now', { paths: want.slice(i, i + PATHS_A_CALL), copies: i === 0 ? copies.slice(0, PATHS_A_CALL) : [], sums: false }, false, nowShape)
      for (const f of r.files) files.set(f.path, f.seen)
      for (const c of r.copies) kept.set(c.copy, c.seen)
    }
    return { files, copies: kept }
  }
  /** Everything the job's coworkers changed on the PC, newest first. What was taken back with "Undo" is left out. */
  const changes = (ctx: ToolContext): Promise<Array<{ action: string; args: unknown; result: unknown }>> => cfg.db.tx((q) => q(
    `${JOB_FAMILY} SELECT a."action", a."args", a."result" FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" IN (SELECT "id" FROM family) AND a."tool" = 'pc' AND a."risk" IN ('C','X') AND a."status" = 'done' AND a."undoes" IS NULL
       AND NOT EXISTS (SELECT 1 FROM "CoworkerAction" b WHERE b."organizationId" = $1 AND b."undoes" = a."id" AND b."status" IN ('approved','running','done','unsure'))
     ORDER BY a."finishedAt" DESC, a."id" DESC LIMIT 200`, ctx.orgId, ctx.jobId))
  const check = (files: readonly Back[], ctx: LookContext) => async () => {
    const n = await nowAt(ctx, files.flatMap((f) => (f.to ? [f.path, f.to] : [f.path])), files.flatMap((f) => (f.copy ? [f.copy] : [])))
    const at = (p: string): string => n.files.get(p) ?? ''
    return several(files.map((f) => f.path), files.map((f) => (f.how === 'move' ? at(f.path) === '' && at(f.to ?? '') === f.seen : f.how === 'old-version' ? at(f.path) !== f.seen && at(f.path) === n.copies.get(f.copy ?? '') : at(f.path) === '')), ctx)
  }
  return [{
    id: 'undo', name: 'Put back', about: 'put back what was changed on the PC, or an old version of a file', oneAtATime: true,
    actions: {
      list: defineAction({
        returns: all({ back: list({ how: T, path: T, to: T.nullable(), copy: T.nullable(), seen: T }), cannot: list({ what: T, why: T }), old: list({ path: T, copy: T, seen: T, kept: T, until: T, why: T }), more: YES }),
        risk: 'R', describe: 'See what can be put back on the PC. null = all this job changed there: hand `back` on to undo.back as it is. A path = the old versions kept of that file, from any job.', args: z.strictObject({ path: path.nullable() }),
        summary: (a) => (a.path ? `See the old versions of ${a.path}` : 'See what can be put back on your PC'),
        run: async (a, ctx) => {
          const kept = await askPc(cfg.sender, ctx, 'pc.kept', { path: a.path }, false, keptShape)
          const all_ = a.path ? [] : (await changes(ctx)).map((c) => backOf(c.action, c.args, c.result))
          const steps = all_.flatMap((s) => s.steps)
          const n = await nowAt(ctx, [...steps.flatMap((s) => (s.to ? [s.path, s.to] : [s.path])), ...kept.copies.map((c) => c.path)], steps.flatMap((s) => (s.copy ? [s.copy] : [])))
          const f = fitting(steps, n.files, new Set(n.copies.keys()))
          return {
            // `seen` of an old version is how the file stands now: that is what may be written over.
            result: { back: f.back.slice(0, MOST), cannot: [...f.cannot, ...all_.flatMap((s) => s.cannot)].slice(0, MOST), old: kept.copies.map((c) => ({ path: c.path, copy: c.copy, seen: n.files.get(c.path) ?? '', kept: c.kept, until: c.until, why: c.why })), more: f.back.length > MOST || kept.more },
            label: 'private', outsideText: true,
          }
        },
      }),
      back: defineAction({
        returns: MANY_GIVES, changedSince: changedOnPc(cfg.sender), passingAfterNo: ['files[].seen'],
        risk: 'X', describe: 'Put things back, all in one call: the items of `back` from undo.list. For an old version: how "old-version" with its path, copy and seen, and to = null. The present version is kept too.', args: z.strictObject({ files: z.array(item).min(1).max(MOST) }),
        summary: (a) => (a.files.length === 1 ? WORDS[a.files[0]!.how](a.files[0]!) : `Put ${a.files.length} things back on your PC`),
        before: async (a) => keptClosed(a.files.flatMap((f) => (f.to ? [f.path, f.to] : [f.path]))),
        run: async (a, ctx) => manyOutcome('', a, await askPc(cfg.sender, ctx, 'pc.back', a, true, manyDone)), late: (a, said) => manyOutcome('', a, manyDone.parse(said)),
        check: async (a, ctx) => longEnd(cfg.db, ctx, time(), check(a.files, ctx)),
      }),
    },
  }]
}
