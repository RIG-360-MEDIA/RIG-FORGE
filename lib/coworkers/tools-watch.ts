/** Watching a page, a folder or mail from one sender. Each is made only with the person's yes, and looks at once before it is kept. */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { rootJob } from './files'
import { all, list, maybe, N, T } from './gives'
import { appeared } from './look-back'
import { lookAt, type Eyes } from './look-at'
import { pageRefusal } from './refusals'
import { isClosed } from './rights'
import type { Schedules } from './schedules'
import { ComeBack } from './site-manners'
import { defineAction, NotDoneError, type LookContext, type LookedBack, type ToolContext, type ToolDef, type ToolOutcome } from './tools'
import { READS, type Watch, type Watches } from './watches'
import { lookInWords, lookSchema } from './when'

const webAddress = z.string().max(2000).refine((v) => /^https?:\/\//i.test(v) && URL.canParse(v), 'a full web address')
const often = { every: lookSchema.describe('How often to look. Once a day is right for most'), task: z.string().max(4000).nullable().default(null).describe('A job to start each time there is something new, as if said fresh. null = only tell the person') }
const made = all({ id: T, title: maybe(T).describe('what the page calls itself'), next: T })
type Often = { every: z.infer<typeof lookSchema>; task: string | null }
const saying = (what: string, a: Often): string => `${lookInWords(a.every)}: look at ${what}. If there is something new: ${a.task ? a.task.slice(0, 200) : 'tell you'}`

export function watchTools(o: { watches: Watches; schedules: Schedules; eyes: Omit<Eyes, 'now'>; db: CoworkerDb; forgeHosts: readonly string[]; now?: () => number }): ToolDef[] {
  const start = async (c: ToolContext, watch: Watch, a: Often): Promise<ToolOutcome> => {
    const who = { organizationId: c.orgId, userId: c.userId, coworkerId: c.coworkerId }
    if (await o.db.tx((q) => isClosed(q, who, READS[watch.what]))) throw new NotDoneError('closed-for-you')
    // The first look: can it be watched at all, and what does it look like now?
    const first = await lookAt({ ...o.eyes, now: o.now ?? Date.now }, c, watch, null, c.signal).catch((e: unknown) => { throw e instanceof ComeBack ? new NotDoneError('site-is-busy-try-in-a-few-minutes') : e })
    const w = watch.what === 'page' ? { ...watch, title: first.title ?? '' } : watch
    const [job] = await o.db.tx((q) => q<{ modelId: string | null }>(`SELECT "modelId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2`, c.orgId, c.jobId))
    const r = await o.watches.create(c, { watch: w, state: first.state, task: a.task ?? '', rule: a.every, coworkerId: c.coworkerId, modelId: job?.modelId ?? '', projectId: c.projectId })
    if (!r.ok) throw new NotDoneError(r.why)
    const row = (await o.schedules.list(c)).find((s) => s.id === r.id)
    return {
      result: { id: r.id, title: w.what === 'page' ? w.title || null : null, next: r.nextAt.toISOString() }, label: 'private', outsideText: watch.what === 'page',
      ...(row ? { undo: { tool: 'schedules', action: 'pause', args: { schedule: { id: row.id, goal: row.goal } }, still: { status: 'on' } } } : {}),
    }
  }
  const isThere = async (c: LookContext, what: Watch['what'], where: string): Promise<LookedBack> => appeared((await o.schedules.list(c)).some((s) => s.status === 'on' && s.watch?.what === what && s.watch.where === where), c)
  const thenOf = (a: Often): 'tell' | 'job' => (a.task?.trim() ? 'job' : 'tell')
  return [{
    id: 'watch', name: 'Watching for something new', about: 'tell the person, or start a job, when a page, folder or mailbox has something new',
    actions: {
      page: defineAction({
        returns: made, risk: 'C',
        describe: 'Look at a public web page again and again, and tell the person when it really changes. Clocks, counters and adverts do not count. Stop it with schedules.pause.',
        args: z.strictObject({ address: webAddress, words: z.array(z.string().trim().min(2).max(60)).max(10).default([]).describe('Only tell when a changed line has one of these words. Empty = every change'), ...often }),
        summary: (a) => saying(`${a.address}${a.words.length > 0 ? ` for ${a.words.join(', ')}` : ''}`, a),
        refuse: (a) => pageRefusal(a.address, o.forgeHosts),
        outgoing: (a) => [{ kind: 'address', value: a.address }],
        run: (a, c) => start(c, { what: 'page', address: a.address, title: '', words: a.words, then: thenOf(a) }, a),
        check: (a, c) => isThere(c, 'page', a.address),
      }),
      ...(o.eyes.folder ? { folder: defineAction({
        returns: made, risk: 'C', describe: 'Tell the person, or start a job, when a new file comes into one folder on their PC. It looks while the PC is on.',
        args: z.strictObject({ folder: z.string().min(3).max(240).describe('Full path, as pc.list shows it'), ...often }),
        summary: (a) => saying(`the folder ${a.folder}`, a), run: async (a, c) => start(c, { what: 'folder', folder: a.folder, ...(o.eyes.computer ? { computer: await o.eyes.computer(c) } : {}), then: thenOf(a) }, a), check: (a, c) => isThere(c, 'folder', a.folder),
      }) } : {}),
      ...(o.eyes.mail ? { mail: defineAction({
        returns: made, risk: 'C', describe: 'Tell the person when an email comes from one exact address. To start a job from an email, use mailwatch.start: it checks who really sent it.',
        args: z.strictObject({ from: z.email().max(254).transform((v) => v.toLowerCase()), every: often.every }),
        summary: (a) => saying(`your email for messages from ${a.from}`, { every: a.every, task: null }), run: (a, c) => start(c, { what: 'mail', from: a.from, then: 'tell' }, { every: a.every, task: null }), check: (a, c) => isThere(c, 'mail', a.from),
      }) } : {}),
      news: defineAction({
        returns: all({ where: T, when: T, title: T, added: z.array(T), gone: z.array(T), links: list({ text: T, address: T }), files: list({ path: T, bytes: N }), mails: list({ id: T, from: T, subject: T, date: T }) }),
        risk: 'R', describe: 'What was new, when this job was started by a watch.', args: z.strictObject({}), summary: () => 'See what is new',
        run: async (_a, c) => {
          const n = await o.watches.newsFor(c, (await o.db.tx((q) => rootJob(q, c.orgId, c.jobId))) ?? c.jobId)
          if (!n) throw new NotDoneError('no-watch-started-this-job')
          const { what, ...body } = n.body
          return { result: { ...body, when: n.at.toISOString() }, label: what === 'page' ? 'public' : 'private', outsideText: true, known: what === 'page' ? [body.where, ...body.links.map((l) => l.address)] : [],
            // The address stands in the task. The program looked at that page, so it is not a page that was left out.
            ...(what === 'page' ? { cover: { used: [body.where] } } : {}) }
        },
      }),
    },
  }]
}
