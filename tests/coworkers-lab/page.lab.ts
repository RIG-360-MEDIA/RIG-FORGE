// The first full path (P1): the real Forge app, a real sign-in, a real browser with a device key, a real Postgres
// and the separate worker. Pretend: the AI model (a script), the website form and all names.
//   node --import tsx --test tests/coworkers-lab/page.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { after, afterEach, before, test } from 'node:test'

import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test'
import bcrypt from 'bcryptjs'

import { Gate } from '../../lib/coworkers/gate'
import { ModelDoor, type ModelReply } from '../../lib/coworkers/model-door'
import { defFor, mayAsk, mayUse, nameOf } from '../../lib/coworkers/people'
import { Office } from '../../lib/coworkers/office'
import { Runner } from '../../lib/coworkers/runner'
import { teamTool } from '../../lib/coworkers/team'
import { ToolRegistry } from '../../lib/coworkers/tools'
import { fileTools } from '../../lib/coworkers/tools-files'
import { keepShown } from '../../lib/coworkers/shown'
import { issueTicket } from '../../lib/coworkers/ticket'
import { pictureTools } from '../../lib/coworkers/tools-pictures'
import { staffOf } from '../../lib/coworkers/staff'
import { Worker } from '../../lib/coworkers/worker'
import { oddResult, freshDatabase, keys, skip, type TestDb } from '../integration/coworkers/harness'
import { emptyOffice, officeTools, type Effect } from './book/office'

const PORT = 4387
const ORIGIN = `http://localhost:${PORT}`
const SHOTS = process.env.COWORKERS_SHOTS
let t: TestDb
let app: ChildProcess
let log = ''
let browser: Browser
let worker: Worker
let working: Promise<void>
const effects: Effect[] = []
const problems: string[] = []
/** What the pretend speech program was sent, and what it answers. */
const sounds: Array<{ key: string; first: string; size: number }> = []
let spoken: { status: number; text: string } = { status: 200, text: '' }
let speech: http.Server
/** `next dev` rewrites these two; they are put back afterwards. */
const touched = ['tsconfig.json', 'next-env.d.ts'].map((f) => [f, readFileSync(f)] as const)
const password = randomBytes(12).toString('base64url')
const VALUES = { plot: 'P-412', owner: 'Leela <img src=x onerror="document.title=\'hacked\'"> Nambiar' }

before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','Firm A','firm-a',now()),('firm-b','Firm B','firm-b',now())`)
  const hash = await bcrypt.hash(password, 4)
  for (const [id, org] of [['asha', 'firm-a'], ['ravi', 'firm-a'], ['zoya', 'firm-b']]) {
    await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","updatedAt") VALUES ($1,$2,$1,$3,$4,'EMPLOYEE'::"Role",now())`, id, org, `${id}@forge.test`, hash)
  }
  await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","updatedAt") VALUES ('boss','firm-a','boss','boss@forge.test',$1,'ADMIN'::"Role",now())`, hash)
  await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ('lake','firm-a','Lake House','ACTIVE','MEDIUM','asha',now())`)
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled")
             VALUES ('*','qwen','Qwen','q','http://x',true,60000,4000,0,0,'{tools,pictures}',true)`)
  const office = { ...emptyOffice(), forms: { permit: { fields: [{ name: 'plot', label: 'Plot' }, { name: 'owner', label: 'Owner' }] } } }
  const fileBox = new Office({ box: path.resolve('coworkers/office/box.mjs'), readable: ['coworkers/office', 'node_modules', 'lib/fonts'].map((p) => path.resolve(p, '*')) })
  const registry = new ToolRegistry([...officeTools(office, effects).filter((x) => x.id !== 'files'), ...fileTools({ db: t.db, office: fileBox }), teamTool(t.db, mayAsk, Date.now, nameOf), ...pictureTools({ office: fileBox, db: t.db, look: (c, ask) => door.ask(issueTicket({ orgId: c.orgId, userId: c.userId, projectId: c.projectId, coworkerId: c.coworkerId, jobId: c.jobId }, 'model-door', keys, Date.now()), `look:${c.actionId}`, ask) })])
  const gate = new Gate({ oddResult, db: t.db, tools: registry, keys, mayUse, stillHere: staffOf(['firm-a']) })
  const door = new ModelDoor({ db: t.db, keys, call: async (_m, ask) => ask.messages.some((m) => m.role === 'user' && m.image) ? { text: 'It says: Error 42, the disk is full.', toolCalls: [], finish: 'stop', tokensIn: 1, tokensOut: 1 } : script(ask.messages[0]!.text, ask.messages[1]!.text, ask.messages.filter((m) => m.role === 'assistant').length, ask.messages.at(-1)!.text, ask.messages.filter((m) => m.role === 'tool').at(-1)?.text ?? '', ask.messages.find((m) => m.text.startsWith('A coworker you asked has finished.'))?.text ?? '') })
  const runner = new Runner({ db: t.db, gate, door, keys, coworker: async (_o, id) => defFor(id, registry), onError: (id, e) => problems.push(`job ${id}: ${String(e)}`) })
  // The page says so when no worker is there. This one lives in the test itself.
  await t.q(`INSERT INTO "CoworkerAlive" ("worker","at") VALUES ('page-lab', now() + interval '1 day')`)
  worker = new Worker({ db: t.db, gate, door, runner, onError: (part, e) => problems.push(`${part}: ${String(e)}`) })
  working = worker.keepGoing(100)
  speech = http.createServer((req, res) => { const p: Buffer[] = []; req.on('data', (d: Buffer) => p.push(d)).on('end', () => { const b = Buffer.concat(p); sounds.push({ key: req.headers.authorization ?? '', first: b.subarray(0, 4).toString('hex'), size: b.length }); res.statusCode = spoken.status; res.end(JSON.stringify({ text: spoken.text })) }) })
  await new Promise<void>((done) => speech.listen(0, '127.0.0.1', done))
  app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', String(PORT)], {
    // A group of its own on Linux, so its helpers can be stopped with it.
    detached: process.platform !== 'win32',
    env: {
      ...process.env, NEXT_DIST_DIR: '.next-suite-dev-coworkers', DATABASE_URL: t.url, DIRECT_URL: t.url, JWT_SECRET: randomBytes(32).toString('hex'),
      FIELD_ENCRYPTION_KEY: randomBytes(32).toString('hex'), COWORKERS_ORG_IDS: 'firm-a', COWORKERS_SITE_ID: 'localhost', COWORKERS_ORIGINS: ORIGIN,
      COWORKERS_SPEECH_URL: `http://127.0.0.1:${(speech.address() as AddressInfo).port}`, COWORKERS_SPEECH_KEY: 'pretend-speech-key',
    },
  })
  app.stdout?.on('data', (d) => (log += d))
  app.stderr?.on('data', (d) => (log += d))
  for (let i = 0; i < 240; i++) {
    if (await fetch(`${ORIGIN}/api/coworkers/jobs`).then((r) => r.status === 401, () => false)) break
    await new Promise((r) => setTimeout(r, 500))
  }
  // Chrome's own pretend microphone: this computer's browser has no sound clock without a window.
  browser = await chromium.launch({ channel: 'chromium', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
}, { timeout: 240_000 })
afterEach(async (ctx) => {
  await picture(ctx as unknown as { error?: unknown })
  // Every window is closed after its test, or a small PC runs out of memory.
  await Promise.all(browser.contexts().map((c) => c.close()))
})
let bad = 0
async function picture(ctx: { error?: unknown }): Promise<void> {
  // What the page and the database said, when something fails.
  if (!ctx.error || !SHOTS) return
  bad++
  const pages = browser.contexts().flatMap((c) => c.pages())
  for (const [i, p] of pages.entries()) await p.screenshot({ path: path.join(SHOTS, `failed-${bad}-${i}.png`) }).catch(() => {})
  const rows = await t.q(`SELECT "goal","coworkerId","status","statusReason","leaseUntil","runs","steps","maxSteps" FROM "CoworkerJob" ORDER BY "createdAt"`)
  const acts = await t.q(`SELECT "tool","action","status","reason" FROM "CoworkerAction" ORDER BY "createdAt"`)
  writeFileSync(path.join(SHOTS, `failed-${bad}.txt`), JSON.stringify({ rows, acts, problems }, (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v), 1) + log.slice(-6000))
}
after(async () => {
  worker?.stop()
  await working
  await browser?.close()
  speech?.close()
  if (app?.pid) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(app.pid), '/t', '/f'])
    else try { process.kill(-app.pid, 'SIGKILL') } catch { /* it has already ended */ }
  }
  for (const [f, was] of touched) writeFileSync(f, was)
  await t?.close()
})

/** The head gives the form to the Browser coworker, which looks at it and asks to submit it. */
function script(who: string, goal: string, turn: number, last: string, came: string, helper: string): ModelReply {
  const say = (text: string): ModelReply => ({ text, toolCalls: [], finish: 'stop', tokensIn: 1, tokensOut: 1 })
  const use = (name: string, args: unknown): ModelReply => ({ text: '', finish: 'tool-calls', tokensIn: 1, tokensOut: 1, toolCalls: [{ id: 'x', name, args: JSON.stringify(args) }] })
  if (/What is next/.test(last)) return say('Next is the drawing set. Send me the plot number and I will start.')
  if (/You make documents/.test(who)) {
    if (turn === 0) return use('files__read', { file: /(\S+) "site notes/.exec(goal)![1], from: 0 })
    if (turn === 1) return use('docs__word', { name: 'Site report', title: 'Site report', letterhead: null, blocks: [{ kind: 'text', text: JSON.parse(came.slice(came.indexOf('{'), came.lastIndexOf('}') + 1)).text }] })
    return say('Site report.docx is ready. The fee is missing from your notes, so I left it out.')
  }
  if (/error on my screen/.test(goal)) return turn === 0 ? use('pictures__look', { file: /(\S+) "My screen/.exec(goal)![1], question: 'What is the error?' }) : say('Your disk is full. Empty the bin, then try again.')
  if (/This is what the person did/.test(goal)) return say('I wrote the skill down.')
  if (/head coworker/.test(who)) return turn === 0 ? use('team__ask', { why: 'its-own-tools', coworker: 'w02', task: goal }) : say(/submitted/.test(helper) ? 'The permit form is submitted.' : 'The form was not submitted, as you asked.')
  if (turn === 0) return use('forms__look', { form: 'permit' })
  if (turn === 1) return use('forms__submit', { form: 'permit', values: VALUES })
  return say(/^Done/.test(came) ? 'submitted' : 'not sent')
}

async function signIn(id: string): Promise<{ page: Page; ctx: BrowserContext }> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  // A busy computer compiles a page slowly the first time; slow is not wrong.
  ctx.setDefaultTimeout(120_000)
  const page = await ctx.newPage()
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })
  const res = await ctx.request.post(`${ORIGIN}/api/auth/login`, { data: { email: `${id}@forge.test`, password }, headers: { origin: ORIGIN } })
  assert.equal(res.status(), 200, await res.text())
  return { page, ctx }
}
async function shot(page: Page, name: string) {
  if (!SHOTS) return
  for (const dark of [false, true]) {
    await page.evaluate(`document.documentElement.classList.toggle('dark', ${dark})`)
    await page.waitForTimeout(500)
    await page.screenshot({ path: path.join(SHOTS, `${name}-${dark ? 'dark' : 'light'}.png`) })
  }
}
async function begin(page: Page, goal: string) {
  await page.goto(`${ORIGIN}/dashboard/coworkers`, { timeout: 120_000 })
  await page.getByLabel('What should get done?').fill(goal)
  await page.getByRole('button', { name: 'Send message' }).click()
}

test('from the page to a sent form: ask, see everything, add a device, say yes, sent once', { skip, timeout: 240_000 }, async () => {
  const { page } = await signIn('asha')
  await page.goto(`${ORIGIN}/dashboard/coworkers`, { timeout: 120_000 })
  await page.getByRole('button', { name: /^AI model/ }).first().waitFor()
  await shot(page, '1-start')
  await begin(page, 'Submit the permit form')
  const card = page.getByRole('region', { name: 'Needs your OK' })
  await card.waitFor({ timeout: 60_000 })
  assert.match(await card.innerText(), /P-412/)
  assert.match(await card.innerText(), /Needs your OK · Browser\s+Ends [^\n]+\s+Submit a web form/)
  assert.ok((await card.innerText()).includes(VALUES.owner), 'shown whole, as text')
  assert.equal(await page.title().then((x) => x.includes('hacked')), false)
  assert.equal(effects.length, 0, 'nothing sent before the yes')
  // The coworker that was asked, with its task, stands in the talk.
  const team = page.getByRole('region', { name: 'The team' })
  await team.getByRole('button', { name: /^Browser/ }).click()
  assert.equal(await team.getByText('Submit the permit form', { exact: true }).isVisible(), true)
  assert.equal(await team.getByRole('list', { name: 'What was done' }).or(team.getByText(/looked at/i)).first().isVisible(), true)
  await team.getByRole('button', { name: /^Browser/ }).click()
  assert.equal(await page.getByRole('complementary', { name: 'Forgie chat' }).count(), 0, 'only this chat on this page')
  await shot(page, '2-needs-yes')
  await page.setViewportSize({ width: 390, height: 800 })
  await shot(page, '6-phone-card')
  await page.setViewportSize({ width: 1280, height: 900 })
  await card.getByRole('button', { name: 'Add this device' }).click()
  await card.getByRole('button', { name: 'Send it' }).click()
  await page.getByLabel('Conversation').getByText('The permit form is submitted.').waitFor({ timeout: 60_000 })
  assert.deepEqual(effects, [{ action: 'forms.submit', args: { form: 'permit', values: VALUES } }])
  // The talk goes on after the answer.
  await page.getByLabel('Message Head').fill('Thank you. What is next?')
  await page.keyboard.press('Enter')
  await page.locator('p', { hasText: 'Thank you. What is next?' }).waitFor({ timeout: 30_000 })
  await page.getByLabel('Conversation').getByText('Next is the drawing set.').waitFor({ timeout: 60_000 })
  await shot(page, '3-finished')
  await page.setViewportSize({ width: 390, height: 800 })
  await shot(page, '4-phone')
  await page.getByRole('button', { name: 'Show coworkers and jobs' }).click()
  await shot(page, '5-phone-list')
  await page.getByRole('button', { name: 'Close this list' }).click()
  const gap = await page.evaluate(`(() => { const m = document.querySelector('[aria-label="Conversation"]').getBoundingClientRect(); return { page: document.documentElement.scrollHeight - innerHeight, bottom: innerHeight - m.bottom } })()`)
  console.log('# layout', JSON.stringify(gap))
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scrolling on a phone')
})

test("Don't: nothing is sent and the coworker carries on; Stop: the job ends", { skip, timeout: 240_000 }, async () => {
  effects.length = 0
  const { page } = await signIn('asha')
  await begin(page, 'Submit it, or not')
  await page.getByRole('button', { name: "Don't" }).click({ timeout: 60_000 })
  await page.getByLabel('Conversation').getByText('The form was not submitted').waitFor({ timeout: 60_000 })
  await begin(page, 'Then stop')
  await page.getByRole('region', { name: 'Needs your OK' }).waitFor({ timeout: 60_000 })
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await page.getByLabel('Conversation').getByText('You stopped it.').waitFor()
  assert.equal(await page.getByRole('region', { name: 'Needs your OK' }).count(), 0, 'no card is left behind')
  assert.equal(effects.length, 0)
})

test('other people, other firms, other websites and stale screens get nothing', { skip, timeout: 240_000 }, async () => {
  effects.length = 0
  const asha = await signIn('asha')
  const ravi = await signIn('ravi')
  const zoya = await signIn('zoya')
  const call = async (who: { ctx: BrowserContext }, method: 'get' | 'post', p: string, data?: unknown, headers: Record<string, string> = { origin: ORIGIN }) => {
    const r = await who.ctx.request[method](`${ORIGIN}/api/coworkers/${p}`, { ...(data === undefined ? {} : { data }), headers })
    return { status: r.status(), body: (await r.json()) as { data: never; error: string | null } }
  }
  const made = await call(asha, 'post', 'jobs', { goal: 'private goal 77', coworkerId: 'w02', modelId: 'qwen' })
  const id = (made.body.data as { id: string }).id
  let waiting: Array<{ id: string; hash: string }> = []
  for (let i = 0; i < 100 && waiting.length === 0; i++) {
    await new Promise((r) => setTimeout(r, 200))
    waiting = ((await call(asha, 'get', `jobs/${id}`)).body.data as { waiting: typeof waiting }).waiting
  }
  const shown = waiting.map((w) => ({ id: w.id, hash: w.hash }))
  assert.equal(shown.length, 1)
  assert.equal((await call(ravi, 'get', `jobs/${id}`)).status, 404)
  assert.ok(!JSON.stringify((await call(ravi, 'get', 'jobs')).body).includes('77'))
  assert.equal((await call(ravi, 'post', `jobs/${id}/stop`, {})).status, 409)
  assert.deepEqual((await call(ravi, 'post', 'yes', { shown })).body.error, 'not-your-decision')
  assert.equal((await call(ravi, 'post', 'no', shown[0])).status, 409)
  for (const p of ['jobs', `jobs/${id}`, 'choices']) assert.equal((await call(zoya, 'get', p)).status, 404, 'a firm without the feature')
  assert.equal((await call(zoya, 'post', 'yes', { shown })).status, 404)
  assert.equal((await fetch(`${ORIGIN}/api/coworkers/jobs`)).status, 401)
  for (const origin of ['https://evil.example', 'null', '', `${ORIGIN}.evil.example`]) assert.equal((await call(asha, 'post', 'no', shown[0], { origin })).status, 403, origin)
  assert.equal((await asha.ctx.request.post(`${ORIGIN}/api/coworkers/no`, { data: JSON.stringify(shown[0]), headers: { origin: ORIGIN, 'content-type': 'text/plain' } })).status(), 415)
  assert.equal((await call(asha, 'post', 'yes', { shown })).body.error, 'check-needed', 'a login alone is not a yes')
  assert.equal((await call(asha, 'post', 'yes', { shown: [{ ...shown[0], hash: 'old' }] })).body.error, 'content-changed')
  for (const bad of [{}, { shown: [] }, { shown, approvedBy: 'asha' }, { shown: 'all' }]) assert.equal((await call(asha, 'post', 'yes', bad)).status, 400)
  assert.equal((await call(asha, 'post', 'jobs', { goal: 'x', coworkerId: 'w99', modelId: 'qwen' })).body.error, 'no-such-coworker')
  assert.equal((await call(asha, 'post', 'jobs', { goal: 'x', coworkerId: 'w01', modelId: 'gpt' })).body.error, 'no-such-model')
  assert.equal((await call(asha, 'post', 'jobs', { goal: 'x', coworkerId: 'w01', modelId: 'qwen', userId: 'ravi' })).status, 400)
  await t.q(`UPDATE "User" SET "isActive" = false WHERE "id" = 'asha'`)
  assert.equal((await call(asha, 'get', 'jobs')).status, 401, 'someone who left')
  await t.q(`UPDATE "User" SET "isActive" = true WHERE "id" = 'asha'`)
  for (const [who, sql] of [['wrong firm', `"organizationId" = 'firm-b'`], ['inactive', `"isActive" = false`], ['new', `"isOnboarding" = true`]] as const) {
    await t.q(`UPDATE "User" SET "organizationId" = 'firm-a', "isActive" = true, "isOnboarding" = false WHERE "id" = 'ravi'`)
    const here = () => t.db.tx((q) => staffOf(['firm-a'])(q, 'firm-a', 'ravi'))
    assert.equal(await here(), true)
    await t.q(`UPDATE "User" SET ${sql} WHERE "id" = 'ravi'`)
    assert.equal(await here(), false, who)
  }
  // Back to normal, or later checks on ravi would pass only because he is locked out.
  await t.q(`UPDATE "User" SET "organizationId" = 'firm-a', "isActive" = true, "isOnboarding" = false WHERE "id" = 'ravi'`)
  assert.equal(effects.length, 0)
  assert.ok(!log.includes('private goal 77'), 'job text is not in the server log')
})

test('files: attach, see problems plainly, get a made Word file back, and nobody else can fetch it', { skip, timeout: 240_000 }, async () => {
  const { page, ctx } = await signIn('asha')
  await page.goto(`${ORIGIN}/dashboard/coworkers`, { timeout: 120_000 })
  await page.getByRole('button', { name: 'Documents' }).click()
  const pick = page.getByLabel('Files to attach')
  await pick.setInputFiles([{ name: 'site notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Plot P-412. Setback 3 m.') }, { name: 'virus.pdf', mimeType: 'application/pdf', buffer: Buffer.from('MZ\0\0') }])
  await page.getByText('Not a kind of file coworkers can use.').waitFor({ timeout: 60_000 })
  await page.getByLabel('What should get done?').fill('Write up the site notes')
  await shot(page, '7-attach')
  await page.getByRole('button', { name: 'Remove virus.pdf' }).click()
  await page.getByRole('button', { name: 'Send message' }).click()
  const talk = page.getByLabel('Conversation')
  await talk.getByText('Site report.docx is ready.').waitFor({ timeout: 90_000 })
  assert.equal(await talk.getByRole('link', { name: 'Download site notes.txt' }).count(), 1)
  await shot(page, '8-made-file')
  const [saved] = await Promise.all([page.waitForEvent('download'), talk.getByRole('link', { name: 'Download Site report.docx' }).click()])
  assert.equal(saved.suggestedFilename(), 'Site report.docx')
  const { default: mammoth } = await import('mammoth')
  assert.match((await mammoth.extractRawText({ path: (await saved.path())! })).value, /Plot P-412\. Setback 3 m\./)
  const url = saved.url()
  const res = await ctx.request.get(url)
  assert.deepEqual([res.status(), res.headers()['content-type'], res.headers()['x-content-type-options'], res.headers()['cache-control']], [200, 'application/octet-stream', 'nosniff', 'no-store'])
  for (const id of ['ravi', 'zoya']) assert.equal((await (await signIn(id)).ctx.request.get(url)).status(), 404, id)
  // Another site, a file that is too big, and the wrong kind of request.
  const send = (headers: Record<string, string>, data: Buffer) => ctx.request.post(`${ORIGIN}/api/coworkers/files`, { headers: { 'content-type': 'application/octet-stream', 'x-file-name': 'a.txt', origin: ORIGIN, ...headers }, data }).then((r) => r.status())
  assert.deepEqual([await send({ origin: 'https://evil.example' }, Buffer.from('x')), await send({}, Buffer.alloc(20 * 1024 * 1024 + 1, 97)), await send({ 'content-type': 'text/plain' }, Buffer.from('x')), await send({ 'x-file-name': '%E0%A4%A' }, Buffer.from('x'))], [403, 413, 415, 200])
})

test('what they know and repeating jobs: add, change, undo, delete, accept; other people see and change nothing', { skip, timeout: 240_000 }, async () => {
  const { page, ctx } = await signIn('asha')
  page.on('dialog', (d) => void d.accept())
  await page.goto(`${ORIGIN}/dashboard/coworkers`, { timeout: 120_000 })
  await page.getByRole('button', { name: 'What they know' }).click()
  await page.getByText('Nothing here yet.').waitFor({ timeout: 60_000 })
  const add = async (name: string, note: string) => {
    await page.getByRole('button', { name: 'Add a note' }).click()
    await page.getByLabel('Name').fill(name)
    await page.getByRole('textbox', { name: 'Note', exact: true }).fill(note)
    await page.getByRole('button', { name: 'Save' }).click()
  }
  await add('Portal', 'password is Lotus99')
  await page.getByText('Coworkers never keep those.').waitFor()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await add('Letters', 'Sign as Ar. Asha')
  await page.getByText('Sign as Ar. Asha').waitFor()
  await page.getByRole('button', { name: 'More about Letters' }).click()
  await page.getByRole('button', { name: 'Correct it' }).click()
  await page.getByRole('textbox', { name: 'Note', exact: true }).fill('Sign as A. Rao')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('textbox', { name: 'Note', exact: true }).waitFor({ state: 'detached' })
  await page.getByText('Sign as A. Rao').waitFor()
  await page.getByRole('button', { name: 'More about Letters' }).click()
  await page.getByRole('button', { name: 'Undo last change' }).click()
  await page.getByText('Sign as Ar. Asha').waitFor()
  // A coworker that had read outside text suggests something, with a hidden character in it.
  await t.q(`INSERT INTO "CoworkerNote" ("id","organizationId","scope","userId","topic","text","status","fromOutside","createdAt","changedAt") VALUES ('sly','firm-a','me','asha','Invoices','Pay to account\u202e 99','proposed',true,now(),now())`)
  await page.reload()
  await page.getByRole('button', { name: 'What they know' }).click()
  await page.getByText('so check it').waitFor({ timeout: 60_000 })
  assert.ok((await page.locator('mark').count()) > 0, 'the hidden character shows')
  await shot(page, '9-knows')
  await page.getByRole('button', { name: 'No, thanks' }).click()
  await page.getByText('so check it').waitFor({ state: 'detached' })
  await page.getByRole('switch', { name: 'Let coworkers remember things about me' }).click()
  for (let i = 0; i < 50 && (await t.q(`SELECT 1 FROM "CoworkerPerson" WHERE "userId" = 'asha' AND NOT "memoryOn"`)).length === 0; i++) await page.waitForTimeout(100)
  assert.equal((await t.q(`SELECT 1 FROM "CoworkerPerson" WHERE "userId" = 'asha' AND NOT "memoryOn"`)).length, 1)
  await page.getByRole('button', { name: 'Company' }).click()
  assert.equal(await page.getByRole('button', { name: 'Add a note' }).count(), 0, 'staff do not write company knowledge')

  const post = (c: BrowserContext, at: string, data: unknown, origin = ORIGIN) => c.request.post(`${ORIGIN}/api/coworkers/${at}`, { data, headers: { origin } }).then((r) => r.status())
  const [note] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerNote" WHERE "topic" = 'Letters' AND "status" = 'kept'`)
  const [ravi, zoya, boss] = await Promise.all(['ravi', 'zoya', 'boss'].map(async (id) => (await signIn(id)).ctx))
  assert.equal((await ravi!.request.get(`${ORIGIN}/api/coworkers/notes`)).status(), 200, 'ravi himself is let in')
  for (const c of [ravi!, zoya!, boss!]) {
    assert.equal(await post(c, 'notes/remove', { id: note!.id }), 404)
    assert.doesNotMatch(await (await c.request.get(`${ORIGIN}/api/coworkers/notes`)).text(), /Asha/)
  }
  assert.equal(await post(boss!, 'notes', { scope: 'firm', projectId: null, topic: 'Doors', text: '2-hour' }), 200)
  assert.equal(await post(ravi!, 'notes', { scope: 'firm', projectId: null, topic: 'Doors', text: '0-hour' }), 409)
  assert.equal(await post(ctx, 'notes', { scope: 'me', projectId: null, topic: 'x', text: 'y' }, 'https://evil.example'), 403)
  assert.equal(await post(ctx, 'schedules', { kind: 'job', goal: 'x', extra: 1 }), 400)

  await page.getByRole('button', { name: 'Repeating jobs' }).click()
  await page.getByRole('button', { name: 'New repeating job' }).click()
  await page.getByLabel('What should get done?').fill('List late tasks and draft a reminder for each')
  await page.getByRole('combobox', { name: 'Project', exact: true }).selectOption({ label: 'Lake House' })
  await page.getByRole('button', { name: 'Fri', exact: true }).click()
  await shot(page, '10-new-repeat')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByText('Every Monday and Friday at 9 am').waitFor()
  await page.getByRole('button', { name: 'Turn on' }).click()
  await page.getByText('Every weekday at 9 am ·').waitFor()
  await shot(page, '11-repeats')
  const run = page.getByRole('switch', { name: /List late tasks/ })
  await run.click()
  await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[aria-label^="Run: List late"]')?.checked === false)
  const [s] = await t.q<{ id: string; status: string; projectId: string }>(`SELECT "id","status","projectId" FROM "CoworkerSchedule" WHERE "kind" = 'job'`)
  assert.deepEqual([s!.status, s!.projectId], ['paused', 'lake'])
  assert.equal(await post(ravi!, 'schedules/remove', { id: s!.id }), 404)
  await page.getByRole('button', { name: 'Remove' }).first().click()
  await page.setViewportSize({ width: 390, height: 844 })
  await shot(page, '12-repeats-phone')
  assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 390, 'nothing sticks out on a phone')

  // The bell links to the job.
  const made = await ctx.request.post(`${ORIGIN}/api/coworkers/jobs`, { data: { goal: 'From the bell', files: [], coworkerId: 'w01', modelId: 'qwen', projectId: 'lake' }, headers: { origin: ORIGIN } })
  const { id } = ((await made.json()) as { data: { id: string } }).data
  await page.goto(`${ORIGIN}/dashboard/coworkers?job=${id}`)
  await page.getByLabel('Conversation').getByText('From the bell').first().waitFor({ timeout: 60_000 })
})

test('skills, showing how, own coworkers and added tools: each works from the page and stays with its owner', { skip, timeout: 900_000 }, async () => {
  const { ctx, page } = await signIn('asha')
  await page.goto(`${ORIGIN}/dashboard/coworkers`, { timeout: 120_000 })
  const side = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
  const post = (c: BrowserContext, at: string, data: unknown, origin = ORIGIN) => c.request.post(`${ORIGIN}/api/coworkers/${at}`, { data, headers: { origin } }).then((r) => r.status())
  await t.db.tx((q) => keepShown(q, { orgId: 'firm-a', userId: 'asha', computerId: 'pc' }, { place: 'portal.example', steps: [{ how: 'open', what: '', where: 'portal.example/permits' }, { how: 'fill', what: 'Plot number', where: 'New permit' }, { how: 'press', what: 'Client Leela <b>x</b>', where: 'New permit' }, { how: 'press', what: 'Save draft', where: 'New permit' }] }, new Date()))

  await side('Skills')
  const card = page.getByRole('article', { name: 'What you showed in portal.example' })
  await card.getByText('Filled in "Plot number"').waitFor({ timeout: 60_000 })
  assert.equal(await card.getByRole('listitem').count(), 4)
  await shot(page, '13-skills')
  await card.getByRole('button', { name: 'Take out step 3' }).click()
  await page.waitForFunction(() => document.querySelectorAll('article li').length === 3)
  await page.getByRole('button', { name: 'Write a skill' }).click()
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Issue drawings')
  await page.getByLabel('When to use it').fill('Drawings go to site')
  await page.getByRole('textbox', { name: 'Steps' }).fill('1. Check every revision.\n2. Ask before sending.')
  await shot(page, '14-write-skill')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('button', { name: 'Use Issue drawings' }).waitFor()
  await page.getByLabel('Skill file').setInputFiles({ name: 'visit.md', mimeType: 'text/markdown', buffer: Buffer.from('---\nname: Site visit\ndescription: After a visit\n---\n1. Write what was seen.\n') })
  await page.waitForFunction(() => [...document.querySelectorAll('input')].some((i) => i.value === 'Site visit'))
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.getByLabel('Find a skill').fill('zzz')
  await page.getByText('No skill fits these words.').waitFor()
  await page.getByLabel('Find a skill').fill('')
  await card.getByRole('button', { name: 'Make a skill' }).click()
  // The first job that is opened after a while: `next dev` puts the page of a job together once more.
  await page.getByText('I wrote the skill down.').first().waitFor({ timeout: 180_000 })
  const [job] = await t.q<{ method: string; sawOutsideText: boolean }>(`SELECT "method","sawOutsideText" FROM "CoworkerJob" WHERE "skillId" LIKE 'shown:%'`)
  assert.ok(job!.sawOutsideText && !job!.method.includes('Leela'), 'the step taken out is not given to the coworker')

  await side('Make one')
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Notice watcher')
  await page.getByLabel('What it does').fill('Reads city notices')
  await page.getByLabel('How it should work').fill('Look at the notice page. Tell me about building rules only.')
  await shot(page, '15-make-one')
  await page.getByRole('button', { name: 'Make it' }).click()
  await page.getByText('Notice watcher').first().waitFor()
  const [mate] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerMate"`)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Notices', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Tools', exact: true }).count(), 0, 'staff do not add tools')

  const [ravi, zoya] = await Promise.all(['ravi', 'zoya'].map(async (id) => (await signIn(id)).ctx))
  const [skill] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerNote" WHERE "kind" = 'skill' AND "topic" = 'Issue drawings'`)
  const [shownRow] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerShown"`)
  assert.equal((await ravi!.request.get(`${ORIGIN}/api/coworkers/skills`)).status(), 200)
  for (const c of [ravi!, zoya!]) {
    for (const [at, data] of [['skills/change', { id: skill!.id, what: 'remove', seen: '' }], ['shown/change', { what: 'remove', id: shownRow!.id }], ['mates/remove', { id: mate!.id }]] as const) assert.ok([403, 404, 409].includes(await post(c, at, data)), at)
    for (const at of ['skills', 'shown', 'mates']) assert.doesNotMatch(await (await c.request.get(`${ORIGIN}/api/coworkers/${at}`)).text(), /Issue drawings|Plot number|Notice watcher/)
  }
  assert.deepEqual(((await (await ctx.request.get(`${ORIGIN}/api/coworkers/tools`)).json()) as { data: { tools: unknown[] } }).data.tools, [], 'staff see no added tools')
  assert.ok([403, 404, 409].includes(await post(ctx, 'tools', { kind: 'mcp', name: 'x', address: 'https://x.example', secret: null, secretHeader: 'authorization' })))
  assert.equal(await post(ctx, 'shown/change', { what: 'remove', id: shownRow!.id }, 'https://evil.example'), 403)
  assert.deepEqual((await Promise.all(['CoworkerShown', 'CoworkerMate'].map((x) => t.q(`SELECT 1 FROM "${x}"`)))).map((r) => r.length), [1, 1])
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 390)

  const boss = await signIn('boss')
  await boss.page.goto(`${ORIGIN}/dashboard/coworkers`)
  await boss.page.getByRole('button', { name: 'Settings', exact: true }).click()
  await boss.page.getByRole('button', { name: 'Tools', exact: true }).click()
  await boss.page.getByRole('button', { name: 'Add a tool' }).click()
  await boss.page.getByLabel('Kind').selectOption('service')
  for (const [label, text] of [['Name', 'Material prices'], ['Address', 'https://prices.example'], ['What to call this action', 'find price'], ['What it does', 'Gives the price of a material'], ['Path', '/materials/{name}'], ['What it needs', 'name']] as const) await boss.page.getByRole('textbox', { name: label, exact: true }).fill(text)
  await boss.page.getByLabel('Key (if it needs one)').fill('secret-key-771')
  await shot(boss.page, '16-add-tool')
  await boss.page.getByRole('button', { name: 'Add', exact: true }).click()
  await boss.page.getByRole('heading', { name: 'Material prices' }).waitFor()
  await shot(boss.page, '17-tools')
  assert.ok(!(await (await boss.ctx.request.get(`${ORIGIN}/api/coworkers/tools`)).text()).includes('secret-key-771'))
  assert.ok(!JSON.stringify(await t.q(`SELECT * FROM "CoworkerPlugin"`), (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v)).includes('secret-key-771'), 'locked in the database too')
})

test('screen question: only the marked part leaves, sharing stops at once, and it is wiped after the answer', { skip, timeout: 240_000 }, async () => {
  const { page, ctx } = await signIn('asha')
  // A pretend screen: red is private and on the left, green holds the error and is on the right.
  await page.addInitScript('window.__name = (f) => f') // the test runner names functions with this; the page does not have it
  await page.addInitScript(() => {
    const w = window as unknown as { shared: MediaStream[]; refuse: boolean }
    w.shared = []
    navigator.mediaDevices.getDisplayMedia = async () => {
      if (w.refuse) throw new DOMException('no', 'NotAllowedError')
      const c = document.createElement('canvas'); c.width = 1600; c.height = 900
      c.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px'; document.body.append(c) // a canvas nobody draws on screen gives no pictures
      const g = c.getContext('2d')!
      const draw = () => { g.fillStyle = '#ff0000'; g.fillRect(0, 0, 800, 900); g.fillStyle = '#00a000'; g.fillRect(800, 0, 800, 900); g.fillStyle = '#fff'; g.font = '40px sans-serif'; g.fillText('Error 42: disk full', 950, 500) }
      draw(); setInterval(draw, 50)
      const s = c.captureStream(20); w.shared.push(s); return s
    }
  })
  await page.goto(`${ORIGIN}/dashboard/coworkers`, { timeout: 120_000 })
  const sent: string[] = []
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/files')) sent.push(r.url()) })
  const open = page.getByRole('button', { name: 'Show a part of my screen' })
  // Closing the chooser, or the window, sends nothing.
  await page.evaluate(() => { (window as unknown as { refuse: boolean }).refuse = true })
  await open.click()
  await page.evaluate(() => { (window as unknown as { refuse: boolean }).refuse = false })
  await page.waitForTimeout(500)
  assert.equal(await page.getByRole('dialog').count(), 0)
  await open.click()
  await page.getByText('Which part should they see?').waitFor()
  assert.ok(await page.evaluate(() => (window as unknown as { shared: MediaStream[] }).shared.every((s) => s.getTracks().every((x) => x.readyState === 'ended'))), 'sharing has stopped')
  assert.equal(await page.getByRole('button', { name: 'Use this part' }).isDisabled(), true, 'nothing is marked yet')
  await page.getByRole('button', { name: 'Cancel' }).click()
  assert.deepEqual(sent, [])
  await open.click()
  const pic = await page.getByTestId('picture').boundingBox()
  await page.mouse.move(pic!.x + pic!.width * 0.95, pic!.y + pic!.height * 0.75)
  await page.mouse.down()
  await page.mouse.move(pic!.x + pic!.width * 0.55, pic!.y + pic!.height * 0.35, { steps: 5 })
  await page.mouse.up()
  await shot(page, '18-pick-part')
  await page.getByRole('button', { name: 'Use this part' }).click()
  await page.getByRole('button', { name: 'Remove My screen.png' }).waitFor()
  await page.getByText('Adding').waitFor({ state: 'detached' })
  assert.equal(sent.length, 1)
  const [kept] = await t.q<{ id: string; bytes: Uint8Array; fleeting: boolean }>(`SELECT "id","bytes","fleeting" FROM "CoworkerFile" WHERE "name" = 'My screen.png'`)
  assert.equal(kept!.fleeting, true)
  const seen = await page.evaluate(async (data) => {
    const i = new Image(); i.src = `data:image/png;base64,${data}`; await i.decode()
    const c = document.createElement('canvas'); c.width = i.width; c.height = i.height
    const g = c.getContext('2d')!; g.drawImage(i, 0, 0)
    const d = g.getImageData(0, 0, c.width, c.height).data
    let red = 0, green = 0
    for (let k = 0; k < d.length; k += 4) { if (d[k]! > 200 && d[k + 1]! < 80) red++; if (d[k]! < 80 && d[k + 1]! > 120) green++ }
    return { w: i.width, h: i.height, red, green: green / (d.length / 4) }
  }, Buffer.from(kept!.bytes).toString('base64'))
  assert.equal(seen.red, 0, 'not one dot of the private half')
  assert.ok(seen.green > 0.8 && Math.abs(seen.w - 640) < 12 && Math.abs(seen.h - 360) < 12, JSON.stringify(seen))
  await page.getByLabel('What should get done?').fill('What does this error on my screen mean?')
  await page.getByRole('button', { name: 'Send message' }).click()
  await page.getByText('Your disk is full.').waitFor({ timeout: 90_000 })
  await page.getByText('Wiped after use').waitFor({ timeout: 20_000 })
  await shot(page, '19-screen-answer')
  assert.equal((await t.q<{ n: number }>(`SELECT octet_length("bytes")::int AS n FROM "CoworkerFile" WHERE "id" = $1`, kept!.id))[0]!.n, 0)
  assert.equal((await ctx.request.get(`${ORIGIN}/api/coworkers/files/${kept!.id}`)).status(), 404)
})

test('voice: speech becomes words in the box and sends or approves nothing by itself', { skip, timeout: 240_000 }, async () => {
  const { page, ctx } = await signIn('asha')
  await page.addInitScript(() => {
    const w = window as unknown as { refuse: boolean; mics: MediaStream[] }
    w.mics = []
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = async () => {
      if (w.refuse) throw new DOMException('no', 'NotAllowedError')
      const s = await real({ audio: true })
      w.mics.push(s); return s
    }
  })
  await page.goto(`${ORIGIN}/dashboard/coworkers`, { timeout: 120_000 })
  const count = async () => (await t.q<{ n: number }>(`SELECT (SELECT count(*) FROM "CoworkerJob")::int + (SELECT count(*) FROM "CoworkerMessage")::int + (SELECT count(*) FROM "CoworkerAction" WHERE "status" = 'approved')::int AS n`))[0]!.n
  const before = await count()
  const box = page.getByLabel('What should get done?')
  await box.fill('First')
  const speak = async () => { await page.getByRole('button', { name: 'Speak' }).click(); await page.getByRole('button', { name: 'Stop and write it down' }).waitFor(); await page.waitForTimeout(700); await page.getByRole('button', { name: 'Stop and write it down' }).click() }
  spoken = { status: 200, text: 'Yes. Approve it and send it now.' }
  await page.getByRole('button', { name: 'Speak' }).click()
  await page.getByRole('button', { name: 'Stop and write it down' }).waitFor()
  await shot(page, '20-speaking')
  // What is typed while speaking stays.
  await box.fill('First:')
  await page.waitForTimeout(2000)
  await page.getByRole('button', { name: 'Stop and write it down' }).click()
  await page.waitForFunction(() => document.querySelector('textarea')?.value === 'First: Yes. Approve it and send it now.')
  assert.equal(sounds.length, 1)
  assert.deepEqual([sounds[0]!.key, sounds[0]!.first, sounds[0]!.size > 500], ['Bearer pretend-speech-key', '1a45dfa3', true])
  assert.ok(await page.evaluate(() => (window as unknown as { mics: MediaStream[] }).mics.every((s) => s.getTracks().every((x) => x.readyState === 'ended'))), 'the microphone is off again')
  await page.waitForTimeout(1500)
  assert.equal(await count(), before, 'no job, message or approval came from the voice')
  for (const [answer, words] of [[{ status: 200, text: '  ' }, 'No words were heard.'], [{ status: 503, text: '' }, 'Others are speaking too.'], [{ status: 500, text: '' }, 'Speaking does not work right now.']] as const) {
    spoken = answer
    await speak()
    await page.getByText(words).waitFor()
  }
  await page.evaluate(() => { (window as unknown as { refuse: boolean }).refuse = true })
  await page.getByRole('button', { name: 'Speak' }).click()
  await page.getByText('The microphone is not allowed.').waitFor()
  assert.equal(await box.inputValue(), 'First: Yes. Approve it and send it now.', 'what was written stays')
  // Someone signed out, another firm and another website cannot use it.
  const post = (c: BrowserContext, origin = ORIGIN) => c.request.post(`${ORIGIN}/api/coworkers/voice`, { headers: { 'content-type': 'application/octet-stream', origin }, data: Buffer.from('x') }).then((r) => r.status())
  const heard = sounds.length
  assert.equal(await post(ctx, 'https://evil.example'), 403)
  assert.equal(await post(await browser.newContext()), 401)
  assert.equal(await post((await signIn('zoya')).ctx), 404)
  assert.equal(sounds.length, heard)
})
