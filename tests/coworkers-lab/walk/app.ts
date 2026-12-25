// The real Forge app on its own port, the real worker program, a real Postgres and a real browser, for the walk through
// the page. Pretend: the AI model, the search and the speech program (see model-place.ts), and all names.
import '../plain-ok'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test'
import bcrypt from 'bcryptjs'

import { freshDatabase, type TestDb } from '../../integration/coworkers/harness'
import { startNext, stopNext } from '../next-app'
import { PAGE_CODE } from './controls'
import { ModelPlace } from './model-place'
import { PRETEND, watch } from './watch'

const PEOPLE = [['asha', 'Asha', 'EMPLOYEE'], ['ravi', 'Ravi', 'EMPLOYEE'], ['boss', 'Boss', 'ADMIN']] as const
export type Who = (typeof PEOPLE)[number][0]
const CONFIG = readdirSync('.').find((f) => /^next\.config\.(?:m?js|ts)$/.test(f)) ?? 'next.config.js'
/** `next dev` rewrites the first two; they are put back afterwards. */
const TOUCHED = ['tsconfig.json', 'next-env.d.ts', CONFIG]
/** `next dev` throws a part of the app away when nobody used it for a minute, and builds it again: then each press waits for that. */
const KEEP_ALL = "  onDemandEntries: { maxInactiveAge: 7_200_000, pagesBufferLength: 500 },\n"
/** Every address of the coworkers in the app. */
const ROUTES = (): string[] => (readdirSync('app/api/coworkers', { recursive: true }) as string[]).filter((f) => /(?:^|[\\/])route\.ts$/.test(f)).map((f) => `/api/coworkers/${f.replace(/\\/g, '/').replace(/\/?route\.ts$/, '').replace(/\[[^\]]+\]/g, 'none')}`)
/**
 * The app as the real server has it: built first, then quick, also on a full machine. Its elements carry one thing more than the
 * real ones: the line of our code they came from, so a button that no number used is found here too.
 */
export const BUILT = (): boolean => process.env.COWORKERS_WALK_BUILT === '1'
const DIST = '.next-suite-dev-walk'
const MARKED = `  webpack: (c) => { c.module.rules.push({ test: /\\.tsx$/, include: ${JSON.stringify(path.resolve(PAGE_CODE))}, enforce: 'pre', use: [${JSON.stringify(path.resolve('tests/coworkers-lab/walk/mark-places.cjs'))}] }); return c },\n`
/** The first time a page is opened, the app has to build it first. */
const SLOW = 180_000

export class WalkApp {
  t!: TestDb
  browser!: Browser
  readonly model = new ModelPlace()
  readonly origin: string
  log = ''
  /** How long the app took to answer the page, by address, in ms. */
  readonly took = new Map<string, number[]>()
  private readonly running: ChildProcess[] = []
  private built: ChildProcess | null = null
  /** Where the worker keeps the list of what was deleted. Without it, it does not start. */
  private readonly book = mkdtempSync(path.join(tmpdir(), 'walk-book-'))
  private readonly password = randomBytes(12).toString('base64url')
  private was: Array<readonly [string, string]> = []
  constructor(private readonly port: number, private readonly firms: readonly string[]) { this.origin = `http://localhost:${port}` }

  private run(args: string[], env: Record<string, string>): void {
    // A group of its own on Linux, so its helpers can be stopped with it.
    const p = spawn(process.execPath, args, { detached: process.platform !== 'win32', env: { ...process.env, ...env } as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'] })
    this.hear(p)
    this.running.push(p)
  }
  private hear(p: ChildProcess): void { for (const s of [p.stdout!, p.stderr!]) s.on('data', (d) => { this.log = `${this.log}${String(d)}`.slice(-60_000) }) }

  async start(): Promise<void> {
    this.was = TOUCHED.map((f) => [f, readFileSync(f, 'utf8')] as const)
    const config = this.was.find(([f]) => f === CONFIG)![1]
    assert.equal(config.split('  distDir:').length, 2, 'the place in the settings of the app')
    // Strict mode asks everything twice, which the real Forge never does.
    writeFileSync(CONFIG, config.replace('  distDir:', () => `${BUILT() ? MARKED : KEEP_ALL}  distDir:`).replace('reactStrictMode: true', 'reactStrictMode: false'))
    this.t = await freshDatabase({ withForge: true })
    await this.model.start()
    await this.people()
    const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const both = { DATABASE_URL: this.t.url, DIRECT_URL: this.t.url, JWT_SECRET: randomBytes(32).toString('hex'), FIELD_ENCRYPTION_KEY: randomBytes(32).toString('hex'), COWORKERS_ORG_IDS: this.firms.join(','), COWORKERS_ORIGINS: this.origin }
    this.run(['--import', 'tsx', 'coworkers/worker/main.ts'], {
      ...both, NODE_ENV: 'production', COWORKERS_FORGE_HOSTS: 'forge.test', COWORKERS_TICKET_KEY: `k1:${randomBytes(32).toString('base64')}`, COWORKERS_SEARCH_URL: this.model.url, COWORKERS_AT_ONCE: '12',
      COWORKERS_COMMAND_PRIVATE_KEY: pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'), COWORKERS_MODEL_PLACES: '16',
      COWORKERS_BOOK_DIR: this.book,
    })
    const web = {
      ...both, NEXT_DIST_DIR: DIST, COWORKERS_SITE_ID: 'localhost', COWORKERS_COMMAND_PUBLIC_KEY: pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
      COWORKERS_SPEECH_URL: this.model.url, COWORKERS_SPEECH_KEY: 'pretend-speech-key',
    }
    if (BUILT()) { this.built = await startNext(this.port, { ...process.env, ...web }); this.hear(this.built) } else this.run(['node_modules/next/dist/bin/next', 'dev', '-p', String(this.port)], web)
    for (let i = 0; i < 400; i++) {
      if (await fetch(`${this.origin}/api/coworkers/jobs`).then((r) => r.status === 401, () => false)) break
      await new Promise((r) => setTimeout(r, 500))
    }
    // Without the worker no job moves, and every scene with a job would fail for the wrong reason.
    const stands = /"what":"cannot start"[^\n]*/.exec(this.log)
    assert.equal(stands, null, `the worker cannot start: ${stands?.[0] ?? ''}`)
    this.browser = await chromium.launch({ channel: 'chromium', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
  }

  /** One firm for each scene, so no scene can disturb another. */
  private async people(): Promise<void> {
    const { q } = this.t
    const hash = await bcrypt.hash(this.password, 4)
    for (const f of this.firms) {
      await q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ($1,$2,$1,now())`, f, `Firm ${f}`)
      for (const [id, name, role] of PEOPLE) await q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$3,$4,$5,$6::"Role",false,now())`, `${f}-${id}`, f, name, `${id}@${f}.test`, hash, role)
      await q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ($1,$2,'Lake House','ACTIVE','MEDIUM',$3,now())`, `${f}-lake`, f, `${f}-asha`)
      for (const id of ['asha', 'boss']) await q(`INSERT INTO "ProjectMember" ("id","organizationId","userId","projectId") VALUES ($1,$2,$3,$4)`, `${f}-m-${id}`, f, `${f}-${id}`, `${f}-lake`)
      await q(`INSERT INTO "Task" ("id","organizationId","title","status","priority","assigneeId","projectId","dueDate","updatedAt") VALUES ($1,$2,'Send drawings','TODO','HIGH',$3,$4, now() - interval '3 days', now())`, `${f}-t1`, f, `${f}-asha`, `${f}-lake`)
    }
    for (const [id, name] of [['main', 'Main model'], ['second', 'Second model']]) await q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*',$1,$2,$1,$3,true,60000,4000,0,0,'{tools}',true)`, id, name, `${this.model.url}/v1`)
  }

  async stop(): Promise<void> {
    this.model.stop()
    await this.browser?.close()
    if (BUILT()) stopNext(this.built, DIST)
    for (const p of this.running) {
      if (!p.pid) continue
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(p.pid), '/t', '/f'])
      else try { process.kill(-p.pid, 'SIGKILL') } catch { /* it has already ended */ }
    }
    for (const [f, was] of this.was) writeFileSync(f, was)
    rmSync(this.book, { recursive: true, force: true })
    await this.t?.close()
  }

  /** A pretend fingerprint reader stands ready. */
  async signIn(firm: string, who: Who, onSaw: (json: string) => void, tell: string): Promise<{ page: Page; ctx: BrowserContext }> {
    const ctx = await this.browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, /* Drawing moving faces without a graphics card takes the whole machine. */ reducedMotion: 'reduce' })
    ctx.setDefaultTimeout(30_000)
    ctx.setDefaultNavigationTimeout(SLOW)
    await ctx.exposeBinding(tell, (_s, json: string) => onSaw(json))
    await ctx.addInitScript(watch(BUILT()))
    await ctx.addInitScript(PRETEND)
    const page = await ctx.newPage()
    ctx.on('requestfinished', (r) => {
      if (!r.url().includes('/api/coworkers/')) return
      const at = new URL(r.url()).pathname.replace(/\/(?:c[a-z0-9]{20,}|[0-9a-f-]{30,})/g, '/*')
      this.took.set(at, [...(this.took.get(at) ?? []), Math.round(r.timing().responseEnd)])
    })
    const cdp = await ctx.newCDPSession(page)
    await cdp.send('WebAuthn.enable')
    await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })
    const res = await ctx.request.post(`${this.origin}/api/auth/login`, { data: { email: `${who}@${firm}.test`, password: this.password }, headers: { origin: this.origin }, timeout: SLOW })
    assert.equal(res.status(), 200, 'signed in')
    return { page, ctx }
  }

  /** How long the app itself needs for the smallest answer, in seconds. A slow app is no broken button. */
  async answersIn(): Promise<number> {
    const from = Date.now()
    await fetch(`${this.origin}/api/coworkers/jobs`, { signal: AbortSignal.timeout(60_000) }).catch(() => null)
    return (Date.now() - from) / 1000
  }
  slowText(): string {
    return [...this.took].map(([at, all]) => ({ at, all: [...all].sort((a, b) => a - b) })).sort((a, b) => b.all.at(-1)! - a.all.at(-1)!)
      .map(({ at, all }) => `${at}: ${all.length} answers, half within ${all[Math.floor(all.length / 2)]} ms, the slowest ${all.at(-1)} ms, over two seconds ${all.filter((x) => x > 2000).length}`).join('\n')
  }

  /** Opens every part of the page once, so no later step has to wait while the app builds it. */
  async warm(page: Page): Promise<void> {
    if (!BUILT()) for (const at of ROUTES()) await page.context().request.get(`${this.origin}${at}`, { timeout: SLOW }).catch(() => null)
    this.took.clear()
    await page.goto(`${this.origin}/dashboard/coworkers`, { timeout: SLOW })
    // A page that cannot be built never comes: say so at once, with the file.
    const built = page.getByRole('option', { name: /Main model/ }).first().waitFor({ state: 'attached', timeout: SLOW })
    let over = false
    const broken = async (): Promise<void> => { while (!over) { const m = /⨯ (\.\/(?:components|app|lib)\/\S+)/.exec(this.log); if (m) throw new Error(`the page cannot be built, see ${m[1]!} in app-log.txt`); await new Promise((r) => { setTimeout(r, 1000).unref() }) } }
    try { await Promise.race([built, broken()]) } finally { over = true }
  }
}
