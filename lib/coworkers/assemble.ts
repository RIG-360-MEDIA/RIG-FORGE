/** Puts the worker together. The start file gives the settings; tests give pretend outside services and use the rest as it is. */
import type { CoworkerDb } from './db'
import { wipeOldPictures } from './files'
import type { ForgeDoor } from './forge'
import { Gate } from './gate'
import type { GoogleDoor } from './google'
import { KeptPages } from './kept'
import { CommandSender } from './link'
import { ModelDoor, type ModelAsk, type ModelCaller, type ModelRow } from './model-door'
import { Office } from './office'
import { Notes } from './notes'
import { pageOpener, type PdfReader } from './open-page'
import { Mates } from './mates'
import { allows, defOf, hasMore, mayAsk, nameOf } from './people'
import { describePlugin } from './plugin-client'
import { Plugins } from './plugins'
import { FairQueue } from './queue'
import type { AskReader } from './reader'
import { Runner } from './runner'
import { Schedules } from './schedules'
import { socialDoor } from './social'
import { cleanSetups } from './setup-kept'
import { Shown } from './shown'
import { Skills } from './skills'
import { staffOf } from './staff'
import { teamTool } from './team'
import { issueTicket, type TicketClaims, type TicketKeys } from './ticket'
import { turnEnded } from './turns'
import { ToolRegistry } from './tools'
import { addedTools, lookAtNew } from './tools-added'
import { appTools } from './tools-apps'
import { browserTools } from './tools-browser'
import { fileTools, fileWords } from './tools-files'
import { forgeTools } from './tools-forge'
import { googleTools } from './tools-google'
import { planTool } from './plan'
import { mathTools } from './tools-math'
import { ownTools } from './tools-own'
import { folderLook, pcTools } from './tools-pc'
import { personTool } from './tools-person'
import { pictureTools } from './tools-pictures'
import { resultTools } from './tools-results'
import { socialTools } from './tools-social'
import { reviewTool } from './tools-review'
import { watchTools } from './tools-watch'
import { webTools, type SearchService } from './tools-web'
import { SiteManners } from './site-manners'
import { Watcher } from './watcher'
import { mailLook } from './tools-google'
import { pageRefusal } from './refusals'
import { Watches } from './watches'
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
  const schedules = new Schedules({ db, stillHere, onError: p.onError })
  const mates = new Mates({ db })
  const plugins = new Plugins({ db })
  // Pictures go through the same model door as everything else. It is made below: a tool only runs later.
  const look: Parameters<typeof pictureTools>[0]['look'] = (ctx, ask) => door.ask(issueTicket({ orgId: ctx.orgId, userId: ctx.userId, projectId: ctx.projectId, coworkerId: ctx.coworkerId, jobId: ctx.jobId }, 'model-door', keys, Date.now()), `look:${ctx.actionId}`, ask)
  const ask: AskReader = (ctx, key, question) => door.ask(issueTicket({ orgId: ctx.orgId, userId: ctx.userId, projectId: ctx.projectId, coworkerId: ctx.coworkerId, jobId: ctx.jobId }, 'model-door', keys, Date.now()), key, question, undefined, ctx.signal)
  const kept = new KeptPages({ db })
  const readPdf: PdfReader = async (bytes, signal) => { const r = await office.open({ do: 'read', type: 'pdf', bytes }, signal); return r.ok ? { ok: true, text: String(r.value.text ?? ''), notes: Array.isArray(r.value.notes) ? r.value.notes.map(String) : [] } : r }
  // Pages, folders and mail that are watched: seen through the same doors as everything else.
  const [watches, manners] = [new Watches({ db }), new SiteManners({ db, fetcher: p.fetcher })]
  const eyes = { opener: pageOpener({ fetcher: p.fetcher, readPdf, calm: true, usable: (a) => pageRefusal(a, p.forgeHosts) === null }), manners, folder: folderLook(sender), mail: mailLook(p.google) }
  const watcher = new Watcher({ db, eyes, stillHere, onError: p.onError })
  const registry = new ToolRegistry([
    ...mathTools(), ...ownTools({ notes, schedules, skills: new Skills({ db }), mates, db }), ...watchTools({ watches, schedules, eyes, db, forgeHosts: p.forgeHosts }), ...webTools({ search: p.search, fetcher: p.fetcher, forgeHosts: p.forgeHosts, kept, readPdf, ask, db }), ...browserTools(sender, p.forgeHosts), ...appTools(sender),
    ...fileTools({ db, office }), ...pcTools({ db, sender }), ...pictureTools({ db, look }), ...forgeTools(p.forge, db), ...googleTools(p.google, db, ask), ...addedTools({ plugins, fetcher: p.fetcher }), ...socialTools({ plugins, social: socialDoor(p.fetcher), db }), teamTool(db, mayAsk, Date.now, nameOf, hasMore), planTool(db), personTool(), ...resultTools(db), reviewTool({ db, ask, words: fileWords({ db, office }) }),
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
    jobsOnly: i > 0, db, gate, door, schedules, watcher, lookAtNew: () => lookAtNew(plugins, (x) => describePlugin(x, p.fetcher)), tidy: async () => { await notes.clean(); await new Shown({ db }).clean(); await wipeOldPictures(db); await kept.clean(); await watches.clean(); await manners.clean(); await db.tx((q) => cleanSetups(q, new Date())) }, onError: p.onError,
    runner: new Runner({ db, gate, door, keys, notify: turnEnded, review: true, coworker: async (orgId, id, userId) => { const c = await mates.find({ orgId, userId }, id); return c && defOf(c, registry) }, onError: (jobId, e) => p.onError(`job ${jobId}`, e) }),
  }))
  return { registry, workers, run: async () => { await Promise.all(workers.map((w) => w.keepGoing())) }, stop: () => { watcher.stop(); for (const w of workers) w.stop() } }
}
