/** Puts the worker together. The start file gives the settings; tests give pretend outside services and use the rest as it is. */
import { Alerts, type AlertsConfig } from './alerts'
import { Autodesk } from './autodesk'
import { AutodeskKeys } from './autodesk-keys'
import type { AutodeskApp } from './autodesk-sign-in'
import type { Book } from './book'
import { computerFor } from './computers'
import type { CodeBox } from './code-box'
import type { CoworkerDb } from './db'
import { boxOf } from './file-kinds'
import { readWanted } from './file-words'
import { wipeOldPictures } from './files'
import { readersFor } from './readers'
import { modelReader } from './scans'
import { WebScans } from './web-scans'
import { tidyOne } from './dictation-run'
import { Ear, wipeRecordings } from './recordings'
import type { SpeechPlace } from './speech'
import type { ForgeDoor } from './forge'
import { BrowserDoor } from './browser-door'
import { BrowserEnds } from './browser-ends'
import { BrowserHands } from './browser-hands'
import { Recipes } from './browser-recipes'
import { SiteSignIns } from './browser-signins'
import { Gate } from './gate'
import type { GoogleDoor } from './google'
import { KeptPages } from './kept'
import { CommandSender } from './link'
import { AskChanged, ModelDoor, type ModelAsk, type ModelCaller } from './model-door'
import { ModelSizes, type SizeReader } from './model-size'
import { Office } from './office'
import { memoryCare } from './memory-care'
import { alsoPromises } from './promise-find'
import { forgetById } from './memory-forget'
import { CallStarter } from './calls'
import { ReportMaker } from './job-report-file'
import { LookOver } from './look-over'
import { Notes } from './notes'
import { answerAside } from './aside-answer'
import { suggestAction } from './offer-work'
import { Offers } from './offers'
import { GoogleLook } from './google-look'
import { MailLook } from './mail-look'
import { MailNotes } from './mail-notes'
import { MailStarts } from './mail-starts'
import { CheckRunner } from './check-run'
import { callTools } from './tools-calls'
import { modelTest } from './check-model'
import { ModelLooks } from './model-look'
import { afterModelCheck } from './model-passed'
import { toolTest } from './check-tool'
import { COMPARE_RULES, COMPARE_TOOLS, COMPARER } from './compare'
import { Errands } from './errands'
import { pageOpener, type PdfReader } from './open-page'
import { Mates } from './mates'
import type { Person } from './passkeys'
import { allows, defOf, hasMore, mayAsk, nameOf } from './people'
import { describePlugin } from './plugin-client'
import { Plugins } from './plugins'
import { House } from './house'
import { machineLines } from './queue'
import type { Restored } from './restore'
import { Runner, type CoworkerDef } from './runner'
import { Schedules } from './schedules'
import { socialDoor } from './social'
import { cleanSetups } from './setup-kept'
import { Shown } from './shown'
import { Graph } from './graph'
import { MicrosoftKeys } from './microsoft-keys'
import { oneDrive } from './onedrive'
import { oneDriveTools } from './tools-onedrive'
import { twoAccounts } from './two-accounts'
import { SignInRunner } from './sign-in-run'
import { Skills } from './skills'
import { staffOf } from './staff'
import { wakeForNewMonth } from './stand-still'
import { teamTool } from './team'
import { issueTicket, type TicketKeys, type TicketSubject } from './ticket'
import { turnEnded } from './turns'
import { withdrawAction } from './card-aside'
import { ToolRegistry } from './tools'
import { addedNames, addedTools, lookAtNew, withAdded } from './tools-added'
import { CHECKER, CHECK_TOOL, checkTools } from './tools-check'
import { appTools } from './tools-apps'
import { autodeskTools } from './tools-autodesk'
import { browserTools } from './tools-browser'
import { fileTools, fileWords } from './tools-files'
import { codeTools } from './tools-code'
import { tableTools } from './tools-tables'
import { forgeTools } from './tools-forge'
import { dayTools } from './tools-day'
import { googleTools } from './tools-google'
import { ReplyWatch } from './reply-watch'
import { mailWatchParts, mailWatchTools } from './tools-mail-watch'
import { planTool } from './plan'
import { mathTools } from './tools-math'
import { folderTools } from './tools-folder'
import { ownTools } from './tools-own'
import { computerTools } from './tools-computers'
import { folderLook, pcTools } from './tools-pc'
import { undoTools } from './tools-undo'
import { windowActions } from './tools-window'
import { personTool } from './tools-person'
import { pictureTools } from './tools-pictures'
import { resultTools } from './tools-results'
import { recipeTools } from './tools-recipes'
import { siteTools } from './tools-site'
import { socialTools } from './tools-social'
import { wordsFrom } from './library-words'
import { standingRound } from './standing-round'
import { libraryTools } from './tools-library'
import { registerTools } from './tools-registers'
import { boardTools } from './tools-board'
import { standingTools } from './tools-standing'
import { reviewTool } from './tools-review'
import { watchTools } from './tools-watch'
import { webTools, type SearchService } from './tools-web'
import { SiteManners } from './site-manners'
import { Watcher } from './watcher'
import { mailLook } from './tools-google'
import { pageRefusal } from './refusals'
import { Watches } from './watches'
import { Worker } from './worker'
import { weekOfWatching } from './would-have'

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
  /** A service that keeps old pages. Null or left out: no copies. */
  copiesUrl?: string | null
  /** The box for small programs. Handed in only when its walls stood when they were tried. */
  code?: { box: CodeBox; has: readonly string[] } | null
  fetcher: Parameters<typeof webTools>[0]['fetcher']
  forge: ForgeDoor
  google: GoogleDoor
  /** Forge's number and secret at Microsoft. Left out or empty: Microsoft is not set up. */
  microsoft?: { clientId: string; clientSecret: string }
  /** Forge's own number at Autodesk. Null or left out: the tools say that it is not set up. */
  autodesk?: AutodeskApp | null
  office: { box: string; readable: readonly string[] }
  /** Where the coworkers' own browser program runs. Null: only the person's Chrome can be used. */
  ownBrowser?: string | null
  /** Locks the sign-ins people keep for their coworkers. */
  signInSecret?: string
  /** The speech program on our own machine, for long recordings. */
  speech?: SpeechPlace | null
  /** Jobs at the same time. */
  atOnce: number
  /** Answers one of our own model machines gives at the same time. */
  modelPlaces: number
  /** Turned on only for a model that passed the exam for it (see tests/coworkers-lab/second-look). */
  strictLook?: boolean
  /** The list of deletions, outside the database. The real worker does not start without it. */
  book?: Book
  /** Which build this is (see coworkers/worker/version.ts). Shown to RIG, and kept with each job. */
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
  const house: House = new House({ forget: forgetById, watch: () => alerts.look(), db: parts.db, book: parts.book, version: parts.version ?? 'unknown', canLook: (tool, action) => Boolean(registry.find(tool, action)?.check), onError: (part, e) => p.onError(part, e), onRestored: parts.onRestored })
  // Everything that goes wrong is counted on its way to the log.
  const p: WorkerParts = { ...parts, onError: (part, e) => { house.faults.note(part, e); parts.onError(part, e) } }
  const { db, keys } = p
  const sender = new CommandSender({ db, privateKey: p.commandKey })
  const office = new Office(p.office)
  const stillHere = staffOf(p.orgIds)
  const notes = new Notes({ db })
  const schedules = new Schedules({ db, stillHere, onError: p.onError })
  const mates = new Mates({ db })
  const calls = new CallStarter({ db, stillHere })
  const plugins = new Plugins({ db })
  const starts = new MailStarts({ db, mail: p.google.mail })
  const mailNotes = new MailNotes({ db, mail: p.google.mail, host: p.forgeHosts[0] ?? '' })
  const replies = new ReplyWatch({ db, mail: p.google.mail })
  const mailRound = new MailLook({ db, parts: [starts, replies, mailNotes], stillHere, mayWork: house.mayWork, onError: p.onError })
  const googleRound = new GoogleLook({ db, google: p.google, stillHere, mayWork: house.mayWork, onError: p.onError })
  // Pictures go through the same model door as everything else. It is made below: a tool only runs later.
  const microsoft = new MicrosoftKeys({ db, fetcher: p.fetcher, clientId: p.microsoft?.clientId ?? '', clientSecret: p.microsoft?.clientSecret ?? '', lockSecret: p.signInSecret ?? '' })
  const graph = new Graph({ fetcher: p.fetcher, keys: microsoft })
  // What coworkers do goes through the account the person chose. The rounds above, which look by themselves, know only Google.
  const accounts = twoAccounts({ google: p.google, graph, db, setUp: microsoft.setUp })
  const siteSignIns = new SiteSignIns({ db, secret: p.signInSecret ?? '' })
  const recipes = new Recipes({ db })
  const ownBrowser = p.ownBrowser ? new BrowserDoor('worker', { url: p.ownBrowser, privateKey: p.commandKey }) : null
  const hands = new BrowserHands(ownBrowser, sender, siteSignIns, db)
  // Not held up by anything, also not while no job may run: closing is always allowed.
  const ends = new BrowserEnds({ db, door: ownBrowser, signIns: siteSignIns, stillHere, onError: p.onError })
  const browserEnds = new Errands([{ name: 'close what is over in the browser', go: () => ends.go() }], p.onError)
  const { closed: ask, open: askOpen, look } = readersFor({ db, ask: (who, key, question, signal) => door.ask(issueTicket(who, 'model-door', keys, Date.now()), key, question, undefined, signal) })
  const kept = new KeptPages({ db })
  const webScans = new WebScans({ office, reader: modelReader(askOpen), now: Date.now })
  const readPdf: PdfReader = async (bytes, signal, type = 'pdf', who) => {
    const r = await office.open({ do: 'read', type: boxOf(type), bytes }, signal)
    if (!r.ok) return r
    const plain = { text: String(r.value.text ?? ''), notes: Array.isArray(r.value.notes) ? r.value.notes.map(String) : [] }
    return { ok: true, ...(type === 'pdf' ? await webScans.read(bytes, plain, who && { ...who, signal }) : plain) }
  }
  // Pages, folders and mail that are watched: seen through the same doors as everything else.
  const [watches, manners] = [new Watches({ db }), new SiteManners({ db, fetcher: p.fetcher })]
  const eyes = { opener: pageOpener({ fetcher: p.fetcher, readPdf, calm: true, usable: (a) => pageRefusal(a, p.forgeHosts) === null }), manners, folder: folderLook(sender), computer: (who: Person & { jobId: string }) => db.tx(async (q) => (await computerFor(q, who, 'windows', 'pc.list', Date.now())).id), mail: mailLook(accounts) }
  const watcher = new Watcher({ db, eyes, stillHere, onError: p.onError })
  const signIns = new SignInRunner({ db, fetcher: p.fetcher, plugins })
  const autodeskKeys = new AutodeskKeys({ db, fetcher: p.fetcher, app: p.autodesk ?? null })
  const registry = new ToolRegistry([
    ...autodeskTools(new Autodesk({ keys: autodeskKeys, fetcher: p.fetcher }), db),
    ...callTools({ db }), ...checkTools({ plugins, fetcher: p.fetcher, social: socialDoor(p.fetcher), withKey: signIns.withKey }),
    ...mathTools(), ...ownTools({ notes, schedules, skills: new Skills({ db }), mates, db, folders: (who, a) => p.google.drive.folders(who, a) }), ...watchTools({ watches, schedules, eyes, db, forgeHosts: p.forgeHosts }), ...webTools({ search: p.search, copiesUrl: p.copiesUrl, fetcher: p.fetcher, forgeHosts: p.forgeHosts, kept, readPdf, ask: askOpen, db }), ...browserTools(sender, p.forgeHosts, db), ...siteTools({ hands, db, forgeHosts: p.forgeHosts, look, office }), ...recipeTools({ hands, db, recipes, forgeHosts: p.forgeHosts }), ...appTools(sender, windowActions({ db, sender, look, office })),
    ...fileTools({ db, office, ask }), ...tableTools({ db, office }), ...(p.code ? codeTools({ db, ...p.code }) : []), ...registerTools({ db, office }), ...folderTools({ db }), ...pcTools({ db, sender }), ...undoTools({ db, sender }), ...computerTools({ db }), ...pictureTools({ db, look, office }), ...forgeTools(p.forge, db), ...googleTools(accounts, db, ask), ...oneDriveTools({ drive: oneDrive(graph), graph, db, office }), ...dayTools({ google: accounts, db, ask, more: mailWatchParts({ db, starts }) }), ...mailWatchTools({ google: accounts, db, starts }), ...addedTools({ db, plugins, fetcher: p.fetcher, withKey: signIns.withKey }), ...socialTools({ plugins, social: socialDoor(p.fetcher), db }), teamTool(db, mayAsk, Date.now, nameOf, hasMore), planTool(db), personTool({ ...suggestAction(db), withdraw: withdrawAction(db) }), ...standingTools(db), ...libraryTools(db), ...boardTools(db), ...resultTools(db), reviewTool({ db, ask: askOpen, pages: (ctx) => kept.all(ctx), words: fileWords({ db, office }) }),
  ])
  const readsLines = (who: TicketSubject, key: string, ask: ModelAsk, signal?: AbortSignal) => door.ask(issueTicket(who, 'model-door', keys, Date.now()), key, ask, 'coworker', signal)
  const secondLook = { ask: readsLines, strict: p.strictLook ?? false }
  const gate = new Gate({ db, tools: registry, keys, stillHere, secondLook, readsLines, brokeOff: (tool, e) => p.onError(`tool ${tool}`, e), oddResult: (tool, trouble) => p.onError(`tool ${tool}`, new Error(`gave another form than it says: ${trouble}`)), mayUse: async (id, tool, action, who) => { if (id === CHECKER || tool === CHECK_TOOL) return id === CHECKER && tool === CHECK_TOOL; if (tool === 'calls') return true; if (id === COMPARER) return comparer().tools.some((x) => x.gateName === `${tool}.${action}`); const c = await mates.find(who, id); return c !== null && allows(c, tool, action) } })
  // It answers a question next to another model: only what reads, whatever its tools could do besides.
  const comparer = (): CoworkerDef => { const d = defOf({ id: COMPARER, name: 'Compare', does: '', instructions: COMPARE_RULES, tools: COMPARE_TOOLS, asks: [] }, registry); return { ...d, tools: d.tools.filter((x) => x.risk === 'R') } }
  const queueFor = machineLines(p.modelPlaces)
  const sizes = p.sizeOf && new ModelSizes({ read: p.sizeOf, onLess: (id, reads, listed) => p.onError(`model ${id} reads ${reads}, the list says ${listed}`, new Error('model reads less than the list says')) })
  const door = new ModelDoor({ db, keys, call: p.call, queueFor, sizes, version: p.version, onDrift: (jobId, step, fresh) => { if (fresh) p.onError(`job ${jobId}`, new AskChanged(step)) }, onUnfit: (jobId, where) => p.onError(`job ${jobId}`, new Error(`a question did not fit the model door: ${where}`)) })
  const workers = Array.from({ length: p.atOnce }, (_, i) => new Worker({
    jobsOnly: i > 0, db, gate, door, schedules, watcher, mayWork: house.mayWork, standing: standingRound(db, stillHere, p.onError, Date.now, wordsFrom(db, office, { reader: modelReader(ask) }), house.mayWork), memory: alsoPromises(memoryCare({ db, notes, ask: secondLook.ask }), { db, ask: secondLook.ask, stillHere }), onError: p.onError,
    tidy: async () => { await notes.clean(); await autodeskKeys.clean(); await starts.clean(); await mailNotes.clean(); await replies.clean(); await googleRound.clean(); await new Shown({ db }).clean(); await wipeOldPictures(db); await wipeRecordings(db); await new Offers({ db, take: {} }).clean(); await calls.clean(); await looks.clean(); await kept.clean(); await watches.clean(); await manners.clean(); await db.tx((q) => cleanSetups(q, new Date())); await db.tx((q) => wakeForNewMonth(q, new Date())); await weekOfWatching(db, new Date()); await siteSignIns.tidy(staffOf(p.orgIds)); await microsoft.tidy(stillHere); await recipes.tidy() },
    runner: new Runner({ db, gate, door, keys, notify: async (q, job, what, now) => { if (job.coworkerId !== COMPARER) await turnEnded(q, job, what, now) }, review: true, aloneFirst: true, checks: true, coworker: async (orgId, id, userId, jobId) => { if (id === COMPARER) return comparer(); const c = await mates.inJob({ orgId, userId }, id, jobId); return c && withAdded(defOf(c, registry), await addedNames(db, plugins, { orgId, userId })) }, onError: (jobId, e) => p.onError(`job ${jobId}`, e) }),
  }))
  const checks = new CheckRunner({ db, stillHere, does: { tool: toolTest({ db, gate, keys, plugins }), model: modelTest({ db, keys, call: p.call, queueFor, sizeOf: p.sizeOf }) }, after: afterModelCheck })
  const looks = new ModelLooks({ db })
  const reports = new ReportMaker({ db, office })
  // Apart from the workers: someone looking at the page does not wait for a long job.
  // Its list may come from a server on the other side of the world that takes half a minute: nobody else waits for it.
  const newTools = new Errands([{ name: 'look at new tools', go: () => lookAtNew(plugins, (x) => signIns.withKey(x, (key) => describePlugin(key, p.fetcher))) }], p.onError, house.mayWork)
  const errands = new Errands([{ name: 'look into a file', go: () => readWanted(db, office) }, { name: 'answer a side question', go: () => answerAside({ db, door, keys }) }, { name: 'test a connection', go: () => checks.runOne('tool') }, { name: 'sign in to a service', go: () => signIns.runOne() }, { name: 'sign in to Microsoft', go: () => microsoft.runOne() }, { name: 'sign in to Autodesk', go: () => autodeskKeys.runOne() }, { name: 'make a report of a job', go: () => reports.runOne() }, { name: 'start what a call asked for', go: () => calls.runOne() }, { name: 'ask what models a service has', go: () => looks.runOne() }], p.onError, house.mayWork)
  // A check of a model takes minutes, so it has a round of its own and holds none of the others up.
  const slow = new Errands([{ name: 'check a model', go: () => checks.runOne('model') }], p.onError, house.mayWork)
  const lookOver = new LookOver({ db, door, keys, office, stillHere })
  const readers = new Errands([{ name: 'look over finished work', go: () => lookOver.runOne() }], p.onError, house.mayWork)
  // Looking at emails and listening to recordings have their own rounds too, so that a slow Google never holds up a job.
  const ear = new Ear(db, p.speech ?? null, p.onError, house.mayWork)
  // The person looks at the box and waits: nothing slow may stand before it.
  const dictated = new Errands([{ name: 'tidy dictated words', go: () => tidyOne({ db, door, keys, stillHere }) }], p.onError, house.mayWork)
  const groups = [browserEnds, mailRound, googleRound, errands, newTools, dictated, slow, readers, ear, house, ...workers]
  return {
    registry, workers, house,
    run: async () => {
      await house.start(p.afterRestore)
      await Promise.all(groups.map((g) => g.keepGoing()))
      await house.ended()
    },
    stop: () => { for (const g of [watcher, ...groups]) g.stop() },
  }
}
