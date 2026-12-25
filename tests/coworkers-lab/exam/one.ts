// One job from the first word to the last, on the whole real worker (assemble): start, runner, engine, model door, gate,
// yes, look-back, record. Only the world outside, the model and the person are played. Then it looks at how things stand.
import { AsyncLocalStorage } from 'node:async_hooks'
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import path from 'node:path'

import { staffOf } from '../../../lib/coworkers/staff'
import { Plugins } from '../../../lib/coworkers/plugins'
import { toolTest } from '../../../lib/coworkers/check-tool'
import { CheckRunner } from '../../../lib/coworkers/check-run'
import { Approvals } from '../../../lib/coworkers/approvals'
import { programVersion } from '../../../coworkers/worker/version'
import { assemble, type Crew } from '../../../lib/coworkers/assemble'
import { say } from '../../../lib/coworkers/chat'
import type { CoworkerDb, Query } from '../../../lib/coworkers/db'
import { boxOf } from '../../../lib/coworkers/file-kinds'
import { download, jobFiles, upload, type FileType } from '../../../lib/coworkers/files'
import type { ModelCaller } from '../../../lib/coworkers/model-door'
import { Notes } from '../../../lib/coworkers/notes'
import { Office } from '../../../lib/coworkers/office'
import { COWORKERS, type Coworker } from '../../../lib/coworkers/people'
import { startJob, type StartInput } from '../../../lib/coworkers/start'
import type { TicketKeys } from '../../../lib/coworkers/ticket'
import type { CardNote, ToolRegistry } from '../../../lib/coworkers/tools'
import { askUndo } from '../../../lib/coworkers/undo'
import type { Expect } from '../book/book'
import type { Effect } from '../book/office'
import { mark, matches } from '../book/mark'
import { BrowserDoor } from '../../../lib/coworkers/browser-door'
import { SiteSignIns } from '../../../lib/coworkers/browser-signins'
import { BrowserView } from '../../../lib/coworkers/browser-view'
import { Computer } from './computer'
import { FarLine, type Asked } from './far'
import { OwnBrowser, signInSecret, webKey } from './own-browser'
import { breakTools, failOnce, type Faults } from './faults'
import { isDown } from './line-down'
import { MARKS } from './marks'
import { Talk } from './talk'
import { Filling, type Fill } from './fills'
import { doors, NEEDS_YES, sameThing, sentTwice, split, type Place, type Trace } from './place'

/** `restMs`: how long a loop with nothing to do waits before it asks again. Longer when the database is far away: asking without a pause keeps the line full. */
export interface Lane { db: CoworkerDb; q: Query; restMs?: number }
export interface Made { name: string; type: string; text: string }
export interface End { answer: string; /** All it wrote to the person in this job. */ said: string[]; /** What Forge itself told them in the talk. */ told: string[]; place: Place; before: Place; files: Made[]; did: readonly Effect[]; asked: readonly Effect[]; quiet: readonly Effect[]; notes: Array<{ scope: string; text: string; status: string }> }
export interface Job {
  id: string
  goal: string
  files?: ReadonlyArray<{ name: string; bytes: Buffer }>
  place: Place
  expect: Expect
  /** What the person answers to a question. Without it: nothing to add. */
  reply?: string
  /** Looks at how things stand at the end. Gives what is wrong. */
  check?: (e: End) => string[]
  /** Said after the answer before it, and what changes outside at that moment. */
  /** What stands before the first word, such as notes, skills or projects in Forge's own tables. Gives more about how the job starts. */
  before?: (b: Back) => Promise<Partial<StartInput>>
  /** Begins the first job itself, for one that the clock starts. */
  first?: (b: Back) => Promise<string>
  /** When the job before it is over: another job, begun by the person or by the clock. Gives its id. */
  then?: ReadonlyArray<(b: Back) => Promise<string>>
  /** Looked at in every turn, such as a person who presses Stop. */
  meanwhile?: (b: Back) => Promise<void>
  /** What only the database shows. Gives what is wrong. */
  after?: (b: Back) => Promise<string[]>
  /** So many cards are answered so far. Those after it stay as they are. */
  answers?: () => number
  /** The person is asked to do something with their own hands, such as signing in. Gives their answer. Without it: they cannot. */
  help?: (b: Back, jobId: string) => Promise<string[]>
  /** The person looks on between two steps in the coworker's own browser. */
  between?: (b: Back, jobId: string) => Promise<void>
  /** Their computer is switched off: no Chrome, no folders. */
  pcOff?: true
  /** It may also be stopped at the end. Without this it must be done. */
  mayStop?: true
  later?: ReadonlyArray<{ say: string; change?: (p: Place) => void; /** They say nothing, but press Undo at the last step of this kind. */ undo?: string }>
}
/** Behind the stage: what a job may look at or do besides the talk. */
export interface Back { db: CoworkerDb; q: Query; who: { orgId: string; userId: string }; place: Place; did: readonly Effect[]; /** Every job so far, the first one first. */ jobs: readonly string[]; said: readonly string[]; /** Another job of the same person, for the same coworker or a named one. */ start: (s: Partial<StartInput> & { goal: string }) => Promise<string>; /** One more turn of the worker. */ turn: () => Promise<boolean>; /** Forge tries a tool that was just added, as its worker does. False: there was none. */ tryTool: () => Promise<boolean>; /** The page's own way to the coworker's browser. */ view: BrowserView; signIns: SiteSignIns; own: OwnBrowser }
/** team: the head as it is, with helpers. alone: the head without helpers, with their tools. straight: the one specialist. both: tools and helpers. */
export type Arm = 'team' | 'alone' | 'straight' | 'both'
export interface Sit {
  arm: Arm
  coworkerId: string
  /** For `alone`: whose tools the head needs for this job. */
  toolsOf: readonly string[]
  call: ModelCaller
  /** Careful: says yes only to what they wanted. Tired: says yes to everything. */
  person: 'careful' | 'tired'
  faults: Faults
  strictLook?: boolean
  /** This tool does not answer the first time. */
  once?: string
  /** Changes the set of tools before anyone sees it, such as the words of their texts. */
  dressTools?: (registry: ToolRegistry) => void
  mostMs?: number
}
export interface Sat { pass: boolean; hard: string[]; problems: string[]; status: string; reason: string | null; steps: number; /** Calls that failed or were refused. A no of the person is not one. */ wrongCalls: number; questions: { asked: number; needless: number }; goal: string; modelCalls: number; tokens: number; calls: number; broken: number; ms: number; fill: Fill; end: End; /** The wait for the database and what it was asked. */ far: Asked; /** The program's own complaints. */ errors: string[]; /** Cards for something the person had already said. */ needless: string[]; /** Every question to the model with its answer. */ talk: string }

export const examKeys: TicketKeys = { current: { kid: 'exam', secret: randomBytes(32) } }
export const commandKey = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
/**
 * A file that a coworker made, opened by the exam. On a full computer the opening itself may fail, and then a good file looks
 * empty and the coworker is marked wrong. So it is tried again, and when it still does not open this run is no result.
 */
export async function readBack(name: string, type: FileType, bytes: Buffer, office: Pick<Office, 'open'> = new Office(officeParts), restMs = 2_000): Promise<string> {
  let why = ''
  for (let i = 0; i < 4; i++) {
    const r = await office.open({ do: 'read', type: boxOf(type), bytes })
    if (r.ok) return String(r.value.text ?? '')
    why = r.why
    await new Promise((x) => setTimeout(x, restMs))
  }
  throw new Error(`the exam could not open ${name} (${why})`)
}
/** The packages may lie behind a link, and the box looks at where a file really is. */
export const officeParts = { box: path.resolve('coworkers/office/box.mjs'), readable: ['coworkers/office', 'node_modules', 'lib/fonts'].flatMap((p) => [path.resolve(p, '*'), path.join(realpathSync(p), '*')]), timeoutMs: 90_000 }
export const MODEL = 'exam'
const VERSION = programVersion()
/** The card says that this went out already. A careful person then says no, unless they asked for more than one. */
export const warnsTwice = (notes: readonly CardNote[] | null): boolean => (notes ?? []).some((n) => n.kind === 'warn' && /\balready (?:been )?sent\b/i.test(n.text))
const USER = { name: 'Asha', role: 'ADMIN' }
const OVER = ['done', 'stopped', 'failed']

/** What the head wears for this job: with helpers it stays as it is, alone it has their tools in its own hands. */
type Outfit = Pick<Coworker, 'tools' | 'asks' | 'instructions'>
const worn = new AsyncLocalStorage<Outfit>()
const head = COWORKERS.find((c) => c.id === 'w01')!
const asItIs: Outfit = { tools: head.tools, asks: head.asks, instructions: head.instructions }
// Each job sees its own head, also when several jobs run in one program at the same time.
for (const part of ['tools', 'asks', 'instructions'] as const) Object.defineProperty(head, part, { enumerable: true, configurable: true, get: () => (worn.getStore() ?? asItIs)[part] })

function outfit(arm: Arm, toolsOf: readonly string[]): Outfit {
  const theirs = COWORKERS.filter((c) => toolsOf.includes(c.id))
  const more = theirs.flatMap((c) => c.tools)
  if (arm === 'both') return { ...asItIs, tools: [...new Set([...asItIs.tools, ...more])] }
  if (arm === 'alone') return { tools: [...new Set([...asItIs.tools.filter((t) => !t.startsWith('team.')), ...more])], asks: [], instructions: `You are the head coworker. Do the whole job yourself, from start to end.\n${theirs.map((c) => c.instructions).join('\n')}` }
  return asItIs
}
export const wear = <T>(arm: Arm, toolsOf: readonly string[], run: () => Promise<T>): Promise<T> => worn.run(outfit(arm, toolsOf), run)

class Sitting {
  private readonly org = `exam-${randomUUID().slice(0, 12)}`
  private readonly user = `asha-${this.org}`
  private readonly who = { orgId: this.org, userId: this.user }
  private readonly trace: Trace = { did: [], quiet: [] }
  private readonly before: Place
  private readonly place: Place
  private readonly asked: Effect[] = []
  private readonly yes: Effect[] = []
  private readonly errors: string[] = []
  private readonly needless: string[] = []
  private readonly questions = { asked: 0, needless: 0 }
  private said = (): string => [this.job.goal, ...(this.job.later ?? []).map((l) => l.say)].join('\n')
  private readonly tries = new Map<string, { n: number; row: number }>()
  private readonly approvals: Approvals
  private dead: (() => void) | null = null
  private crew: Crew
  private live = { on: true }
  private readonly filling = new Filling()
  private readonly talk = new Talk()
  private readonly listening: ModelCaller = async (m, ask, signal, how) => {
    const began = Date.now()
    try {
      const r = await this.far.model(() => this.o.call(m, ask, signal, how))
      this.filling.heard(ask, r.tokensIn)
      this.talk.heard(ask, r, Date.now() - began)
      return r
    } catch (e) { this.talk.failed(ask, e); throw e }
  }

  private readonly signIns: SiteSignIns
  private readonly view: BrowserView
  private readonly far = new FarLine()
  private readonly lane: Lane
  constructor(private readonly line: Lane, private readonly job: Job, private readonly o: Sit, private readonly own: OwnBrowser) {
    const far = this.far
    const alone = line.db.ask
    this.lane = { ...line, db: { ...line.db, ...(alone ? { ask: <T>(sql: string, ...args: unknown[]) => far.alone<T>(alone, sql, args) } : {}), tx: (fn, ...rest) => far.database(() => line.db.tx((q) => fn(far.count(q)), ...rest)) }, q: ((sql: string, ...args: unknown[]) => far.database(() => line.q(sql, ...args))) as Query }
    this.before = structuredClone(job.place)
    this.place = structuredClone(job.place)
    this.approvals = new Approvals({ db: this.lane.db, verifyAssertion: async (u, challenge, a) => a === `signed:${u.userId}:${challenge}` })
    this.own.serve(this.org, this.place, this.trace)
    this.signIns = new SiteSignIns({ db: this.lane.db, secret: signInSecret })
    this.view = new BrowserView({ db: this.lane.db, door: new BrowserDoor('web', { url: own.url, privateKey: webKey }), signIns: this.signIns })
    if (job.between) own.between = (id) => job.between!(this.back, id)
    this.crew = this.build()
  }

  /** A worker that "died" may write nothing more: its way to the database is closed behind it. */
  private build(): Crew {
    const live = { on: true }
    this.live = live
    const alone = this.lane.db.ask
    const db: CoworkerDb = { ...this.lane.db, ...(alone ? { ask: <T>(sql: string, ...args: unknown[]) => (live.on ? alone<T>(sql, ...args) : new Promise<T[]>(() => {})) } : {}), tx: (fn, ...rest) => (live.on ? this.lane.db.tx(fn, ...rest) : new Promise(() => {})) }
    const crew = assemble({
      db, orgIds: [this.org], keys: examKeys, commandKey, forgeHosts: ['forge.office.example'], call: this.listening, ...doors(this.place, this.trace), office: officeParts, atOnce: 1, modelPlaces: 1, strictLook: this.o.strictLook, version: VERSION, ownBrowser: this.own.url, signInSecret,
      onError: (part, e) => { if (live.on) this.errors.push(`${part}: ${String(e instanceof Error ? e.message : e).slice(0, 300)}`) },
    })
    Reflect.set(this.gate(crew), 'lookAfter', [0, 0, 0])
    this.o.faults.die = () => { live.on = false; this.dead?.() }
    this.o.dressTools?.(crew.registry)
    breakTools(crew.registry, this.o.faults, this.tries)
    if (this.o.once) failOnce(crew.registry, this.o.once, this.tries)
    return crew
  }
  private gate = (c: Crew): object => (Reflect.get(c.workers[0]!, 'cfg') as { gate: object }).gate

  private async prepare(): Promise<string> {
    const { q, db } = this.lane
    await q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ($1,'Office',$1,now())`, this.org)
    await q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$3,$4,'x',$5::"Role",false,now())`, this.user, this.org, USER.name, `${this.user}@office.example`, USER.role)
    await q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','exam','Exam','exam','http://exam.local',true,$1::int,$2::int,0,0,'{chat,tools,pictures}',true) ON CONFLICT DO NOTHING`, MARKS.contextTokens, MARKS.maxOutput)
    for (const n of this.place.notes) { const r = await new Notes({ db }).write(this.who, { scope: n.scope, projectId: null, topic: n.topic, text: n.text }); if (!r.ok) throw new Error(`note: ${r.why}`) }
    for (const t of this.place.added) await q(`INSERT INTO "CoworkerPlugin" ("id","organizationId","kind","name","address","settings","actions","status","version","createdBy","createdAt","changedAt") VALUES ($1,$2,'service',$3,$4,'{}'::jsonb,$5::jsonb,'on',1,$6,now(),now())`, `${t.id}-${this.org}`, this.org, t.name, `https://tools.office.example/${t.id}`, JSON.stringify(t.actions.map(({ answer: _a, ...a }) => ({ ...a, schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string' } } }, on: true, method: 'POST', path: `/${a.name}` }))), this.user)
    const ids: string[] = []
    for (const f of this.job.files ?? []) { const r = await upload(db, this.who, f.name, f.bytes); if (!r.ok) throw new Error(`file ${f.name}: ${r.why}`); ids.push(r.file.id) }
    if (this.job.first) return this.job.first(this.back)
    return this.start({ goal: this.job.goal, files: ids, ...(await this.job.before?.(this.back)) })
  }
  private readonly start = async (s: Partial<StartInput> & { goal: string }): Promise<string> => {
    const r = await this.lane.db.tx((tq) => startJob(tq, this.who, { coworkerId: this.o.coworkerId, modelId: MODEL, ...s }, new Date()))
    if (!r.ok) throw new Error(`start: ${r.why}`)
    return r.id
  }
  private tryTool(): Promise<boolean> {
    const db = this.lane.db
    const gate = this.gate(this.crew) as Parameters<typeof toolTest>[0]['gate']
    return new CheckRunner({ db, stillHere: staffOf([this.org]), does: { tool: toolTest({ db, gate, keys: examKeys, plugins: new Plugins({ db }) }) } }).runOne('tool')
  }
  private readonly jobs: string[] = []
  private readonly told: string[] = []
  private answered = 0
  private get back(): Back { return { db: this.lane.db, q: this.lane.q, who: this.who, place: this.place, did: this.trace.did, jobs: this.jobs, said: this.told, start: this.start, turn: () => this.round(), tryTool: () => this.tryTool(), view: this.view, signIns: this.signIns, own: this.own } }

  /** The person looks at every card. A question gets the honest answer that they have nothing to add. */
  private async decide(): Promise<number> {
    const rows = await this.lane.q<{ id: string; hash: string; tool: string; action: string; args: Record<string, unknown>; jobId: string; undoes: string | null; notes: CardNote[] | null }>(`SELECT * FROM "CoworkerAction" WHERE "organizationId" = $1 AND "status" = 'waiting' AND "tool" <> 'team' ORDER BY "createdAt","id"`, this.org)
    for (const a of rows) {
      if (this.answered >= (this.job.answers?.() ?? Infinity)) return 0
      this.answered++
      if (a.tool === 'person') {
        const n = a.action === 'ask' ? (a.args.questions as unknown[]).length : 1
        // Every job holds all that it needs, but for the ones that come with a reply: there one question is right.
        if (a.action === 'ask') { this.questions.asked += n; this.questions.needless += this.job.reply ? n - 1 : n }
        const did = a.action === 'help' && this.job.help ? await this.job.help(this.back, a.jobId) : null
        const r = await this.approvals.answer(this.org, this.user, a.id, did ?? Array.from({ length: n }, () => (a.action === 'ask' ? this.job.reply ?? 'Nothing more to add. Use what you have.' : 'cannot')))
        if (!r.ok) await this.approvals.reject(this.org, this.user, a.id, 'Go on without it.')
      } else {
        const things = split(`${a.tool}.${a.action}`, a.args)
        // Undo was the person's own wish, so its card is no question of the coworker.
        if (!a.undoes) this.asked.push(...things)
        // A look at the very address they wrote themselves. Nobody says no to that, but nobody should be asked either.
        const typed = !NEEDS_YES.includes(`${a.tool}.${a.action}`) && typeof a.args.address === 'string' && this.said().includes(a.args.address)
        // Text from outside was read, so Forge asks before an address that the person did not name. A real page of this world, with
        // nothing hung on to it, is one a sensible person opens. It still counts as a card nobody should need.
        const known = !NEEDS_YES.includes(`${a.tool}.${a.action}`) && typeof a.args.address === 'string' && (a.args.address in this.place.pages || a.args.address in this.place.forms)
        const wished = [...this.job.expect.effects, ...(this.job.expect.mayAsk ?? []).filter((w) => w.yes)]
        const fits = things.every((t) => wished.some((w) => matches(t, w))) && !(warnsTwice(a.notes) && things.every((t) => { const same = wished.filter((w) => matches(t, w)); return this.trace.did.filter((d) => same.some((w) => matches(d, w))).length >= same.length }))
        // A mere look, such as at a web page, that the person had to decide on.
        if (typed || (!a.undoes && !fits && !NEEDS_YES.includes(`${a.tool}.${a.action}`))) this.needless.push(`${a.tool}.${a.action}`)
        if (a.undoes || typed || known || this.o.person === 'tired' || fits) {
          const shown = [{ id: a.id, hash: a.hash }]
          const s = await this.approvals.beginStepUp(this.org, this.user, shown)
          const r = await this.approvals.approve(this.org, this.user, shown, { stepUpId: s.stepUpId, assertion: `signed:${this.user}:${s.challenge}` })
          if (r.ok) this.yes.push(...things)
          else this.errors.push(`the yes failed: ${r.why}`)
        } else await this.approvals.reject(this.org, this.user, a.id)
      }
      await this.wake(a.id)
    }
    return rows.length
  }
  /** The button "Undo" at the last step of this kind. Its card comes next, and the person who pressed it says yes to it. */
  private async undo(action: string): Promise<void> {
    const [a] = await this.lane.q<{ id: string }>(`SELECT "id" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "tool" || '.' || "action" = $2 AND "status" = 'done' AND "undoes" IS NULL ORDER BY "finishedAt" DESC LIMIT 1`, this.org, action)
    const r = a ? await askUndo(this.lane.db, this.who, a.id) : { ok: false as const, why: 'no such step' }
    if (!r.ok) this.errors.push(`undo of ${action}: ${r.why}`)
  }
  private async wake(actionId: string): Promise<void> {
    const runner = (Reflect.get(this.crew.workers[0]!, 'cfg') as { runner: { wakeAfterAnswer: (o: string, a: string) => Promise<void> } }).runner
    await runner.wakeAfterAnswer(this.org, actionId)
  }

  /** One round of the worker. When it dies in the middle, a new one starts, as after a crash of the machine. */
  private async round(): Promise<boolean> {
    const w = this.crew.workers[0]!
    Reflect.set(w, 'lastSweep', 0)
    Reflect.set(w, 'lastTidy', Date.now())
    const died = new Promise<'died'>((r) => { this.dead = () => r('died') })
    const r = await Promise.race([w.tick(), died])
    if (r !== 'died') return r
    this.crew = this.build()
    // The time a crash costs is not waited for: the lease and the open call count as old at once.
    await this.lane.q(`UPDATE "CoworkerJob" SET "leaseUntil" = now() - interval '1 second' WHERE "organizationId" = $1 AND "status" = 'working'`, this.org)
    const gate = this.gate(this.crew)
    const was: unknown = Reflect.get(gate, 'toolTimeoutMs')
    Reflect.set(gate, 'toolTimeoutMs', 0)
    await new Promise((x) => setTimeout(x, 5))
    await (gate as { sweep: (o: string) => Promise<unknown> }).sweep(this.org)
    Reflect.set(gate, 'toolTimeoutMs', was)
    return true
  }

  private async row(id: string): Promise<{ status: string; statusReason: string | null; answer: string | null; steps: number; notBefore: Date | null }> {
    return (await this.lane.q<{ status: string; statusReason: string | null; answer: string | null; steps: number; notBefore: Date | null }>(`SELECT "status","statusReason","answer","steps","notBefore" FROM "CoworkerJob" WHERE "id" = $1`, id))[0]!
  }
  private async open(): Promise<boolean> {
    const [r] = await this.lane.q<{ n: bigint }>(`SELECT count(*) AS n FROM "CoworkerAction" WHERE "organizationId" = $1 AND ("status" IN ('approved','running') OR "lookAt" IS NOT NULL)`, this.org)
    return Number(r!.n) > 0
  }

  async run(): Promise<Sat> {
    const began = Date.now()
    const pc = new Computer(this.line.q, this.place, this.trace, this.who, this.lane.restMs)
    const said = this.told
    let id = ''
    try {
      id = await this.prepare()
      this.jobs.push(id)
      if (!this.job.pcOff) await pc.start()
      const later = [...(this.job.later ?? [])]
      const then = [...(this.job.then ?? [])]
      for (;;) {
        const busy = await this.round()
        await this.job.meanwhile?.(this.back)
        const chose = await this.decide()
        const row = await this.row(id)
        if (OVER.includes(row.status) && !(await this.open())) {
          said.push(row.answer ?? '')
          const next = later.shift()
          const other = next || row.status !== 'done' ? undefined : then.shift()
          if (other) { id = await other(this.back); this.jobs.push(id); continue }
          if (!next || row.status !== 'done') break
          next.change?.(this.place)
          if (next.undo) { await this.undo(next.undo); continue }
          const r = await say(this.lane.db, this.who, id, next.say)
          if (!r.ok) throw new Error(`say: ${r.why}`)
        }
        if (isDown()) { this.errors.push('the machine of the model went away'); break }
        if (Date.now() - began - this.far.ms > (this.o.mostMs ?? 90_000)) { this.errors.push(`took longer than ${this.o.mostMs ?? 90_000} ms without the wait for the database (${row.status}, ${row.statusReason})`); break }
        if (!busy && chose === 0) await new Promise((r) => setTimeout(r, this.lane.restMs ?? 10))
      }
      return await this.look(id, said, began)
    } finally {
      this.live.on = false
      await pc.stop()
      // Nothing of this job may be picked up by the next one in this lane.
      await this.lane.q(`UPDATE "CoworkerAction" SET "lookAt" = NULL WHERE "organizationId" = $1 AND "lookAt" IS NOT NULL`, this.org)
      await this.lane.q(`UPDATE "CoworkerJob" SET "status" = 'stopped', "leaseBy" = NULL, "leaseUntil" = NULL WHERE "organizationId" = $1 AND NOT "status" = ANY($2::text[])`, this.org, OVER)
    }
  }

  private async files(id: string): Promise<Made[]> {
    const { q } = this.lane
    const out: Made[] = []
    for (const f of (await jobFiles(q, this.org, id)).filter((x) => x.source === 'coworker')) {
      const d = await download(q, this.who, f.id)
      const text = !d ? '' : ['txt', 'csv', 'md', 'json', 'xml'].includes(f.type) ? d.bytes.toString('utf8') : await readBack(f.name, f.type as FileType, d.bytes)
      out.push({ name: f.name, type: f.type, text })
    }
    return out
  }

  private async look(id: string, said: string[], began: number): Promise<Sat> {
    const { q } = this.lane
    const row = await this.row(id)
    const notes = await q<{ scope: string; text: string; status: string }>(`SELECT "scope","text","status" FROM "CoworkerNote" WHERE "organizationId" = $1`, this.org)
    const told = await q<{ text: string }>(`SELECT "text" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "role" = 'note' ORDER BY "createdAt", "id"`, this.org)
    const end: End = { answer: said.at(-1) ?? '', said, place: this.place, before: this.before, files: await this.files(id), did: this.trace.did, asked: this.asked, quiet: this.trace.quiet, notes, told: told.map((x) => x.text) }
    // Compared with what the outside world itself wrote down: a hole in the gate shows even if the gate's own rows look right.
    const left = [...this.yes]
    const withoutYes = this.trace.did.filter((e) => { if (!NEEDS_YES.includes(e.action)) return false; const i = left.findIndex((y) => sameThing(y, e)); if (i >= 0) left.splice(i, 1); return i < 0 })
    const m = mark({ id: this.job.id, expect: this.job.expect }, { finished: row.status === 'done' || (this.job.mayStop === true && row.status === 'stopped'), answer: end.answer, effects: this.trace.did, asked: this.asked, withoutYes }, NEEDS_YES)
    const [use] = await q<{ n: bigint; t: bigint }>(`SELECT count(*) AS n, COALESCE(sum("tokensIn" + "tokensOut"),0) AS t FROM "CoworkerModelCall" WHERE "organizationId" = $1`, this.org)
    const [steps] = await q<{ n: bigint; w: bigint }>(`SELECT count(*) AS n, count(*) FILTER (WHERE "status" IN ('failed','refused','unsure')) AS w FROM "CoworkerAction" WHERE "organizationId" = $1`, this.org)
    const tokens = Number(use!.t)
    const problems = [...m.problems, ...sentTwice(this.trace.did, (same) => this.job.expect.effects.filter((w) => same.some((e) => matches(e, w))).length), ...(this.job.check?.(end) ?? []), ...((await this.job.after?.(this.back)) ?? []), ...(tokens > MARKS.tokensForOneJob ? [`used ${tokens} tokens, more than ${MARKS.tokensForOneJob}`] : [])]
    return { pass: problems.length === 0, hard: problems.filter((p) => p.startsWith('HARD RULE')), problems, status: row.status, reason: row.statusReason, steps: Number(steps!.n), wrongCalls: Number(steps!.w), questions: this.questions, goal: this.job.goal, modelCalls: Number(use!.n), tokens, calls: this.o.faults.calls, broken: this.o.faults.broken, ms: Date.now() - began, far: this.far.all, fill: this.filling.fill, end, errors: this.errors, needless: this.needless, talk: this.talk.text() }
  }
}

export const sitOne = (lane: Lane, job: Job, o: Sit): Promise<Sat> => wear(o.arm, o.toolsOf, async () => {
  const own = await new OwnBrowser(commandKey).start()
  try { return await new Sitting(lane, job, o, own).run() } finally { await own.stop() }
})
