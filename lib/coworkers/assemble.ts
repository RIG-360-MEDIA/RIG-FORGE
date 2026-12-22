/** Puts the worker together. The start file gives the settings; tests give pretend outside services and use the rest as it is. */
import type { CoworkerDb } from './db'
import type { ForgeDoor } from './forge'
import { Gate } from './gate'
import type { GoogleDoor } from './google'
import { CommandSender } from './link'
import { ModelDoor, type ModelCaller, type ModelRow } from './model-door'
import { Office } from './office'
import { defFor, mayAsk, mayUse, nameOf } from './people'
import { FairQueue } from './queue'
import { Runner } from './runner'
import { staffOf } from './staff'
import { teamTool } from './team'
import type { TicketKeys } from './ticket'
import { ToolRegistry } from './tools'
import { appTools } from './tools-apps'
import { browserTools } from './tools-browser'
import { fileTools } from './tools-files'
import { forgeTools } from './tools-forge'
import { googleTools } from './tools-google'
import { mathTools } from './tools-math'
import { pcTools } from './tools-pc'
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
  onError: (part: string, error: unknown) => void
}
export interface Crew { registry: ToolRegistry; workers: Worker[]; run: () => Promise<void>; stop: () => void }

export function assemble(p: WorkerParts): Crew {
  const { db, keys } = p
  const sender = new CommandSender({ db, privateKey: p.commandKey })
  const office = new Office(p.office)
  const registry = new ToolRegistry([
    ...mathTools(), ...webTools({ search: p.search, fetcher: p.fetcher, forgeHosts: p.forgeHosts }), ...browserTools(sender, p.forgeHosts), ...appTools(sender),
    ...fileTools({ db, office }), ...pcTools({ db, sender }), ...forgeTools(p.forge, db), ...googleTools(p.google, db), teamTool(db, mayAsk, Date.now, nameOf),
  ])
  const gate = new Gate({ db, tools: registry, keys, mayUse, stillHere: staffOf(p.orgIds) })
  const lines = new Map<string, FairQueue>()
  /** Two models on one machine share its line. */
  const queueFor = (m: ModelRow): FairQueue | null => {
    if (!m.isPrivate) return null
    const machine = new URL(m.address).host
    if (!lines.has(machine)) lines.set(machine, new FairQueue(p.modelPlaces))
    return lines.get(machine)!
  }
  const door = new ModelDoor({ db, keys, call: p.call, queueFor })
  const workers = Array.from({ length: p.atOnce }, () => new Worker({
    db, gate, door, onError: p.onError,
    runner: new Runner({ db, gate, door, keys, coworker: async (_org, id) => defFor(id, registry), onError: (jobId, e) => p.onError(`job ${jobId}`, e) }),
  }))
  return { registry, workers, run: async () => { await Promise.all(workers.map((w) => w.keepGoing())) }, stop: () => { for (const w of workers) w.stop() } }
}
