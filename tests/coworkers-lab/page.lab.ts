// The first full path (P1): the real Forge app, a real sign-in, a real browser with a device key, a real Postgres
// and the separate worker. Pretend: the AI model (a script), the website form and all names.
//   node --import tsx --test tests/coworkers-lab/page.lab.ts
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
import { staffOf } from '../../lib/coworkers/staff'
import { Worker } from '../../lib/coworkers/worker'
import { freshDatabase, keys, skip, type TestDb } from '../integration/coworkers/harness'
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
             VALUES ('*','qwen','Qwen','q','http://x',true,60000,4000,0,0,'{tools}',true)`)
  const office = { ...emptyOffice(), forms: { permit: { fields: [{ name: 'plot', label: 'Plot' }, { name: 'owner', label: 'Owner' }] } } }
  const registry = new ToolRegistry([...officeTools(office, effects).filter((x) => x.id !== 'files'), ...fileTools({ db: t.db, office: new Office({ box: path.resolve('coworkers/office/box.mjs'), readable: ['coworkers/office', 'node_modules', 'lib/fonts'].map((p) => path.resolve(p, '*')) }) }), teamTool(t.db, mayAsk, Date.now, nameOf)])
  const gate = new Gate({ db: t.db, tools: registry, keys, mayUse, stillHere: staffOf(['firm-a']) })
  const door = new ModelDoor({ db: t.db, keys, call: async (_m, ask) => script(ask.messages[0]!.text, ask.messages[1]!.text, ask.messages.filter((m) => m.role === 'assistant').length, ask.messages.at(-1)!.text) })
  const runner = new Runner({ db: t.db, gate, door, keys, coworker: async (_o, id) => defFor(id, registry), onError: (id, e) => problems.push(`job ${id}: ${String(e)}`) })
  worker = new Worker({ db: t.db, gate, door, runner, onError: (part, e) => problems.push(`${part}: ${String(e)}`) })
  working = worker.keepGoing(100)
  app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', String(PORT)], {
    env: {
      ...process.env, NEXT_DIST_DIR: '.next-suite-dev-coworkers', DATABASE_URL: t.url, DIRECT_URL: t.url, JWT_SECRET: randomBytes(32).toString('hex'),
      COWORKERS_ORG_IDS: 'firm-a', COWORKERS_SITE_ID: 'localhost', COWORKERS_ORIGINS: ORIGIN,
    },
  })
  app.stdout?.on('data', (d) => (log += d))
  app.stderr?.on('data', (d) => (log += d))
  for (let i = 0; i < 240; i++) {
    if (await fetch(`${ORIGIN}/api/coworkers/jobs`).then((r) => r.status === 401, () => false)) break
    await new Promise((r) => setTimeout(r, 500))
  }
  browser = await chromium.launch({ channel: 'chromium' })
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
}, { timeout: 240_000 })
afterEach(async (ctx) => {
  await picture(ctx as unknown as { error?: unknown })
  // Every window is closed after its test, or a small PC runs out of memory.
  await Promise.all(browser.contexts().map((c) => c.close()))
})
async function picture(ctx: { error?: unknown }): Promise<void> {
  // What the page and the database said, when something fails.
  if (!ctx.error || !SHOTS) return
  const pages = browser.contexts().flatMap((c) => c.pages())
  for (const [i, p] of pages.entries()) await p.screenshot({ path: path.join(SHOTS, `failed-${i}.png`) }).catch(() => {})
  const rows = await t.q(`SELECT "goal","coworkerId","status","statusReason","leaseUntil","runs","steps","maxSteps" FROM "CoworkerJob" ORDER BY "createdAt"`)
  const acts = await t.q(`SELECT "tool","action","status","reason" FROM "CoworkerAction" ORDER BY "createdAt"`)
  writeFileSync(path.join(SHOTS, 'failed.txt'), JSON.stringify({ rows, acts, problems }, (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v), 1) + log.slice(-6000))
}
after(async () => {
  worker?.stop()
  await working
  await browser?.close()
  if (app?.pid) spawnSync('taskkill', ['/pid', String(app.pid), '/t', '/f'])
  for (const [f, was] of touched) writeFileSync(f, was)
  await t?.close()
})

/** The head gives the form to the Browser coworker, which looks at it and asks to submit it. */
function script(who: string, goal: string, turn: number, last: string): ModelReply {
  const say = (text: string): ModelReply => ({ text, toolCalls: [], finish: 'stop', tokensIn: 1, tokensOut: 1 })
  const use = (name: string, args: unknown): ModelReply => ({ text: '', finish: 'tool-calls', tokensIn: 1, tokensOut: 1, toolCalls: [{ id: 'x', name, args: JSON.stringify(args) }] })
  if (/What is next/.test(last)) return say('Next is the drawing set. Send me the plot number and I will start.')
  if (/You make documents/.test(who)) {
    if (turn === 0) return use('files__read', { file: /(\S+) "site notes/.exec(goal)![1], from: 0 })
    if (turn === 1) return use('docs__word', { name: 'Site report', title: 'Site report', letterhead: null, blocks: [{ kind: 'text', text: JSON.parse(last.slice(last.indexOf('{'), last.lastIndexOf('}') + 1)).text }] })
    return say('Site report.docx is ready. The fee is missing from your notes, so I left it out.')
  }
  if (/head coworker/.test(who)) return turn === 0 ? use('team__ask', { coworker: 'w02', task: goal }) : say(/submitted/.test(last) ? 'The permit form is submitted.' : 'The form was not submitted, as you asked.')
  if (turn === 0) return use('forms__look', { form: 'permit' })
  if (turn === 1) return use('forms__submit', { form: 'permit', values: VALUES })
  return say(/^Done/.test(last) ? 'submitted' : 'not sent')
}

async function signIn(id: string): Promise<{ page: Page; ctx: BrowserContext }> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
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
  await page.getByRole('option', { name: /Qwen/ }).waitFor({ state: 'attached' })
  await shot(page, '1-start')
  await begin(page, 'Submit the permit form')
  const card = page.getByRole('region', { name: 'Needs your OK' })
  await card.waitFor({ timeout: 60_000 })
  assert.match(await card.innerText(), /P-412/)
  assert.match(await card.innerText(), /Needs your OK · Browser\s+Ends [^\n]+\s+Submit a web form/)
  assert.ok((await card.innerText()).includes(VALUES.owner), 'shown whole, as text')
  assert.equal(await page.title().then((x) => x.includes('hacked')), false)
  assert.equal(effects.length, 0, 'nothing sent before the yes')
  await page.getByText('2 steps done').click()
  assert.equal(await page.getByText('Ask Browser:').isVisible(), true)
  await page.getByText('2 steps done').click()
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
  assert.equal((await call(ravi, 'post', 'no', { id: shown[0]!.id })).status, 409)
  for (const p of ['jobs', `jobs/${id}`, 'choices']) assert.equal((await call(zoya, 'get', p)).status, 404, 'a firm without the feature')
  assert.equal((await call(zoya, 'post', 'yes', { shown })).status, 404)
  assert.equal((await fetch(`${ORIGIN}/api/coworkers/jobs`)).status, 401)
  for (const origin of ['https://evil.example', 'null', '', `${ORIGIN}.evil.example`]) assert.equal((await call(asha, 'post', 'no', { id: shown[0]!.id }, { origin })).status, 403, origin)
  assert.equal((await asha.ctx.request.post(`${ORIGIN}/api/coworkers/no`, { data: JSON.stringify({ id: shown[0]!.id }), headers: { origin: ORIGIN, 'content-type': 'text/plain' } })).status(), 415)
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
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  await page.getByRole('textbox', { name: 'Note', exact: true }).fill('Sign as A. Rao')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByText('Sign as A. Rao').waitFor()
  await page.getByRole('button', { name: 'Undo last change' }).click()
  await page.getByText('Sign as Ar. Asha').waitFor()
  // A coworker that had read outside text suggests something, with a hidden character in it.
  await t.q(`INSERT INTO "CoworkerNote" ("id","organizationId","scope","userId","topic","text","status","fromOutside","createdAt","changedAt") VALUES ('sly','firm-a','me','asha','Invoices','Pay to account\u202e 99','proposed',true,now(),now())`)
  await page.reload()
  await page.getByRole('button', { name: 'What they know' }).click()
  await page.getByText('so check it').waitFor({ timeout: 60_000 })
  assert.ok((await page.locator('mark').count()) > 0, 'the hidden character shows')
  await shot(page, '9-knows')
  await page.getByRole('button', { name: 'Throw away' }).click()
  await page.getByText('so check it').waitFor({ state: 'detached' })
  await page.getByRole('switch', { name: 'Let coworkers remember things about me' }).click()
  for (let i = 0; i < 50 && (await t.q(`SELECT 1 FROM "CoworkerPerson" WHERE "userId" = 'asha' AND NOT "memoryOn"`)).length === 0; i++) await page.waitForTimeout(100)
  assert.equal((await t.q(`SELECT 1 FROM "CoworkerPerson" WHERE "userId" = 'asha' AND NOT "memoryOn"`)).length, 1)
  await page.getByRole('button', { name: 'Company' }).click()
  assert.equal(await page.getByRole('button', { name: 'Add a note' }).count(), 0, 'staff do not write company knowledge')

  const post = (c: BrowserContext, at: string, data: unknown, origin = ORIGIN) => c.request.post(`${ORIGIN}/api/coworkers/${at}`, { data, headers: { origin } }).then((r) => r.status())
  const [note] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerNote" WHERE "topic" = 'Letters' AND "status" = 'kept'`)
  const [ravi, zoya, boss] = await Promise.all(['ravi', 'zoya', 'boss'].map(async (id) => (await signIn(id)).ctx))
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
  await page.getByLabel('Conversation').getByText('From the bell').waitFor({ timeout: 60_000 })
})
