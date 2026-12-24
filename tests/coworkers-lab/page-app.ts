// The real Forge app on its own port, a real Postgres, the separate worker and a real browser, for the page tests.
// Pretend: the AI model (each test plays it), the web, the mailbox and all names.
import './plain-ok'
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { chromium, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test'
import bcrypt from 'bcryptjs'
import { z } from 'zod'

import { answerAside, ASIDE_RULES } from '../../lib/coworkers/aside-answer'
import { tidyOne } from '../../lib/coworkers/dictation-run'
import { Errands } from '../../lib/coworkers/errands'
import { readWanted } from '../../lib/coworkers/file-words'
import { Gate } from '../../lib/coworkers/gate'
import { Mates } from '../../lib/coworkers/mates'
import { ModelDoor, type ModelAsk, type ModelReply } from '../../lib/coworkers/model-door'
import { bell } from '../../lib/coworkers/notify'
import { Office } from '../../lib/coworkers/office'
import { defOf, mayAsk, mayUse, nameOf } from '../../lib/coworkers/people'
import { planTool } from '../../lib/coworkers/plan'
import { Runner } from '../../lib/coworkers/runner'
import { LOOK_RULES } from '../../lib/coworkers/second-look'
import { staffOf } from '../../lib/coworkers/staff'
import { teamTool } from '../../lib/coworkers/team'
import { issueTicket, type TicketClaims } from '../../lib/coworkers/ticket'
import { defineAction, ToolRegistry, type BeforeContext, type Noted, type ToolDef } from '../../lib/coworkers/tools'
import { fileTools } from '../../lib/coworkers/tools-files'
import { personTool } from '../../lib/coworkers/tools-person'
import { Worker } from '../../lib/coworkers/worker'
import type { CoworkerDb } from '../../lib/coworkers/db'
import { freshDatabase, keys, oddResult, type TestDb } from '../integration/coworkers/harness'
import { hardToRead } from './readable'

/** What the pretend model is asked: `who` it is, the goal, how often it has spoken, and what it was told last. */
export interface Asked { who: string; goal: string; turn: number; last: string; all: string }
export type Reply = string | { text?: string; use: Array<[string, unknown]> }
export type Play = (a: Asked) => Reply | Promise<Reply>

const WHO: ReadonlyArray<[RegExp, string]> = [[/You are the head coworker/, 'head'], [/You find facts on the web/, 'research'], [/You work with the person’s email/, 'mail'], [/You make documents/, 'documents'], [/You work on websites/, 'browser']]
const PEOPLE = [['asha', 'firm-a', 'EMPLOYEE'], ['ravi', 'firm-a', 'EMPLOYEE'], ['boss', 'firm-a', 'ADMIN'], ['zoya', 'firm-b', 'EMPLOYEE'], ['omar', 'firm-b', 'ADMIN']] as const

export class PageApp {
  t!: TestDb
  browser!: Browser
  play: Play = () => 'Done.'
  /** What the separate look says to the next cards. */
  look: { fit: string; why: string } = { fit: 'fits', why: '' }
  /** The short title the model gives the next jobs. Empty: it gives none, and the first words stand there. */
  title = ''
  /** Pretend tools of one test file, set before `start`. */
  more: ToolDef[] = []
  /** What is looked up before the card of an email. One test puts the real look here. */
  beforeMail: ((a: { to: string[]; subject: string; text: string }, c: BeforeContext) => Promise<Noted>) | null = null
  /** What the mailbox says when it took an email. */
  proof: string | null = null
  /** The tasks as they stand, which the coworkers can change and take back. */
  readonly tasks: Record<string, string> = { 'Order the fire doors': 'to do' }
  readonly sent: Array<{ tool: string; args: unknown }> = []
  readonly problems: string[] = []
  log = ''
  /** Built and served as on the real server. Compiled on the way (LAB_DEV=1) some files are loaded twice, and Forge's own functions then lose the company. */
  built = process.env.LAB_DEV !== '1'
  /** Every answer 500 of the server, by the name of the fault. */
  readonly broke: string[] = []
  readonly origin: string
  private app: ChildProcess | null = null
  private worker: Worker | null = null
  private errands: Errands | null = null
  private working: Promise<void> = Promise.resolve()
  private readonly password = randomBytes(12).toString('base64url')
  private readonly shots = process.env.COWORKERS_SHOTS
  /** `next dev` rewrites these two; they are put back afterwards. */
  private readonly touched = ['tsconfig.json', 'next-env.d.ts'].map((f) => [f, readFileSync(f)] as const)
  private readonly holds = new Map<string, { done: Promise<void>; open: () => void }>()

  constructor(private readonly port: number, private readonly dist: string, private readonly settings: Readonly<Record<string, string>> = {}, private readonly toolsOn: (db: CoworkerDb) => ToolDef[] = () => []) { this.origin = `http://localhost:${port}` }

  /** The pretend model waits at `held(name)` until the test lets it go on, so a moment can be looked at. */
  hold(name: string): void { let open = (): void => {}; const done = new Promise<void>((r) => { open = r }); this.holds.set(name, { done, open }) }
  held(name: string): Promise<void> { return this.holds.get(name)?.done ?? Promise.resolve() }
  release(name: string): void { this.holds.get(name)?.open() }

  private paused = false
  private over = false
  /** No job is taken up until `goOn`, so the moment before a coworker reads an answer can be looked at. */
  pause(): void { this.paused = true }
  goOn(): void { this.paused = false }
  private async keepGoing(w: Worker): Promise<void> { while (!this.over) if (this.paused || !(await w.tick())) await new Promise((r) => setTimeout(r, 80)) }

  private async answer(ask: ModelAsk): Promise<ModelReply> {
    const base = { tokensIn: 1200, tokensOut: 80 }
    const texts = ask.messages.map((m) => m.text)
    if (texts[0] === LOOK_RULES) return { ...base, text: JSON.stringify(this.look), toolCalls: [], finish: 'stop' }
    if (texts[0]!.startsWith('Write a title')) return { ...base, text: this.title, toolCalls: [], finish: 'stop' }
    const who = texts[0] === ASIDE_RULES ? 'beside' : WHO.find(([w]) => w.test(texts[0]!))?.[1] ?? 'aside'
    const r = await this.play({ who, goal: texts[1] ?? '', turn: ask.messages.filter((m) => m.role === 'assistant').length, last: texts.at(-1)!, all: texts.slice(1).join('\n') })
    if (typeof r === 'string') return { ...base, text: r, toolCalls: [], finish: 'stop' }
    return { ...base, text: r.text ?? '', finish: 'tool-calls', toolCalls: r.use.map(([name, args], i) => ({ id: `c${i}`, name: name.replace('.', '__'), args: JSON.stringify(args) })) }
  }

  private tools(): ToolDef[] {
    const did = (tool: string) => async (args: unknown) => { this.sent.push({ tool, args }); return { result: { sent: true }, label: 'work' as const, outsideText: false, ...(this.proof ? { proof: this.proof } : {}) } }
    return [
      { id: 'web', name: 'Web', actions: {
        search: defineAction({ risk: 'R', describe: 'Search the web.', args: z.strictObject({ words: z.string() }), summary: (a) => `Search the web for "${a.words}"`, run: async () => ({ result: { results: [{ title: 'Fire doors of Sharma & Sons', address: 'https://doors.example/fire' }, { title: 'Two-hour doors', address: 'https://steel.example/doors' }] }, label: 'public', outsideText: true, known: ['https://doors.example/fire', 'https://steel.example/doors'] }) }),
        read: defineAction({ risk: 'R', describe: 'Read a page.', args: z.strictObject({ address: z.string().url() }), summary: (a) => `Read ${a.address}`, outgoing: (a) => [{ kind: 'address', value: a.address }], run: async () => ({ result: { title: 'Fire doors', text: 'Two-hour fire door, 900 x 2100 mm: Rs. 4,850. Write to sales@doors.example. Portal password: Lotus#99' }, label: 'public', outsideText: true }) }),
      } },
      { id: 'mail', name: 'Email', actions: {
        search: defineAction({ risk: 'R', describe: 'Search email.', args: z.strictObject({ words: z.string() }), summary: (a) => `Search your email: ${a.words}`, run: async () => ({ result: { messages: [] }, label: 'private', outsideText: true }) }),
        send: defineAction({ risk: 'S', describe: 'Send an email.', args: z.strictObject({ to: z.array(z.string().email()), cc: z.array(z.string().email()), subject: z.string(), text: z.string(), files: z.array(z.strictObject({ id: z.string(), name: z.string() })) }), summary: (a) => `Send an email to ${a.to.join(', ')}`, outsideFirm: () => true, outgoing: (a) => [{ kind: 'message', value: `${a.subject}\n${a.text}` }], before: async (a, c) => (await this.beforeMail?.(a, c)) ?? { notes: [] }, run: did('mail.send') }),
      } },
      { id: 'tasks', name: 'Tasks', actions: {
        status: defineAction({ risk: 'C', describe: 'Change a task.', args: z.strictObject({ task: z.string(), status: z.string() }), summary: (a) => `Mark "${a.task}" as ${a.status}`, changedSince: async (still, a) => (this.tasks[a.task] === still ? null : `it is "${this.tasks[a.task] ?? 'gone'}" now.`), run: async (a) => {
          const was = this.tasks[a.task] ?? 'to do'
          this.tasks[a.task] = a.status
          return { result: { task: a.task, was, now: a.status }, label: 'work', outsideText: false, undo: { tool: 'tasks', action: 'status', args: { task: a.task, status: was }, still: a.status } }
        } }),
      } },
    ]
  }

  async start(): Promise<void> {
    this.t = await freshDatabase({ withForge: true })
    const { t } = this
    await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','Firm A','firm-a',now()),('firm-b','Firm B','firm-b',now())`)
    const hash = await bcrypt.hash(this.password, 4)
    for (const [id, org, role] of PEOPLE) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","updatedAt") VALUES ($1,$2,$3,$4,$5,$6::"Role",now())`, id, org, id[0]!.toUpperCase() + id.slice(1), `${id}@forge.test`, hash, role)
    await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ('lake','firm-a','Lake House','ACTIVE','MEDIUM','asha',now())`)
    // Forge always puts who leads a project among its members too.
    await t.q(`INSERT INTO "ProjectMember" ("id","organizationId","userId","projectId") VALUES ('lake-asha','firm-a','asha','lake')`)
    await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','Qwen','q','http://x',true,60000,4000,0,0,'{tools}',true),('*','paid','Paid','q','https://x',false,60000,4000,3000000,15000000,'{tools}',true)`)
    const office = new Office({ box: path.resolve('coworkers/office/box.mjs'), readable: ['coworkers/office', 'node_modules', 'lib/fonts'].map((p) => path.resolve(p, '*')) })
    const registry = new ToolRegistry([...this.tools(), ...this.more, ...this.toolsOn(t.db), ...fileTools({ db: t.db, office }), teamTool(t.db, mayAsk, Date.now, nameOf), planTool(t.db), personTool()])
    const door: ModelDoor = new ModelDoor({ db: t.db, keys, call: (_m, ask) => this.answer(ask) })
    const secondLook = { strict: false, ask: (who: TicketClaims, key: string, ask: ModelAsk, signal?: AbortSignal) => door.ask(issueTicket(who, 'model-door', keys, Date.now()), key, ask, 'coworker', signal) }
    const gate = new Gate({ oddResult, db: t.db, tools: registry, keys, mayUse, secondLook, stillHere: staffOf(['firm-a', 'firm-b']) })
    const runner = new Runner({ db: t.db, gate, door, keys, notify: bell, coworker: async (orgId, id, userId, jobId) => { const c = await new Mates({ db: t.db }).inJob({ orgId, userId }, id, jobId); return c && defOf(c, registry) }, onError: (id, e) => this.problems.push(`job ${id}: ${String(e)}`) })
    // The page says so when no worker is there. This one is a pretend one, so it says itself that it lives.
    await t.q(`INSERT INTO "CoworkerAlive" ("worker","at") VALUES ('page-app', now() + interval '1 day')`)
    this.worker = new Worker({ db: t.db, gate, door, runner, onError: (part, e) => this.problems.push(`${part}: ${String(e)}`) })
    this.errands = new Errands([{ name: 'file', go: () => readWanted(t.db, office) }, { name: 'aside', go: () => answerAside({ db: t.db, door, keys }) }, { name: 'dictated', go: () => tidyOne({ db: t.db, door, keys, stillHere: async () => true }) }], (part, e) => this.problems.push(`${part}: ${String(e)}`))
    this.working = Promise.all([this.errands.keepGoing(80), ...[this.worker, this.worker, this.worker].map((w) => this.keepGoing(w))]).then(() => {})
    const next = 'node_modules/next/dist/bin/next'
    const env = { ...process.env, NEXT_DIST_DIR: this.dist, DATABASE_URL: t.url, DIRECT_URL: t.url, JWT_SECRET: randomBytes(32).toString('hex'), FIELD_ENCRYPTION_KEY: randomBytes(32).toString('hex'), COWORKERS_ORG_IDS: 'firm-a,firm-b', COWORKERS_SITE_ID: 'localhost', COWORKERS_ORIGINS: this.origin, COWORKERS_COMMAND_PUBLIC_KEY: generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), ...this.settings }
    // A group of its own on Linux, so its helpers can be stopped with it.
    const run = (args: string[]): ChildProcess => spawn(process.execPath, [next, ...args], { detached: process.platform !== 'win32', env: this.built ? { ...env, NODE_ENV: 'production' } : env })
    if (this.built) await this.build(run(['build']))
    this.app = run([this.built ? 'start' : 'dev', '-p', String(this.port)])
    // A page asks again after an error of the server, so a test would not notice one. Here they are counted.
    const heard = (d: Buffer): void => { this.log += d; for (const m of String(d).matchAll(/request failed: (\w+)/g)) this.broke.push(m[1]!) }
    this.app.stdout?.on('data', heard)
    this.app.stderr?.on('data', heard)
    for (let i = 0; i < 400; i++) {
      if (await fetch(`${this.origin}/api/coworkers/jobs`).then((r) => r.status === 401, () => false)) break
      await new Promise((r) => setTimeout(r, 500))
    }
    this.browser = await chromium.launch({ channel: 'chromium' })
    if (this.shots) mkdirSync(this.shots, { recursive: true })
  }

  private async build(p: ChildProcess): Promise<void> {
    let said = ''
    const heard = (d: Buffer): void => { said += d }
    p.stdout?.on('data', heard)
    p.stderr?.on('data', heard)
    const code = await new Promise((done) => p.on('close', done))
    if (code !== 0 && this.shots) { mkdirSync(this.shots, { recursive: true }); writeFileSync(path.join(this.shots, 'failed-build.txt'), said.slice(-20_000)) }
    assert.equal(code, 0, `next build: ${said.split('\n').filter((l) => l.trim() && !/rowserslist|code-tree-hash|caniuse/.test(l)).join(' ').slice(-600)}`)
  }

  private bad = 0
  /** What the page and the database said, when something fails. Then every window is closed. */
  async afterEach(error: unknown): Promise<void> {
    if (error && this.shots) {
      this.bad++
      // What the server looked up just before it refused the last press. Only the questions to the database, never a value.
      const lines = this.log.split('\n')
      const refused = lines.findLastIndex((l) => /^ (?:POST|PUT|PATCH|DELETE) .* 4\d\d in \d/.test(l))
      for (const [i, p] of this.browser.contexts().flatMap((c) => c.pages()).entries()) await p.screenshot({ path: path.join(this.shots, `failed-${this.bad}-${i}.png`) }).catch(() => {})
      const [rows, acts] = await Promise.all([this.t.q(`SELECT "goal","coworkerId","status","statusReason","answer" FROM "CoworkerJob" ORDER BY "createdAt"`), this.t.q(`SELECT "tool","action","status","reason" FROM "CoworkerAction" ORDER BY "createdAt"`)])
      writeFileSync(path.join(this.shots, `failed-${this.bad}.txt`), JSON.stringify({ rows, acts, problems: this.problems, beforeRefusal: lines.slice(Math.max(0, refused - 60), refused).map((l) => l.slice(0, 400)), pressed: lines.filter((l) => /^ (?:POST|PUT|PATCH|DELETE) | [45]\d\d in \d/.test(l)).slice(-25) }, (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v), 1) + this.log.slice(-6000))
    }
    for (const h of this.holds.values()) h.open()
    await Promise.all(this.browser.contexts().map((c) => c.close()))
  }

  async stop(): Promise<void> {
    this.over = true
    this.worker?.stop()
    this.errands?.stop()
    for (const h of this.holds.values()) h.open()
    await this.working
    await this.browser?.close()
    if (this.app?.pid) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(this.app.pid), '/t', '/f'])
      else try { process.kill(-this.app.pid, 'SIGKILL') } catch { /* it has already ended */ }
    }
    for (const [f, was] of this.touched) writeFileSync(f, was)
    if (this.shots && this.broke.length > 0) writeFileSync(path.join(this.shots, 'failed-server.txt'), this.broke.join('\n'))
    await this.t?.close()
  }

  /** `device`: a pretend fingerprint reader stands ready. */
  async signIn(id: string, o: { device?: boolean; phone?: boolean } = {}): Promise<{ page: Page; ctx: BrowserContext }> {
    const ctx = await this.browser.newContext({ viewport: o.phone ? { width: 390, height: 844 } : { width: 1280, height: 900 } })
    ctx.setDefaultTimeout(120_000)
    const page = await ctx.newPage()
    if (o.device !== false) {
      const cdp = await ctx.newCDPSession(page)
      await cdp.send('WebAuthn.enable')
      await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })
    }
    const res = await ctx.request.post(`${this.origin}/api/auth/login`, { data: { email: `${id}@forge.test`, password: this.password }, headers: { origin: this.origin } })
    assert.equal(res.status(), 200, await res.text())
    return { page, ctx }
  }

  async call(who: { ctx: BrowserContext }, method: 'get' | 'post', at: string, data?: unknown, origin = this.origin): Promise<{ status: number; error: string | null; data: Record<string, unknown> }> {
    const r = await who.ctx.request[method](`${this.origin}/api/coworkers/${at}`, { ...(data === undefined ? {} : { data }), headers: { origin } })
    const body = (await r.json().catch(() => ({}))) as { data?: Record<string, unknown>; error?: string | null }
    return { status: r.status(), error: body.error ?? null, data: body.data ?? {} }
  }

  async open(page: Page): Promise<void> {
    await page.goto(`${this.origin}/dashboard/coworkers`, { timeout: 120_000 })
    await page.getByRole('button', { name: /^AI model/ }).first().waitFor()
  }
  async begin(page: Page, goal: string, mate?: string): Promise<void> {
    await this.open(page)
    if (mate) await page.getByRole('group', { name: 'Your team' }).getByRole('button', { name: mate }).click()
    await page.getByLabel('What should get done?').fill(goal)
    await page.getByRole('button', { name: 'Send message' }).click()
  }

  /** Words that are too faint, from every moment a picture was taken of. */
  readonly faint: string[] = []
  /** The same moment four times: wide and phone, light and dark. */
  async shot(page: Page, name: string, o: { phone?: boolean; /** Brought into sight first. */ at?: Locator } = {}): Promise<void> {
    if (!this.shots) return
    const was = page.viewportSize()!
    // The first look at a page of `next dev` takes a while: a picture of "Opening" shows nobody anything.
    await page.waitForFunction(() => ![...document.querySelectorAll('[role=status]')].some((e) => /^Opening\W*$/.test((e.textContent ?? '').trim())), null, { timeout: 30_000 }).catch(() => {})
    for (const phone of o.phone === false ? [false] : [false, true]) {
      await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1280, height: 900 })
      for (const dark of [false, true]) {
        await page.evaluate(`document.documentElement.classList.toggle('dark', ${dark})`)
        await o.at?.scrollIntoViewIfNeeded()
        await page.waitForTimeout(400)
        // On a busy machine a colour may still be on its way. What turns for ever is not waited for.
        await page.evaluate(() => Promise.race([Promise.allSettled(document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished)), new Promise((r) => setTimeout(r, 5000))]).then(() => null))
        this.faint.push(...(await hardToRead(page)).map((f) => `${name} ${dark ? 'dark' : 'light'}: ${f}`))
        await page.screenshot({ path: path.join(this.shots, `${name}-${phone ? 'phone' : 'wide'}-${dark ? 'dark' : 'light'}.png`) })
      }
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      assert.ok(wide <= 1, `${name}: nothing sticks out sideways`)
    }
    await page.setViewportSize(was)
  }
}
