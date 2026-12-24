import { z } from 'zod'

import { Keep } from '@/lib/coworkers/keep'
import { dropTalk } from '@/lib/coworkers/take-away'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const days = z.number().int().min(1).max(100_000)
const n = z.number().int().min(0)
const id = z.string().min(1).max(100)
const times = z.object({ talkDays: days.nullable(), stepDays: days, pictureDays: days, fileDays: days.nullable(), recordDays: days }).strict()
const body = z.discriminatedUnion('what', [
  z.object({ what: z.literal('try'), times }).strict(),
  z.object({ what: z.literal('set'), times, seen: z.object({ talks: n, steps: n, pictures: n, files: n, lines: n }).strict() }).strict(),
  z.object({ what: z.literal('hold'), scope: z.enum(['job', 'person', 'firm']), target: z.string().max(100), why: z.string().max(300) }).strict(),
  z.object({ what: z.literal('release'), id }).strict(),
  z.object({ what: z.literal('drop'), jobId: id }).strict(),
])

/** How long things are kept, and what is kept on purpose. */
export const GET = route(async (c) => new Keep({ db: c.db }).show(c.who))
/** `try`: how much would go. `set`: from now on. `hold`: this stays. `release`: it may go again. `drop`: delete a talk of one's own. */
export const POST = route(async (c, b) => {
  const keep = new Keep({ db: c.db })
  const r = b.what === 'try' ? await keep.preview(c.who, b.times) : b.what === 'set' ? await keep.set(c.who, b.times, b.seen) : b.what === 'hold' ? await keep.hold(c.who, b)
    : b.what === 'release' ? await keep.release(c.who, b.id) : await dropTalk(c.db, c.who, b.jobId)
  return r.ok ? r : refused(r.why, r.why === 'not-allowed' ? 403 : r.why === 'not-found' ? 404 : 409)
}, body)
