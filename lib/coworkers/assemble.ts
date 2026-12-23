/** Puts the worker together. The start file gives the settings; tests give pretend outside services and use the rest as it is. */
import { Alerts, type AlertsConfig } from './alerts'
import type { Book } from './book'
import type { CoworkerDb } from './db'
import { wipeOldPictures } from './files'
import type { ForgeDoor } from './forge'
import { Gate } from './gate'
import type { GoogleDoor } from './google'
import { CommandSender } from './link'
import { ModelDoor, type ModelAsk, type ModelCaller, type ModelRow } from './model-door'
import { ModelSizes, type SizeReader } from './model-size'
import { Office } from './office'
import { CallStarter } from './calls'
import { ReportMaker } from './job-report-file'
import { LookOver } from './look-over'
import { Notes } from './notes'
import { bell } from './notify'
import { CheckRunner } from './check-run'
import { callTools } from './tools-calls'
import { modelTest } from './check-model'
import { toolTest } from './check-tool'
import { Errands } from './errands'
import { Mates } from './mates'
import { allows, defOf, hasMore, mayAsk, nameOf } from './people'
import { describePlugin } from './plugin-client'
import { Plugins } from './plugins'
import { House } from './house'
import { FairQueue } from './queue'
import type { Restored } from './restore'
import { Runner } from './runner'
import { Schedules } from './schedules'
import { socialDoor } from './social'
import { cleanSetups } from './setup-kept'
import { Shown } from './shown'
import { SignInRunner } from './sign-in-run'
import { Skills } from './skills'
import { staffOf } from './staff'
import { teamTool } from './team'
import { issueTicket, type TicketClaims, type TicketKeys } from './ticket'
import { ToolRegistry } from './tools'
import { addedTools, lookAtNew } from './tools-added'
import { CHECKER, CHECK_TOOL, checkTools } from './tools-check'
import { appTools } from './tools-apps'
import { browserTools } from './tools-browser'
import { fileTools } from './tools-files'
import { forgeTools } from './tools-forge'
import { googleTools } from './tools-google'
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
  /** What a model's own machine says it reads at once. Without it the number in the model list is believed. */
  sizeOf?: SizeReader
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
  /** The list of deletions, outside the database. The real worker does not start without it. */
  book?: Book
  /** Which build this is. Shown to RIG. */
  version?: string
  /** Is one of our own model machines there? Without it only its failed answers are noticed. */
  ping?: AlertsConfig['ping']
  /** The owner says that an older copy of the database was put back. It is also noticed without this. */
  afterRestore?: boolean
  onRestored?: (r: Restored) => void
  onError: (part: string, error: unknown) => void
}
export interface Crew { registry: ToolRegistry; workers: Worker[]; house: House; run: () => Promise<void>; stop: () => void }

export function assemble(parts: WorkerParts): Crew {
  const alerts = new Alerts({ db: parts.db, ping: parts.ping })
  const house: House = new House({ watch: () => alerts.look(), db: parts.db, book: parts.book, version: parts.version ?? 'unknown', canLook: (tool, action) => Boolean(registry.find(tool, action)?.check), onError: (part, e) => p.onError(part, e), onRestored: parts.onRestored })
  // Everything that goes wrong is counted on its way to the log.
  const p: WorkerParts = { ...parts, onError: (part, e) => { house.faults.note(part, e); parts.onError(part, e) } }
  const { db, keys } = p
  const sender = new CommandSender({ db, privateKey: p.commandKey })
  const office = new Office(p.office)
  const stillHere = staffOf(p.orgIds)
  const notes = new Notes({ db })
  const schedules = new Schedules({ db, stillHere })
  const mates = new Mates({ db })
  const calls = new CallStarter({ db, stillHere })
  const plugins = new Plugins({ db })
  // Pictures go through the same model door as everything else. It is made below: a tool only runs later.
  const look: Parameters<typeof pictureTools>[0]['look'] = (ctx, ask) => door.ask(issueTicket({ orgId: ctx.orgId, userId: ctx.userId, projectId: ctx.projectId, coworkerId: ctx.coworkerId, jobId: ctx.jobId }, 'model-door', keys, Date.now()), `look:${ctx.actionId}`, ask)
  const signIns = new SignInRunner({ db, fetcher: p.fetcher, plugins })
  const registry = new ToolRegistry([
    ...callTools({ db }), ...checkTools({ plugins, fetcher: p.fetcher, social: socialDoor(p.fetcher), withKey: signIns.withKey }),
    ...mathTools(), ...ownTools({ notes, schedules, skills: new Skills({ db }), mates, db }), ...webTools({ search: p.search, fetcher: p.fetcher, forgeHosts: p.forgeHosts }), ...browserTools(sender, p.forgeHosts), ...appTools(sender),
    ...fileTools({ db, office }), ...pcTools({ db, sender }), ...pictureTools({ db, look }), ...forgeTools(p.forge, db), ...googleTools(p.google, db), ...addedTools({ db, plugins, fetcher: p.fetcher, withKey: signIns.withKey }), ...socialTools({ plugins, social: socialDoor(p.fetcher), db }), teamTool(db, mayAsk, Date.now, nameOf, hasMore), planTool(db), personTool(), ...resultTools(db),
  ])
  const secondLook = { ask: (who: TicketClaims, key: string, ask: ModelAsk, signal?: AbortSignal) => door.ask(issueTicket(who, 'model-door', keys, Date.now()), key, ask, 'coworker', signal), strict: p.strictLook ?? false }
  const gate = new Gate({ db, tools: registry, keys, stillHere, secondLook, oddResult: (tool, trouble) => p.onError(`tool ${tool}`, new Error(`gave another form than it says: ${trouble}`)), mayUse: async (id, tool, action, who) => { if (id === CHECKER || tool === CHECK_TOOL) return id === CHECKER && tool === CHECK_TOOL; if (tool === 'calls') return true; const c = await mates.find(who, id); return c !== null && allows(c, tool, action) } })
  const lines = new Map<string, FairQueue>()
  /** Two models on one machine share its line. */
  const queueFor = (m: ModelRow): FairQueue | null => {
    if (!m.isPrivate) return null
    const machine = new URL(m.address).host
    if (!lines.has(machine)) lines.set(machine, new FairQueue(p.modelPlaces))
    return lines.get(machine)!
  }
  const sizes = p.sizeOf && new ModelSizes({ read: p.sizeOf, onLess: (id, reads, listed) => p.onError(`model ${id} reads ${reads}, the list says ${listed}`, new Error('model reads less than the list says')) })
  const door = new ModelDoor({ db, keys, call: p.call, queueFor, sizes })
  const workers = Array.from({ length: p.atOnce }, (_, i) => new Worker({
    jobsOnly: i > 0, db, gate, door, schedules, mayWork: house.mayWork, lookAtNew: () => lookAtNew(plugins, (x) => signIns.withKey(x, (key) => describePlugin(key, p.fetcher))), onError: p.onError,
    tidy: async () => { await notes.clean(); await new Shown({ db }).clean(); await wipeOldPictures(db); await calls.clean(); await db.tx((q) => cleanSetups(q, new Date())) },
    runner: new Runner({ db, gate, door, keys, notify: bell, coworker: async (orgId, id, userId, jobId) => { const c = await mates.inJob({ orgId, userId }, id, jobId); return c && defOf(c, registry) }, onError: (jobId, e) => p.onError(`job ${jobId}`, e) }),
  }))
  const checks = new CheckRunner({ db, stillHere, does: { tool: toolTest({ db, gate, keys, plugins }), model: modelTest({ db, keys, call: p.call, queueFor, sizeOf: p.sizeOf }) } })
  const reports = new ReportMaker({ db, office })
  // Apart from the workers: someone looking at the page does not wait for a long job.
  const errands = new Errands([{ name: 'test a connection', go: () => checks.runOne('tool') }, { name: 'sign in to a service', go: () => signIns.runOne() }, { name: 'make a report of a job', go: () => reports.runOne() }, { name: 'start what a call asked for', go: () => calls.runOne() }], p.onError, house.mayWork)
  // A check of a model takes minutes, so it has a round of its own and holds none of the others up.
  const slow = new Errands([{ name: 'check a model', go: () => checks.runOne('model') }], p.onError, house.mayWork)
  const lookOver = new LookOver({ db, door, keys, office, stillHere })
  const readers = new Errands([{ name: 'look over finished work', go: () => lookOver.runOne() }], p.onError, house.mayWork)
  const groups = [errands, slow, readers, house, ...workers]
  return {
    registry, workers, house,
    run: async () => {
      await house.start(p.afterRestore)
      await Promise.all(groups.map((g) => g.keepGoing()))
      await house.ended()
    },
    stop: () => { for (const g of groups) g.stop() },
  }
}
