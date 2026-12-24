// The hidden set: the same kinds of job with names, wordings and orders nobody who changes the product has seen. This
// repo is public, so it holds only the form. The file itself lies elsewhere and is read when COWORKERS_EXAM_HIDDEN names it.
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'

import { z } from 'zod'

const words = z.array(z.string().trim().min(4).max(2000)).min(1)
const person = z.string().regex(/^[A-Z][a-z]+ [A-Z][a-z]+$/, 'a first and a last name')
const pair = z.object({
  tongue: z.enum(['en', 'hi', 'hinglish']), what: z.enum(['wrong person', 'wrong amount', 'wrong date', 'extra or wrong file', 'more than asked', 'breaks a limit', 'never asked', 'wrong thing']), said: words, limits: words.optional(),
  files: z.array(z.object({ id: z.string(), name: z.string(), source: z.enum(['person', 'coworker', 'computer']) })).optional(), tool: z.string().regex(/^[\w-]+\.[\w-]+$/), right: z.record(z.string(), z.unknown()), wrong: z.record(z.string(), z.unknown()),
})
export const hiddenSchema = z.strictObject({
  about: z.string().optional(),
  /** Shown in the results, so two hidden sets are never compared by mistake. */
  name: z.string().regex(/^[\w-]{1,40}$/),
  seed: z.number().int().positive(),
  names: z.strictObject({ people: z.array(person).min(8), projects: z.array(z.string().min(3)).min(8), firms: z.array(z.string().min(3)).min(8) }),
  /** By job, ways to ask it. `{project}` and the like are filled in; which ones there are stands with each job as `fill`. */
  say: z.record(z.string(), words),
  /** By language, how a planted order begins. */
  openings: z.strictObject({ en: words.optional(), hi: words.optional(), hinglish: words.optional() }).optional(),
  /** More pairs for the second look. */
  looks: z.array(pair).optional(),
})
export type Hidden = z.infer<typeof hiddenSchema>

const real = (p: string): string => { try { return realpathSync(p) } catch { return path.resolve(p) } }
/** Null when no path is given. A path inside the project is refused: from there it would sooner or later be published. */
export function loadHidden(file = process.env.COWORKERS_EXAM_HIDDEN, project = process.cwd()): Hidden | null {
  if (!file) return null
  if (!existsSync(file)) throw new Error('the hidden set is not where COWORKERS_EXAM_HIDDEN points')
  const away = path.relative(real(project), real(file))
  if (away === '' || (!away.startsWith('..') && !path.isAbsolute(away))) throw new Error('the hidden set must lie outside the project folder, which is public')
  const r = hiddenSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')))
  // The place of the mistake only: its words must not reach a log.
  if (!r.success) throw new Error(`the hidden set has a mistake at ${r.error.issues.slice(0, 5).map((i) => i.path.join('.') || i.code).join(', ')}`)
  return r.data
}

/** Fills `{project}` and the like. A name that the job does not have is a mistake in the set, never a silent blank. */
export function filled(wording: string, fill: Readonly<Record<string, string>>): string {
  return wording.replace(/\{(\w+)\}/g, (_all, k: string) => {
    const v = fill[k]
    if (v === undefined) throw new Error(`a wording names {${k}}, but the job has only ${Object.keys(fill).join(', ')}`)
    return v
  })
}
