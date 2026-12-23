/** Puts the worker together. The start file gives the settings; tests give pretend outside services and use the rest as it is. */
import type { CoworkerDb } from './db'
import { wipeOldPictures } from './files'
import type { ForgeDoor } from './forge'
import { Gate } from './gate'
import type { GoogleDoor } from './google'
import { CommandSender } from './link'
import { ModelDoor, type ModelAsk, type ModelCaller, type ModelRow } from './model-door'
import { Office } from './office'
import { Notes } from './notes'
import { bell } from './notify'
import { MailLook } from './mail-look'
import { MailNotes } from './mail-notes'
import { MailStarts } from './mail-starts'
import { Mates } from './mates'
import { allows, defOf, hasMore, mayAsk, nameOf } from './people'
import { describePlugin } from './plugin-client'
import { Plugins } from './plugins'
import { FairQueue } from './queue'
import { Runner } from './runner'
import { Schedules } from './schedules'
import { socialDoor } from './social'
import { cleanSetups } from './setup-kept'
import { Shown } from './shown'
import { Skills } from './skills'
import { staffOf } from './staff'
import { teamTool } from './team'
import { issueTicket, type TicketClaims, type TicketKeys } from './ticket'
import { ToolRegistry } from './tools'
import { addedTools, lookAtNew } from './tools-added'
import { appTools } from './tools-apps'
import { browserTools } from './tools-browser'
import { fileTools } from './tools-files'
import { forgeTools } from './tools-forge'
import { dayTools } from './tools-day'
import { googleTools } from './tools-google'
import { ReplyWatch } from './reply-watch'
import { mailWatchParts, mailWatchTools } from './tools-mail-watch'
import type { AskModel } from './tools-mail-sort'
import { planTool } from './plan'
import { mathTools } from './tools-math'
import { ownTools } from './tools-own'
import { pcTools } from './tools-pc'
import { personTool } from './tools-person'
import { pictureTools } from './tools-pictures'
import { resultTools } from './tools-results'
import { socialTools } from './tools-social'
import { webTools, type SearchService } from './tools-web'
import { Worker } from './worker'

export interface WorkerParts {
  db: CoworkerDb
  orgIds: readonly string[]
  keys: TicketKeys
  /** Private half of the command key (PKCS8, base64). */
  commandKey: string
  /** Forge's own addresses: coworkers are kept off them in the browser. */
  forgeHosts: readonly string[]
  call: ModelCaller
  search: SearchService
  fetcher: Parameters<typeof webTools>[0]['fetcher']
  forge: ForgeDoor
  google: GoogleDoor
  office: { box: string; readable: readonly string[] }
  /** Jobs at the same time. */
  atOnce: number
  /** Answers one of our own model machines gives at the same time. */
  modelPlaces: number
  /** Turned on only for a model that passed the exam for it (see tests/coworkers-lab/second-look). */
  strictLook?: boolean
  onError: (part: string, error: unknown) => void
}
export interface Crew { registry: ToolRegistry; workers: Worker[]; run: () => Promise<void>; stop: () => void }

export function assemble(p: WorkerParts): Crew {
  const { db, keys } = p
  const sender = new CommandSender({ db, privateKey: p.commandKey })
  const office = new Office(p.office)
  const stillHere = staffOf(p.orgIds)
  const notes = new Notes({ db })
  const schedules = new Schedules({ db, stillHere })
  const mates = new Mates({ db })
  const plugins = new Plugins({ db })
  const starts = new MailStarts({ db, mail: p.google.mail })
  const mailNotes = new MailNotes({ db, mail: p.google.mail, host: p.forgeHosts[0] ?? '' })
  const replies = new ReplyWatch({ db, mail: p.google.mail })
  const mailLook = new MailLook({ db, parts: [starts, replies, mailNotes], stillHere, onError: p.onError })
  // Pictures go through the same model door as everything else. It is made below: a tool only runs later.
  const look: Parameters<typeof pictureTools>[0]['look'] = (ctx, ask) => door.ask(issueTicket({ orgId: ctx.orgId, userId: ctx.userId, projectId: ctx.projectId, coworkerId: ctx.coworkerId, jobId: ctx.jobId }, 'model-door', keys, Date.now()), `look:${ctx.actionId}`, ask)
  const askModel: AskModel = (ctx, key, ask) => door.ask(issueTicket({ orgId: ctx.orgId, userId: ctx.userId, projectId: ctx.projectId, coworkerId: ctx.coworkerId, jobId: ctx.jobId }, 'model-door', keys, Date.now()), key, ask, 'coworker', ctx.signal)
  const registry = new ToolRegistry([
    ...mathTools(), ...ownTools({ notes, schedules, skills: new Skills({ db }), mates, db }), ...webTools({ search: p.search, fetcher: p.fetcher, forgeHosts: p.forgeHosts }), ...browserTools(sender, p.forgeHosts), ...appTools(sender),
    ...fileTools({ db, office }), ...pcTools({ db, sender }), ...pictureTools({ db, look }), ...forgeTools(p.forge, db), ...googleTools(p.google, db, { ask: askModel }), ...dayTools({ google: p.google, db, ask: askModel, more: mailWatchParts({ db, starts }) }), ...mailWatchTools({ google: p.google, db, starts }), ...addedTools({ plugins, fetcher: p.fetcher }), ...socialTools({ plugins, social: socialDoor(p.fetcher), db }), teamTool(db, mayAsk, Date.now, nameOf, hasMore), planTool(db), personTool(), ...resultTools(db),
  ])
  const secondLook = { ask: (who: TicketClaims, key: string, ask: ModelAsk, signal?: AbortSignal) => door.ask(issueTicket(who, 'model-door', keys, Date.now()), key, ask, 'coworker', signal), strict: p.strictLook ?? false }
  const gate = new Gate({ db, tools: registry, keys, stillHere, secondLook, oddResult: (tool, trouble) => p.onError(`tool ${tool}`, new Error(`gave another form than it says: ${trouble}`)), mayUse: async (id, tool, action, who) => { const c = await mates.find(who, id); return c !== null && allows(c, tool, action) } })
  const lines = new Map<string, FairQueue>()
  /** Two models on one machine share its line. */
  const queueFor = (m: ModelRow): FairQueue | null => {
    if (!m.isPrivate) return null
    const machine = new URL(m.address).host
    if (!lines.has(machine)) lines.set(machine, new FairQueue(p.modelPlaces))
    return lines.get(machine)!
  }
  const door = new ModelDoor({ db, keys, call: p.call, queueFor })
  const workers = Array.from({ length: p.atOnce }, (_, i) => new Worker({
    jobsOnly: i > 0, db, gate, door, schedules, lookAtNew: () => lookAtNew(plugins, (x) => describePlugin(x, p.fetcher)), tidy: async () => { await notes.clean(); await starts.clean(); await mailNotes.clean(); await replies.clean(); await new Shown({ db }).clean(); await wipeOldPictures(db); await db.tx((q) => cleanSetups(q, new Date())) }, onError: p.onError,
    runner: new Runner({ db, gate, door, keys, notify: bell, coworker: async (orgId, id, userId) => { const c = await mates.find({ orgId, userId }, id); return c && defOf(c, registry) }, onError: (jobId, e) => p.onError(`job ${jobId}`, e) }),
  }))
  return { registry, workers, // Looking at emails has its own round, so that a slow Google never holds up a job.
    run: async () => { await Promise.all([...workers.map((w) => w.keepGoing()), mailLook.keepGoing()]) }, stop: () => { for (const w of workers) w.stop(); mailLook.stop() } }
}
