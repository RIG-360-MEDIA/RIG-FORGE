// The real Forge app on its own port, a real Postgres, the worker's own house-keeping and a real browser with a device key,
// for the screens to look after coworkers. All firms, people and texts are made up.
import '../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test'
import bcrypt from 'bcryptjs'

import { Alerts } from '../../lib/coworkers/alerts'
import { House } from '../../lib/coworkers/house'
import { adminWorld, type AdminWorld } from '../integration/coworkers/admin-world'
import { hardToRead } from './readable'

const FIRMS = [['firm-a', 'Asha & Sons'], ['firm-b', 'Zoya Builders'], ['firm-r', 'Rigo Works']] as const
const PEOPLE = [['boss', 'firm-a', 'ADMIN'], ['asha', 'firm-a', 'EMPLOYEE'], ['ravi', 'firm-a', 'EMPLOYEE'], ['meera', 'firm-a', 'EMPLOYEE'], ['zoya', 'firm-b', 'ADMIN'], ['omar', 'firm-b', 'EMPLOYEE'], ['rigo', 'firm-r', 'ADMIN']] as const

type DeviceKey = { credentialId: string; isResidentCredential: boolean; privateKey: string; signCount: number; rpId?: string; userHandle?: string }

export class AdminApp {
  w!: AdminWorld
  browser!: Browser
  readonly problems: string[] = []
  /** Words that are too faint, from every moment a picture was taken of. */
  readonly faint: string[] = []
  readonly origin: string
  private log = ''
  private readonly devices = new Map<string, Map<string, DeviceKey>>()
  private app: ChildProcess | null = null
  private house: House | null = null
  private working: Promise<unknown> = Promise.resolve()
  private readonly password = randomBytes(12).toString('base64url')
  private readonly shots = process.env.COWORKERS_SHOTS
  /** `next dev` rewrites these two; they are put back afterwards. */
  private readonly touched = ['tsconfig.json', 'next-env.d.ts'].map((f) => [f, readFileSync(f)] as const)

  constructor(private readonly port: number, private readonly dist: string) { this.origin = `http://localhost:${port}` }

  async start(): Promise<void> {
    const hash = await bcrypt.hash(this.password, 4)
    this.w = await adminWorld(async (t) => {
      for (const [id, name] of FIRMS) await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ($1,$2,$1,now())`, id, name)
      for (const [id, org, role] of PEOPLE) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","updatedAt") VALUES ($1,$2,$3,$4,$5,$6::"Role",now())`, id, org, id[0]!.toUpperCase() + id.slice(1), `${id}@forge.test`, hash, role)
    })
    const { db, t } = this.w
    const alerts = new Alerts({ db })
    this.house = new House({ db, version: '1.4.2', canLook: () => false, watch: () => alerts.look(), onError: (part, e) => this.problems.push(`${part}: ${String(e)}`) })
    await this.house.start()
    this.working = this.house.keepGoing()
    this.app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', String(this.port)], {
      // A group of its own on Linux, so its helpers can be stopped with it.
      detached: process.platform !== 'win32',
      env: { ...process.env, NEXT_DIST_DIR: this.dist, DATABASE_URL: t.url, DIRECT_URL: t.url, JWT_SECRET: randomBytes(32).toString('hex'), FIELD_ENCRYPTION_KEY: randomBytes(32).toString('hex'), COWORKERS_ORG_IDS: FIRMS.map(([id]) => id).join(','), COWORKERS_SITE_ID: 'localhost', COWORKERS_ORIGINS: this.origin, COWORKERS_RIG_PEOPLE: 'firm-r:rigo' },
    })
    this.app.stdout?.on('data', (d) => (this.log += d))
    this.app.stderr?.on('data', (d) => (this.log += d))
    for (let i = 0; i < 400; i++) {
      if (await fetch(`${this.origin}/api/coworkers/may`).then((r) => r.status === 401, () => false)) break
      await new Promise((r) => setTimeout(r, 500))
    }
    this.browser = await chromium.launch({ channel: 'chromium' })
    if (this.shots) mkdirSync(this.shots, { recursive: true })
  }

  /** What the page and the server said, when something fails. Then every window is closed. */
  async afterEach(error: unknown): Promise<void> {
    if (error && this.shots) {
      for (const [i, p] of this.browser.contexts().flatMap((c) => c.pages()).entries()) await p.screenshot({ path: path.join(this.shots, `failed-${i}.png`), fullPage: true }).catch(() => {})
      writeFileSync(path.join(this.shots, 'failed.txt'), `${JSON.stringify(this.problems, null, 1)}\n${this.log.split('\n').filter((l) => !/prisma:query|^ {2,}(?:FROM|WHERE|SELECT|JOIN|AND|LEFT)/.test(l)).join('\n').slice(-12000)}`)
    }
    await Promise.all(this.browser.contexts().map((c) => c.close()))
  }

  async stop(): Promise<void> {
    this.house?.stop()
    await this.working
    await this.browser?.close()
    if (this.app?.pid) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(this.app.pid), '/t', '/f'])
      else try { process.kill(-this.app.pid, 'SIGKILL') } catch { /* it has already ended */ }
    }
    for (const [f, was] of this.touched) writeFileSync(f, was)
    await this.w?.close()
  }

  /** Signs in, with a pretend fingerprint reader ready, and opens one part. */
  async open(id: string, query = '', o: { phone?: boolean } = {}): Promise<{ page: Page; ctx: BrowserContext }> {
    const ctx = await this.browser.newContext({ viewport: o.phone ? { width: 390, height: 844 } : { width: 1280, height: 900 }, acceptDownloads: true })
    ctx.setDefaultTimeout(60_000)
    const page = await ctx.newPage()
    const cdp = await ctx.newCDPSession(page)
    await cdp.send('WebAuthn.enable')
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })
    // The same person has the same device in every window.
    const mine = this.devices.get(id) ?? new Map<string, DeviceKey>()
    this.devices.set(id, mine)
    for (const credential of mine.values()) await cdp.send('WebAuthn.addCredential', { authenticatorId, credential })
    for (const e of ['WebAuthn.credentialAdded', 'WebAuthn.credentialAsserted'] as const) cdp.on(e, ({ credential }: { credential: DeviceKey }) => { mine.set(credential.credentialId, credential) })
    const res = await ctx.request.post(`${this.origin}/api/auth/login`, { data: { email: `${id}@forge.test`, password: this.password }, headers: { origin: this.origin } })
    assert.equal(res.status(), 200, await res.text())
    page.on('pageerror', (e) => this.problems.push(`page: ${String(e)}`))
    await page.goto(`${this.origin}/dashboard/coworkers/admin${query}`, { timeout: 120_000 })
    await page.getByRole('heading', { name: 'Look after coworkers' }).waitFor({ timeout: 120_000 })
    return { page, ctx }
  }
  go(page: Page, part: string): Promise<void> { return page.getByRole('group', { name: 'Which part' }).getByRole('button', { name: part, exact: true }).click() }

  /** The same moment four times: wide and phone, light and dark. Too faint words and what sticks out are found on the way. */
  async shot(page: Page, name: string): Promise<void> {
    const was = page.viewportSize()!
    for (const phone of [false, true]) {
      await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1280, height: 900 })
      for (const dark of [false, true]) {
        await page.evaluate(`document.documentElement.classList.toggle('dark', ${dark})`)
        await page.waitForTimeout(300)
        this.faint.push(...(await hardToRead(page)).map((f) => `${name} ${dark ? 'dark' : 'light'}: ${f}`))
        if (this.shots) await page.screenshot({ path: path.join(this.shots, `${name}-${phone ? 'phone' : 'wide'}-${dark ? 'dark' : 'light'}.png`), fullPage: true })
      }
      assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 1, `${name}: nothing sticks out sideways`)
    }
    await page.evaluate(`document.documentElement.classList.remove('dark')`)
    await page.setViewportSize(was)
  }
}
