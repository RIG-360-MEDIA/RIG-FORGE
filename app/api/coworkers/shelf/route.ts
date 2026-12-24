import { z } from 'zod'

import { blanksIn, blanksOf } from '@/lib/coworkers/blanks'
import { pinSkill, proposals, putBack, setState, skillShelf, versionsOf } from '@/lib/coworkers/skill-book'
import { dropSkillFile, keepWithSkill, skillFiles } from '@/lib/coworkers/skill-files'
import { startTrial, trialOf, useSkill } from '@/lib/coworkers/skill-trial'
import { skillsFor } from '@/lib/coworkers/skills'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Every skill this person may use with how it went, and those that wait for a yes. `?skill=`: one with its versions and files. */
export const GET = route(async (c, _body, _params, request) => c.db.tx(async (q) => {
  const one = request.nextUrl.searchParams.get('skill')
  const all = await skillsFor(q, c.who)
  if (one !== null) {
    const s = all.find((x) => x.skillId === one)
    return s ? { name: s.name, useWhen: s.useWhen, steps: s.steps, blanks: blanksIn(s.steps), fields: blanksOf(s.steps), versions: await versionsOf(q, c.who, one), files: await skillFiles(q, c.who, s.name) } : refused('not-found', 404)
  }
  const waiting = await proposals(q, c.who)
  const when = new Map(all.map((s) => [s.skillId, s]))
  return {
    shelf: (await skillShelf(q, c.who)).map((s) => ({ ...s, useWhen: when.get(s.skillId)?.useWhen ?? '', coworker: when.get(s.skillId)?.coworker ?? null, blanks: blanksIn(when.get(s.skillId)?.steps ?? ''), fields: blanksOf(when.get(s.skillId)?.steps ?? '') })),
    waiting: await Promise.all(waiting.map(async (p) => ({ ...p, trial: await trialOf(q, c.who, p.id) }))),
  }
}))

const id = z.string().min(1).max(100)
const body = z.discriminatedUnion('what', [
  z.object({ what: z.literal('state'), id, state: z.enum(['in-use', 'off']) }).strict(),
  z.object({ what: z.literal('pin'), id, pinned: z.boolean() }).strict(),
  z.object({ what: z.literal('back'), id, no: z.int().min(1) }).strict(),
  z.object({ what: z.literal('try'), id, jobIds: z.array(id).max(5).nullable() }).strict(),
  z.object({ what: z.literal('use'), id, seen: z.string().max(8000), anyway: z.boolean() }).strict(),
  z.object({ what: z.enum(['keep-file', 'drop-file']), id, fileId: id }).strict(),
])
export const POST = route(async (c, b) => {
  const said = (ok: boolean) => (ok ? { ok: true } : refused('not-found', 404))
  if (b.what === 'state') return said(await c.db.tx((q) => setState(q, c.who, b.id, b.state, new Date())))
  if (b.what === 'pin') return said(await c.db.tx((q) => pinSkill(q, c.who, b.id, b.pinned)))
  if (b.what === 'drop-file') return said(await c.db.tx((q) => dropSkillFile(q, c.who, b.id, b.fileId)))
  const r = b.what === 'back' ? await putBack(c.db, c.who, b.id, b.no) : b.what === 'try' ? await startTrial(c.db, c.who, b.id, b.jobIds) : b.what === 'use' ? await useSkill(c.db, c.who, b.id, b.seen, b.anyway) : await keepWithSkill(c.db, c.who, b.id, b.fileId)
  return r.ok ? { ok: true } : refused(r.why, r.why === 'not-found' ? 404 : 409)
}, body)
