// The real Forge app, a real Postgres, the real worker and a real browser, for the model screens. Pretend: every model
// service (a small internet on this machine), our own machines, and all names. No real call, no real key.
import './plain-ok'
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

process.env.FIELD_ENCRYPTION_KEY ??= randomBytes(24).toString('hex')

import { chromium, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test'
import bcrypt from 'bcryptjs'

import { modelTest } from '../../lib/coworkers/check-model'
import { CheckRunner } from '../../lib/coworkers/check-run'
import { Errands } from '../../lib/coworkers/errands'
import { openAiStyleCaller } from '../../lib/coworkers/model-client'
import type { ModelAsk, ModelCaller, ModelReply } from '../../lib/coworkers/model-door'
import { modelKeys } from '../../lib/coworkers/model-keys'
import { ModelLooks } from '../../lib/coworkers/model-look'
import { afterModelCheck } from '../../lib/coworkers/model-passed'
import { freshDatabase, keys, type TestDb } from '../integration/coworkers/harness'
import { wholeWorker, type Whole } from '../integration/coworkers/whole-worker'
import { GROQ_LIST, OPENROUTER_LIST, pretendChat, pretendInternet, type Internet, type Script } from '../unit/coworkers/pretend-services'
import { hardToRead } from './readable'

export const GOOD_KEY = 'pretend-key-groq'
const STAGE = 'app/dashboard/models-stage'
/** Passes the check of a new model. */
const good: Script = (_n, h) => {
  const said = JSON.stringify(h.body)
  return said.includes('get_price') ? { calls: [{ name: 'get_price', args: { material: 'cement' } }] } : { text: /The gate code is ([\w-]+)\./.exec(said)?.[1] ?? 'ready' }
}

export class ModelsApp {
  t!: TestDb
  net!: Internet
  browser!: Browser
  /** What our own machines and the services that stand in the list from the start say. */
  play: (model: string, ask: ModelAsk) => string | Promise<string> = (m) => `Written by ${m}.`
  readonly problems: string[] = []
  readonly faint: string[] = []
  log = ''
  readonly origin: string
  private app: ChildProcess | null = null
  private whole: Whole | null = null
  private errands: Errands | null = null
  private working: Promise<unknown> = Promise.resolve()
  private readonly password = randomBytes(12).toString('base64url')
  private readonly shots = process.env.COWORKERS_SHOTS
  /** `next dev` rewrites these two; they are put back afterwards. */
  private readonly touched = ['tsconfig.json', 'next-env.d.ts'].map((f) => [f, readFileSync(f)] as const)

  constructor(private readonly port: number, private readonly dist: string) { this.origin = `http://localhost:${port}` }

  async start(): Promise<void> {
    mkdirSync(STAGE, { recursive: true })
    copyFileSync('tests/coworkers-lab/models/stage.tsx.txt', path.join(STAGE, 'page.tsx'))
    this.t = await freshDatabase({ withForge: true })
    const { t } = this
    await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','Firm A','firm-a',now()),('firm-b','Firm B','firm-b',now())`)
    const hash = await bcrypt.hash(this.password, 4)
    for (const [id, org, role] of [['asha', 'firm-a', 'EMPLOYEE'], ['ravi', 'firm-a', 'EMPLOYEE'], ['boss', 'firm-a', 'ADMIN'], ['omar', 'firm-b', 'ADMIN']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","updatedAt") VALUES ($1,$2,initcap($1),$3,$4,$5::"Role",now())`, id, org, `${id}@forge.test`, hash, role)
    this.net = await pretendInternet({ 'api.groq.com': pretendChat(good, GOOD_KEY, GROQ_LIST), 'openrouter.ai': pretendChat(good, 'pretend-key-router', OPENROUTER_LIST) })
    // A model an admin added is asked the real way, over the pretend internet; the ones on the list from the start are played by the test.
    const real = openAiStyleCaller({ keyFor: modelKeys({ db: t.db, ofRig: () => null }), outbound: this.net.outbound, againMs: [1, 1, 1] })
    const call: ModelCaller = async (m, ask, signal) => (m.id.startsWith('m-') ? real(m, ask, signal) : { text: await this.play(m.id, ask), toolCalls: [], finish: 'stop', tokensIn: 4000, tokensOut: 300 } satisfies ModelReply)
    this.whole = wholeWorker(t.db, call, { atOnce: 3 })
    const looks = new ModelLooks({ db: t.db, outbound: this.net.outbound })
    const checks = new CheckRunner({ db: t.db, stillHere: async () => true, does: { model: modelTest({ db: t.db, keys, call, queueFor: () => null }) }, after: afterModelCheck })
    this.errands = new Errands([{ name: 'look', go: () => looks.runOne() }, { name: 'check', go: () => checks.runOne('model') }], (part, e) => this.problems.push(`${part}: ${String(e)}`))
    this.working = Promise.all([this.errands.keepGoing(80), ...this.whole.crew.workers.map((w) => w.keepGoing(80))])
    this.app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', String(this.port)], {
      // A group of its own on Linux, so its helpers can be stopped with it.
      detached: process.platform !== 'win32',
      env: { ...process.env, NEXT_DIST_DIR: this.dist, DATABASE_URL: t.url, DIRECT_URL: t.url, JWT_SECRET: randomBytes(32).toString('hex'), COWORKERS_ORG_IDS: 'firm-a,firm-b', COWORKERS_SITE_ID: 'localhost', COWORKERS_ORIGINS: this.origin, COWORKERS_COMMAND_PUBLIC_KEY: generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64') },
    })
    this.app.stdout?.on('data', (d) => (this.log += d))
    this.app.stderr?.on('data', (d) => (this.log += d))
    for (let i = 0; i < 400; i++) {
      if (await fetch(`${this.origin}/api/coworkers/jobs`).then((r) => r.status === 401, () => false)) break
      await new Promise((r) => setTimeout(r, 500))
    }
    this.browser = await chromium.launch({ channel: 'chromium' })
    if (this.shots) mkdirSync(this.shots, { recursive: true })
  }

  async model(id: string, o: { name: string; inside?: boolean; price?: number; out?: number; reads?: number; marks?: string[]; settings?: unknown; org?: string }): Promise<void> {
    await this.t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","workAllowed","paidNoTraining","contextTokens","maxOutput","inMicros","outMicros","marks","enabled","settings") VALUES ($1,$2,$3,$2,'https://x.example/v1',$4::boolean,true,true,$5::int,4000,$6::bigint,$7::bigint,$8::text[],true,$9::jsonb)`,
      o.org ?? '*', id, o.name, o.inside ?? false, o.reads ?? 60_000, o.price ?? 0, o.out ?? o.price ?? 0, o.marks ?? ['chat', 'tools'], JSON.stringify(o.settings ?? {}))
  }
  async empty(): Promise<void> {
    await this.t.q(`DELETE FROM "CoworkerJob" WHERE "parentJobId" IS NOT NULL`)
    for (const table of ['CoworkerCompare', 'CoworkerMoneyAsk', 'CoworkerMoneyNote', 'CoworkerModelCall', 'CoworkerJob', 'CoworkerModel', 'CoworkerModelChoice', 'CoworkerModelUse', 'CoworkerModelExam', 'CoworkerModelKey', 'CoworkerModelLook', 'CoworkerCheck', 'CoworkerSwitch', 'CoworkerBudget']) await this.t.q(`DELETE FROM "${table}"`)
    this.play = (m) => `Written by ${m}.`
  }

  private bad = 0
  /** What the page and the database said, when something fails. Then every window is closed. */
  async afterEach(error: unknown): Promise<void> {
    if (error && this.shots) {
      this.bad++
      for (const [i, p] of this.browser.contexts().flatMap((c) => c.pages()).entries()) await p.screenshot({ path: path.join(this.shots, `failed-${this.bad}-${i}.png`) }).catch(() => {})
      const rows = await this.t.q(`SELECT "goal","coworkerId","modelId","status","statusReason","answer" FROM "CoworkerJob" ORDER BY "createdAt"`)
      writeFileSync(path.join(this.shots, `failed-${this.bad}.txt`), JSON.stringify({ rows, problems: this.problems, errors: this.whole?.errors }, (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v), 1) + this.log.slice(-6000))
    }
    await Promise.all(this.browser.contexts().map((c) => c.close()))
  }

  async stop(): Promise<void> {
    this.errands?.stop()
    for (const w of this.whole?.crew.workers ?? []) w.stop()
    await this.working
    await this.browser?.close()
    if (this.app?.pid) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(this.app.pid), '/t', '/f'])
      else try { process.kill(-this.app.pid, 'SIGKILL') } catch { /* it has already ended */ }
    }
    rmSync(STAGE, { recursive: true, force: true })
    for (const [f, was] of this.touched) writeFileSync(f, was)
    await this.net?.close()
    await this.t?.close()
  }
  get faults(): string[] { return [...this.problems, ...(this.whole?.errors ?? [])] }

  async signIn(id: string, o: { phone?: boolean } = {}): Promise<{ page: Page; ctx: BrowserContext }> {
    const ctx = await this.browser.newContext({ viewport: o.phone ? { width: 390, height: 844 } : { width: 1280, height: 900 } })
    ctx.setDefaultTimeout(90_000)
    const page = await ctx.newPage()
    const res = await ctx.request.post(`${this.origin}/api/auth/login`, { data: { email: `${id}@forge.test`, password: this.password }, headers: { origin: this.origin } })
    assert.equal(res.status(), 200, await res.text())
    return { page, ctx }
  }
  open(page: Page, part: 'models' | 'compare' | 'job'): Promise<unknown> { return page.goto(`${this.origin}/dashboard/models-stage?part=${part}`, { timeout: 120_000 }) }

  /** The same moment four times: wide and phone, light and dark. Words too faint to read are noted. */
  async shot(page: Page, name: string, at?: Locator): Promise<void> {
    if (!this.shots) return
    const was = page.viewportSize()!
    for (const phone of [false, true]) {
      await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1280, height: 900 })
      for (const dark of [false, true]) {
        await page.evaluate(`document.documentElement.classList.toggle('dark', ${dark})`)
        await at?.scrollIntoViewIfNeeded()
        await page.waitForTimeout(350)
        this.faint.push(...(await hardToRead(page)).map((f) => `${name} ${dark ? 'dark' : 'light'}: ${f}`))
        await page.screenshot({ path: path.join(this.shots, `${name}-${phone ? 'phone' : 'wide'}-${dark ? 'dark' : 'light'}.png`) })
      }
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      assert.ok(wide <= 1, `${name}: nothing sticks out sideways`)
    }
    await page.evaluate(`document.documentElement.classList.remove('dark')`)
    await page.setViewportSize(was)
  }
}
