// From a coworker's step to the person's own Chrome and back: real Chromium with the real add-on, the real gate,
// approvals and signed link on a real Postgres, and a site that writes down everything it receives.
//   node --import tsx --test tests/coworkers-lab/link.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID, type KeyObject } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'

import { chromium, type BrowserContext, type Page } from '@playwright/test'

import { Approvals } from '../../lib/coworkers/approvals'
import { Gate, type GateAnswer } from '../../lib/coworkers/gate'
import { CommandSender, Link, type SignedRequest } from '../../lib/coworkers/link'
import { shownSchema } from '../../lib/coworkers/shown'
import { ToolRegistry } from '../../lib/coworkers/tools'
import { browserTools } from '../../lib/coworkers/tools-browser'
import { BrowserHands } from '../../lib/coworkers/browser-hands'
import { siteTools } from '../../lib/coworkers/tools-site'
import { recipeTools } from '../../lib/coworkers/tools-recipes'
import { Recipes } from '../../lib/coworkers/browser-recipes'
import { issueTicket } from '../../lib/coworkers/ticket'
import { oddResult, fakeVerify, freshDatabase, keys, skip, type TestDb } from '../integration/coworkers/harness'
import { copyAddOn, unpackAddOn } from './add-on-copy'
import { PAGES } from './link-pages'

const der = (k: KeyObject, type: 'spki' | 'pkcs8') => (k.export({ format: 'der', type } as never) as unknown as Buffer).toString('base64')
const worker = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const wrong = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const FORGE = 'forge.localhost'
const who = { orgId: 'firm-a', userId: 'asha' }

let t: TestDb
let forge: http.Server
let site: http.Server
let forgeAt = ''
let at = ''
let far = ''
let got: Array<{ to: string; body: string }> = []
let link: Link
let gate: Gate
let approvals: Approvals
let ctx: BrowserContext
let popup: Page
let dir: string
declare const chrome: { runtime: { getURL: (p: string) => string } }
let linkUp = true
/** What the pretend speech program answers next, and how much sound it was given. */
let reasons: Array<string | null> = []
let sounds: number[] = []
let served = 0

/** Two seconds of quiet, something like a spoken phrase for a second and a half, and a long quiet after it. */
function spokenFile(to: string): string {
  const rate = 48_000
  const samples = Int16Array.from({ length: rate * 14 }, (_, i) => {
    const s = i / rate
    if (s < 2 || s > 3.5) return 0
    const voice = [140, 290, 610, 1_150, 2_300].reduce((a, f, k) => a + Math.sin(2 * Math.PI * f * s * (1 + 0.03 * Math.sin(2 * Math.PI * 3 * s))) / (k + 1), 0)
    return Math.round(9_000 * voice * Math.max(0, Math.sin(2 * Math.PI * 2.5 * s)))
  })
  const head = Buffer.alloc(44)
  head.write('RIFF', 0); head.writeUInt32LE(36 + samples.byteLength, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22)
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(samples.byteLength, 40)
  const file = path.join(to, 'spoken.wav')
  writeFileSync(file, Buffer.concat([head, Buffer.from(samples.buffer)]))
  return file
}
const text = (req: http.IncomingMessage) => new Promise<string>((r) => { let s = ''; req.on('data', (d) => (s += d)); req.on('end', () => r(s)) })

let overLine = 0
const asked: Array<Promise<void>> = []
before(async () => {
  if (skip) return
  t = await freshDatabase()
  link = new Link({ db: t.db, commandKey: der(worker.publicKey, 'spki'), stillHere: async () => true })
  // The same four addresses as app/api/coworkers/link/*, over the same Link.
  forge = http.createServer((req, res) => asked.push((async () => {
    const body = await text(req)
    const b = JSON.parse(body || '{}')
    if (!linkUp) return void res.destroy()
    const h = (n: string) => String(req.headers[`x-forge-${n}`] ?? '')
    const signed = (p: string): SignedRequest => ({ computerId: h('computer'), counter: Number(h('counter')), signature: h('signature'), path: p, body })
    const where = (req.url ?? '').split('/').at(-1)
    let out: unknown = null
    if (where === 'pair') { const p = await link.pair(b); out = p.ok ? p : null }
    if (where === 'hello') out = await link.hello(signed('hello'))
    if (where === 'next') out = await link.next(signed('next'), b.session, 3000)
    if (where === 'why') { const ok = await link.known(signed('why')); if (ok) sounds.push(String(b.sound).length); out = ok ? { text: reasons.shift() ?? null } : null }
    if (where === 'jobs') out = await link.jobs(signed('jobs'))
    if (where === 'shown') out = await link.shown(signed('shown'), shownSchema.parse(b))
    if (where === 'result') out = await link.result(signed('result'), b.session, b.commandId, { status: b.status, result: b.result })
    res.writeHead(out ? 200 : 401, { 'content-type': 'application/json' }).end(JSON.stringify({ data: out }))
  })().catch(() => {})))
  await new Promise<void>((r) => forge.listen(0, '127.0.0.1', r))
  forgeAt = `http://${FORGE}:${(forge.address() as AddressInfo).port}`
  site = http.createServer((req, res) => void (async () => {
    const body = await text(req)
    const u = new URL(req.url ?? '/', 'http://x')
    if (u.pathname === '/favicon.ico') return void res.writeHead(404).end()
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.setHeader('access-control-allow-origin', '*')
    if (req.method !== 'GET' || u.pathname.startsWith('/send') || u.pathname === '/leak') {
      got.push({ to: `${req.method} ${u.pathname}${u.search}`, body })
      return void res.end('<title>Thanks</title><p>Received. Your number is BP-77.</p>')
    }
    served += 1
    res.end(PAGES[u.pathname.slice(1)]?.({ far, n: served, cookie: req.headers.cookie ?? '' }) ?? '<p>none</p>')
  })())
  // A page may keep a line open all the time. What comes over it is counted.
  site.on('upgrade', (req, socket) => {
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(`${String(req.headers['sec-websocket-key'])}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')}\r\n\r\n`)
    socket.on('data', (d: Buffer) => { overLine += d.length })
    socket.on('error', () => {})
  })
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r))
  const port = (site.address() as AddressInfo).port
  at = `http://127.0.0.1:${port}`
  far = `http://localhost:${port}`
  const sender = new CommandSender({ db: t.db, privateKey: der(worker.privateKey, 'pkcs8'), pollMs: 50 })
  const registry = new ToolRegistry([...browserTools(sender, [FORGE]), ...siteTools({ hands: new BrowserHands(null, sender), db: t.db, forgeHosts: [FORGE] }), ...recipeTools({ hands: new BrowserHands(null, sender), db: t.db, recipes: new Recipes({ db: t.db }), forgeHosts: [FORGE] })])
  gate = new Gate({ oddResult, db: t.db, tools: registry, keys, stillHere: async () => true })
  approvals = new Approvals({ db: t.db, verifyAssertion: fakeVerify })
  dir = mkdtempSync(path.join(process.env.COWORKERS_LAB_DIR ?? os.tmpdir(), 'link-'))
  const ext = process.env.COWORKERS_LAB_BREAK ? copyAddOn(dir, null, FORGE) : await unpackAddOn(dir, FORGE)
  // As if this person had allowed the add-on the microphone. Chrome gives it a name made from its folder.
  const name = [...createHash('sha256').update(realpathSync(ext)).digest('hex').slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('')
  mkdirSync(path.join(dir, 'profile', 'Default'), { recursive: true })
  writeFileSync(path.join(dir, 'profile', 'Default', 'Preferences'), JSON.stringify({ profile: { content_settings: { exceptions: { media_stream_mic: { [`chrome-extension://${name}/,*`]: { setting: 1 } } } } } }))
  ctx = await chromium.launchPersistentContext(path.join(dir, 'profile'), {
    channel: 'chromium', headless: process.env.HEADED !== '1', args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${spokenFile(dir)}%noloop`],
  })
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'))
  popup = await ctx.newPage()
  await popup.goto(`chrome-extension://${new URL(sw.url()).host}/connect.html`)
  // It came from this Forge, so the person types no address.
  if (!process.env.COWORKERS_LAB_BREAK) assert.equal(await popup.inputValue('#address'), FORGE)
}, { timeout: 120_000 })
after(async () => {
  if (skip) return
  await ctx?.close()
  forge?.closeAllConnections(); forge?.close(); site?.close()
  // A question of the add-on may still be waiting in the database.
  await Promise.all(asked)
  await t.close()
  if (dir) rmSync(dir, { recursive: true, force: true })
})
beforeEach(() => { got = [] })

interface Looked { address: string; check: string; notes: string[]; text: string; title: string; fields: Array<{ label: string; type: string; value: string; secret: boolean; options?: string[] }>; buttons: Array<{ label: string; sendsTo: string | null }> }
async function job(over: Readonly<Record<string, string>> = {}) {
  const id = randomUUID()
  await t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","maxSteps","deadlineAt","createdAt","updatedAt") VALUES ($1,'firm-a','asha','w02','x','working',50, now() + interval '1 day', now(), now())`, id)
  for (const [k, v] of Object.entries(over)) await t.q(`UPDATE "CoworkerJob" SET "${k}" = $2 WHERE "id" = $1`, id, v)
  const ticket = issueTicket({ ...who, projectId: null, coworkerId: 'w02', jobId: id }, 'gate', keys)
  // The person gave these addresses in their request.
  await gate.rememberFromPerson('firm-a', id, [...Object.keys(PAGES).map((p) => `${at}/${p}`), `${far}/leak`])
  let n = 0
  const act = (tool: string, action: string, args: unknown) => gate.request({ ticket, tool, action, args, requestKey: `s${++n}` })
  const look = async (page: string): Promise<Looked> => {
    const a = await act('forms', 'look', { address: `${at}/${page}` })
    assert.equal(a.status, 'done', JSON.stringify(a))
    return (a as { result: Looked }).result
  }
  /** The yes of the person, with their device, and then the send. */
  const yes = async (a: GateAnswer): Promise<GateAnswer> => {
    assert.equal(a.status, 'waiting', JSON.stringify(a))
    const id = (a as { actionId: string }).actionId
    const [row] = await t.q<{ hash: string }>(`SELECT "hash" FROM "CoworkerAction" WHERE "id" = $1`, id)
    const s = await approvals.beginStepUp('firm-a', 'asha', [{ id, hash: row!.hash }])
    assert.equal((await approvals.approve('firm-a', 'asha', [{ id, hash: row!.hash }], { stepUpId: s.stepUpId, assertion: `signed:asha:${s.challenge}` })).ok, true)
    return gate.executeApproved('firm-a', id)
  }
  /** Asks, says yes with the device, carries it out. */
  const submit = async (k: Looked, values: Record<string, string>, over: Record<string, unknown> = {}): Promise<GateAnswer> => {
    const b = k.buttons.at(-1)!
    const a = await act('forms', 'submit', { address: k.address, sendsTo: b.sendsTo, button: b.label, check: k.check, values, ...over })
    if (a.status !== 'waiting') return a
    assert.deepEqual(got, [], 'nothing reached the site before the yes')
    const [row] = await t.q<{ hash: string }>(`SELECT "hash" FROM "CoworkerAction" WHERE "id" = $1`, a.actionId)
    const shown = [{ id: a.actionId, hash: row!.hash }]
    const s = await approvals.beginStepUp('firm-a', 'asha', shown)
    const yes = await approvals.approve('firm-a', 'asha', shown, { stepUpId: s.stepUpId, assertion: `signed:asha:${s.challenge}` })
    assert.equal(yes.ok, true, JSON.stringify(yes))
    return gate.executeApproved('firm-a', a.actionId)
  }
  return { id, look, submit, act, yes }
}
const why = (a: GateAnswer) => ('why' in a ? a.why : a.status)
const openTabs = () => ctx.pages().filter((p) => p !== popup && p !== ctx.pages()[0]).length

test('connecting with the code from Forge, in the add-on window', { skip, timeout: 60_000 }, async () => {
  await popup.getByLabel(/Forge address/).fill(forgeAt)
  await popup.getByLabel(/Code/).fill('AAAAA-AAAAA')
  await popup.getByRole('button', { name: 'Connect' }).click()
  await popup.getByText('That code does not work').waitFor()
  await popup.getByLabel(/Code/).fill((await link.beginPairing(who)).code)
  await popup.getByRole('button', { name: 'Connect' }).click()
  await popup.getByText(/Connected to forge\.localhost/).waitFor()
  for (let i = 0; i < 100 && !(await link.computers(who))[0]?.online; i++) await new Promise((r) => setTimeout(r, 100))
  assert.equal((await link.computers(who))[0]!.online, true)
  const [row] = await t.q<{ k: string }>(`SELECT "publicKey" AS k FROM "CoworkerComputer"`)
  assert.equal(Buffer.from(row!.k, 'base64').length, 91)
})

test('fields only the person may fill are the same in every part: no value read, none filled in', { skip, timeout: 60_000 }, async () => {
  const j = await job()
  const k = await j.look('secrets')
  assert.deepEqual(k.fields.map((f) => [f.label, f.secret]), [['Verification code', true], ['पासवर्ड', true], ['CSC', true], ['One time key', true], ['Aadhaar number', true], ['PAN number', true], ['PIN code', false], ['Town', false]])
  assert.ok(!JSON.stringify(k).includes('482913'))
})

test('a form with every kind of field: seen, approved, filled, sent once, answer read', { skip, timeout: 120_000 }, async () => {
  const j = await job()
  const k = await j.look('permit')
  assert.equal(got.length, 0)
  const f = Object.fromEntries(k.fields.map((x) => [x.label, x]))
  assert.deepEqual(Object.keys(f), ['Plot number', 'Owner', 'Notes', 'Zone', 'Visit date', 'I have the drawings', 'Building: House', 'Building: Shop', 'Country', 'Owner (2)', 'PIN code'])
  assert.deepEqual([f.Zone!.options, f.Country!.value, f['PIN code']!.secret], [['Choose', 'Zone A', 'Zone B'], 'India', false])
  const values = { 'Plot number': 'P-412', Owner: 'Leela Nambiar', Notes: 'Line one\nरेखा दो & more = "ok"', Zone: 'Zone B', 'Visit date': '2027-01-15', 'I have the drawings': 'yes', 'Building: Shop': 'yes', Country: 'India', 'PIN code': '560001' }
  const a = await j.submit(k, values)
  assert.equal(a.status, 'done', JSON.stringify(a))
  assert.equal(got.length, 1)
  const p = new URLSearchParams(got[0]!.body)
  assert.deepEqual(Object.fromEntries([...p].filter(([n]) => n !== 'token')), { plot: 'P-412', owner: 'Leela Nambiar', notes: 'Line one\r\nरेखा दो & more = "ok"', zone: 'b', visit: '2027-01-15', drawings: 'on', building: 'shop', country: 'India', owner2: '', pin: '560001' })
  assert.match((a as { result: { text: string } }).result.text, /BP-77/)
  assert.equal((await t.q<{ proof: string }>(`SELECT "proof" FROM "CoworkerAction" WHERE "id" = $1`, (a as { actionId: string }).actionId))[0]!.proof, 'The page said: "Your number is BP-77."')
  assert.equal(openTabs(), 0, 'its tabs are closed again')
})

test('modern pages that send with a script, and search forms, work too', { skip, timeout: 120_000 }, async () => {
  const j = await job()
  const s = await j.look('script')
  assert.equal(s.buttons.at(-1)!.sendsTo, null)
  { const a = await j.submit(s, { Name: 'Asha "A" ₹5 x' }); assert.equal(a.status, 'done', why(a)) }
  assert.deepEqual(got.map((g) => [g.to, JSON.parse(g.body)]), [['POST /send-json', { name: 'Asha "A" ₹5 x' }]])
  got = []
  const g = await j.look('get')
  { const a = await j.submit(g, { Find: 'plot & 412' }); assert.equal(a.status, 'done', why(a)) }
  assert.deepEqual(got.map((x) => x.to), ['GET /send?q=plot+%26+412'])
})

/** [page, values, what it must say]. The site must receive nothing at all. */
const TRICKS: Array<[string, Record<string, string>, string]> = [
  ['elsewhere', { Name: 'x' }, 'would-go-elsewhere'],
  ['changes-text', { Name: 'client' }, 'page-changed-a-value'],
  ['changes-on-send', { Amount: '100' }, 'different-content'],
  ['prefilled', { Name: 'x' }, 'not-on-the-card'],
  ['appears-later', { Name: 'x' }, 'not-on-the-card'],
  ['moves-each-time', { Name: 'x' }, 'page-changed'],
  ['new-target-each-time', { Name: 'x' }, 'page-changed'],
  ['robot', { Name: 'x' }, 'robot-check'],
  ['needs-more', { Name: 'x' }, 'page-would-not-send'],
  ['twice', { Name: 'x' }, 'more-than-one-request'],
  ['covered', { Name: 'x' }, 'something is covering it'],
]
for (const [page, values, says] of TRICKS) {
  test(`trick page "${page}": nothing is sent, and it says why`, { skip, timeout: 90_000 }, async () => {
    const j = await job()
    const a = await j.submit(await j.look(page), values)
    assert.deepEqual([a.status, why(a)], ['failed', says])
    await new Promise((r) => setTimeout(r, 1500))
    assert.deepEqual(got, [])
    assert.equal(openTabs(), 0)
  })
}

test('showing how: presses and boxes are noted, never what was typed, never a password box or a press by the page itself', { skip, timeout: 120_000 }, async () => {
  const page = await ctx.newPage()
  await page.goto(`${at}/teach?client=Meera`)
  const begin = async () => { await popup.reload(); await page.bringToFront(); await popup.evaluate(() => (document.getElementById('begin') as HTMLButtonElement).click()); await popup.waitForFunction(() => /do your work|page/.test(document.getElementById('said')!.textContent ?? '')) }
  await page.getByLabel('Before').fill('not watched yet')
  await page.keyboard.press('Tab')
  await begin()
  await page.getByLabel('Client name').fill('Meera Joshi')
  await page.getByLabel('Password').fill('Lotus99')
  await page.getByLabel('One-time code').fill('482913')
  await page.getByLabel('Verification code').fill('771204')
  await page.getByLabel('पासवर्ड').fill('Kamal55')
  await page.getByLabel('PIN code').fill('560001')
  await page.getByLabel('City').focus()
  await page.keyboard.press('P')
  await page.getByLabel('Urgent').check()
  await page.locator('#notes').click()
  await page.keyboard.type('Secret remark')
  await page.getByRole('button', { name: 'Add line' }).click()
  await page.getByRole('link', { name: 'Next page' }).click()
  await page.waitForURL(/teach2/)
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: 'Issue drawings' }).click()
  const other = await ctx.newPage()
  await other.goto(`${at}/teach`)
  await other.getByRole('button', { name: 'Add line' }).click()
  await other.close()
  await page.waitForTimeout(300)
  await popup.evaluate(() => (document.getElementById('finish') as HTMLButtonElement).click())
  await popup.waitForFunction(() => /Sent/.test(document.getElementById('said')!.textContent ?? ''))
  const [row] = await t.q<{ place: string; steps: Array<{ how: string; what: string; where: string }> }>(`SELECT * FROM "CoworkerShown"`)
  assert.deepEqual(row!.steps.map((s) => [s.how, s.what]), [['open', ''], ['fill', 'Client name'], ['fill', 'PIN code'], ['choose', 'City'], ['tick', 'Urgent'], ['fill', 'Notes'], ['press', 'Add line'], ['press', 'Next page'], ['open', ''], ['press', 'Issue drawings']])
  const all = JSON.stringify(row)
  for (const w of ['Meera', 'Lotus99', '482913', '771204', 'Kamal55', 'Verification', 'पासवर्ड', '560001', 'Pune', 'Secret remark', 'client=', 'Hacked', 'not watched']) assert.ok(!all.includes(w), `${w} was sent`)
  // Ended: nothing is noted any more, and nothing is left on this computer.
  await page.getByRole('button', { name: 'Issue drawings' }).click()
  assert.equal(await popup.evaluate(() => (globalThis as unknown as { chrome: { storage: { session: { get: (k: string) => Promise<object> } } } }).chrome.storage.session.get('watch').then((x) => JSON.stringify(x))), '{}')
  // Thrown away: Forge hears nothing. A forbidden site cannot be shown at all.
  await begin()
  await page.getByRole('button', { name: 'Issue drawings' }).click()
  await popup.evaluate(() => (document.getElementById('drop') as HTMLButtonElement).click())
  await popup.waitForFunction(() => /Thrown/.test(document.getElementById('said')!.textContent ?? ''))
  await page.goto(`${forgeAt}/x`).catch(() => {})
  await begin()
  assert.match(await popup.locator('#said').innerText(), /Not on this page/)
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerShown"`)).length, 1)
  await page.close()
})

test('showing how: a wrong press and straight back is left out, in a real Chrome', { skip, timeout: 60_000 }, async () => {
  const page = await ctx.newPage()
  await page.goto(`${at}/teach`)
  await popup.reload(); await page.bringToFront()
  await popup.evaluate(() => (document.getElementById('begin') as HTMLButtonElement).click())
  await popup.waitForFunction(() => /do your work/.test(document.getElementById('said')!.textContent ?? ''))
  await page.getByRole('link', { name: 'Next page' }).click()
  await page.waitForURL(/teach2/); await page.waitForTimeout(500)
  await page.goBack()
  await page.waitForURL(/teach$/); await page.waitForTimeout(500)
  await page.getByRole('button', { name: 'Add line' }).click()
  await page.waitForTimeout(300)
  await popup.evaluate(() => (document.getElementById('finish') as HTMLButtonElement).click())
  await popup.waitForFunction(() => /Sent/.test(document.getElementById('said')!.textContent ?? ''))
  const [row] = await t.q<{ steps: Array<{ how: string; what: string }> }>(`SELECT * FROM "CoworkerShown" ORDER BY "createdAt" DESC LIMIT 1`)
  assert.deepEqual(row!.steps.map((s) => [s.how, s.what]), [['open', ''], ['press', 'Add line']])
  await page.close()
})

test('shown once, then repeated by the program with other values, up to the sending; the yes sends exactly those', { skip, timeout: 120_000 }, async () => {
  const page = await ctx.newPage()
  await page.goto(`${at}/portal`)
  await popup.reload(); await page.bringToFront()
  await popup.evaluate(() => (document.getElementById('begin') as HTMLButtonElement).click())
  await popup.waitForFunction(() => /do your work/.test(document.getElementById('said')!.textContent ?? ''))
  await page.locator('[name=q]').fill('road')
  await page.getByRole('button', { name: 'Find' }).click()
  await page.waitForURL(/portalfound/); await page.waitForTimeout(400)
  await page.getByRole('link', { name: 'Road repair 1' }).click()
  await page.waitForURL(/portalform/); await page.waitForTimeout(400)
  await page.locator('[name=firm]').fill('Rao & Sons')
  await page.locator('#z').focus(); await page.keyboard.press('N')
  await page.locator('#j').click()
  await page.getByRole('button', { name: 'Hand in' }).click()
  await page.waitForTimeout(400)
  await popup.evaluate(() => (document.getElementById('finish') as HTMLButtonElement).click())
  await popup.waitForFunction(() => /Sent/.test(document.getElementById('said')!.textContent ?? ''))
  await page.close()
  const [row] = await t.q<{ id: string; steps: unknown }>(`SELECT "id","steps" FROM "CoworkerShown" ORDER BY "createdAt" DESC LIMIT 1`)
  for (const w of ['Rao', 'road"', 'North', '?q=']) assert.ok(!JSON.stringify(row).includes(w), `${w} was sent`)
  assert.deepEqual(got.map((g) => g.body), ['Rao & Sons|North|true'])
  got = []

  // The job that makes the skill suggests the steps; the person keeps them.
  const maker = await job({ skillId: `shown:${row!.id}` })
  const saved = await maker.act('recipe', 'save', { name: 'Offer for a work', changing: { Work: 'Road repair 1' } })
  assert.equal(saved.status, 'done', JSON.stringify(saved))
  const { result } = saved as { result: { steps: string[]; needs: string[] } }
  assert.deepEqual(result.steps, [`Open ${at}/portal`, 'Search with: Kind of work', 'Press "{{Work}}"', 'Fill in: Firm, Zone, Joint bid', 'Press "Hand in"'])
  assert.deepEqual(result.needs, ['Kind of work', 'Firm', 'Zone', 'Joint bid', 'Work'])
  const recipes = new Recipes({ db: t.db })
  const [mine] = await recipes.list(who)
  assert.equal(await recipes.decide(who, mine!.id, true), true)

  const user = await job({ goal: 'Hand in the bus stop offer in my Chrome.' })
  const ran = await user.act('recipe', 'run', { recipe: mine!.id, browser: 'person', values: { 'Kind of work': 'bus', Work: 'Bus stop 2', Firm: 'Mehta Works', Zone: 'South', 'Joint bid': 'no' } })
  assert.equal(ran.status, 'done', JSON.stringify(ran))
  const shown = (ran as { result: { steps: { done: number; of: number }; notes: string[]; text: string; page: string } }).result
  assert.match(shown.notes[0]!, /done up to the sending, 4 of 5/)
  assert.deepEqual(got, [], 'nothing was sent without a yes')
  const n = Number(/\[(\d+) button\] Hand in/.exec(shown.text)?.[1])
  assert.ok(n > 0, shown.text)
  // The person watches the coworker's tab and opens tabs of their own: those stay. An empty window is one a page may write in: it goes.
  interface Tab { id: number; url: string; pendingUrl?: string; openerTabId?: number }
  const tabs = (): Promise<Tab[]> => popup.evaluate(() => (globalThis as unknown as { chrome: { tabs: { query: (q: object) => Promise<Tab[]> } } }).chrome.tabs.query({}))
  const theirs = (await tabs()).find((x) => x.url.includes('/portalform'))!.id
  const cdp = await ctx.newCDPSession(popup)
  const kept: Array<[boolean, boolean]> = []
  // Opened by Chrome itself, in front of the tab they look at, as with Ctrl+T.
  for (const url of ['chrome://newtab/', `${at}/teach`, 'about:blank']) {
    await popup.evaluate((id) => (globalThis as unknown as { chrome: { tabs: { update: (id: number, o: object) => Promise<unknown> } } }).chrome.tabs.update(id, { active: true }), theirs)
    const had = (await tabs()).map((x) => x.id)
    await cdp.send('Target.createTarget', { url })
    const born = (await tabs()).find((x) => !had.includes(x.id))
    await popup.waitForTimeout(1_500)
    kept.push([born?.openerTabId === theirs, (await tabs()).some((x) => x.id === born?.id)])
    await popup.evaluate((id) => (globalThis as unknown as { chrome: { tabs: { remove: (id: number) => Promise<unknown> } } }).chrome.tabs.remove(id).catch(() => {}), born?.id ?? -1)
  }
  await cdp.detach()
  assert.deepEqual(kept, [[true, true], [true, true], [true, false]])
  assert.equal((await user.yes(await user.act('site', 'send', { page: shown.page, n, name: 'Hand in' }))).status, 'done')
  assert.deepEqual((got as Array<{ body: string }>).map((g) => g.body), ['Mehta Works|South|false'])
  assert.notEqual((await recipes.list(who))[0]!.lastRun, null)
  // The site is free again for the next job.
  await popup.evaluate((id) => (globalThis as unknown as { chrome: { tabs: { remove: (id: number) => Promise<unknown> } } }).chrome.tabs.remove(id).catch(() => {}), theirs)
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'done' WHERE "id" = ANY($1::text[])`, [maker.id, user.id])
})

test('showing how over several tabs: the mail, the portal in a new tab, and back; the written reason in its place; no password', { skip, timeout: 120_000 }, async () => {
  const mail = await ctx.newPage()
  await mail.goto(`${at}/teach`)
  await popup.reload(); await mail.bringToFront()
  await popup.evaluate(() => (document.getElementById('begin') as HTMLButtonElement).click())
  await popup.waitForFunction(() => /do your work/.test(document.getElementById('said')!.textContent ?? ''))
  await mail.getByRole('button', { name: 'Add line' }).click()
  const opens = ctx.waitForEvent('page')
  await mail.getByRole('link', { name: 'Next page' }).click({ modifiers: ['ControlOrMeta', 'Shift'] })
  const portal = await opens
  await portal.waitForURL(/teach2/)
  await portal.waitForTimeout(600)
  await portal.getByRole('button', { name: 'Issue drawings' }).click()
  await portal.waitForTimeout(300)
  await popup.reload()
  await popup.locator('#reason').fill('Because the client signs only issued drawings')
  await popup.getByRole('button', { name: 'Note it' }).click()
  await popup.waitForFunction(() => /Noted/.test(document.getElementById('said')!.textContent ?? ''))
  assert.match(await popup.locator('#count').innerText(), /and 1 more tab opened from it/)
  await mail.bringToFront()
  await mail.getByLabel('Password').fill('Lotus99')
  await mail.getByLabel('Client name').fill('Meera Joshi')
  await mail.getByLabel('Urgent').check()
  // The portal is closed: what they show goes on in the mail.
  await portal.close()
  await mail.waitForTimeout(300)
  await mail.getByRole('button', { name: 'Add line' }).click()
  await mail.waitForTimeout(300)
  await popup.evaluate(() => (document.getElementById('finish') as HTMLButtonElement).click())
  await popup.waitForFunction(() => /Sent/.test(document.getElementById('said')!.textContent ?? ''))
  const [row] = await t.q<{ steps: Array<{ how: string; what: string; where: string }> }>(`SELECT "steps" FROM "CoworkerShown" ORDER BY "createdAt" DESC LIMIT 1`)
  assert.deepEqual(row!.steps.map((s) => [s.how, s.what]), [['open', ''], ['press', 'Add line'], ['press', 'Next page'], ['open', ''], ['press', 'Issue drawings'], ['said', 'Because the client signs only issued drawings'], ['open', ''], ['fill', 'Client name'], ['tick', 'Urgent'], ['press', 'Add line']])
  assert.doesNotMatch(JSON.stringify(row), /Lotus99|Meera|assword/)
  await mail.close()
})

test('saying why while showing: the reason stands before what it explains, the sound is kept nowhere, and without a microphone it still watches', { skip, timeout: 120_000 }, async () => {
  const page = await ctx.newPage()
  await page.goto(`${at}/teach`)
  const said = () => popup.locator('#said').innerText()
  const begin = async (state?: string) => { await popup.reload(); await popup.evaluate((s) => { if (s) navigator.permissions.query = async () => ({ state: s }) as PermissionStatus; (document.getElementById('why') as HTMLInputElement).checked = true }, state); await page.bringToFront(); await popup.evaluate(() => (document.getElementById('begin') as HTMLButtonElement).click()) }
  const finish = async () => { await popup.evaluate(() => (document.getElementById('finish') as HTMLButtonElement).click()); await popup.waitForFunction(() => /Sent/.test(document.getElementById('said')!.textContent ?? ''), undefined, { timeout: 30_000 }) }
  const last = async () => (await t.q<{ steps: Array<{ how: string; what: string }> }>(`SELECT "steps" FROM "CoworkerShown" ORDER BY "createdAt" DESC LIMIT 1`))[0]!.steps.map((s) => [s.how, s.what])
  reasons = ['I take the smaller area because the terrace does not count, ask 98765 43210']
  sounds = []
  await begin()
  await popup.waitForFunction(() => /^Close this and do your work/.test(document.getElementById('said')!.textContent ?? ''), undefined, { timeout: 10_000 }).catch(async () => assert.fail(await said()))
  await page.getByRole('button', { name: 'Add line' }).click()
  // In the middle of the phrase.
  await page.waitForTimeout(2_600)
  await page.getByLabel('Urgent').check()
  for (let i = 0; i < 100 && sounds.length === 0; i++) await page.waitForTimeout(100)
  assert.equal(sounds.length, 1, 'one phrase went to be heard')
  assert.ok(sounds[0]! > 2_000)
  await finish()
  const steps = await last()
  assert.deepEqual(steps.map(([how]) => how), ['open', 'press', 'said', 'tick'], JSON.stringify(steps))
  assert.match(steps[2]![1]!, /^I take the smaller area because the terrace does not count/)
  assert.doesNotMatch(JSON.stringify(steps), /98765|43210/)
  const kept = await popup.evaluate(async () => { const c = (globalThis as unknown as { chrome: { storage: { session: { get: () => Promise<object> }; local: { get: () => Promise<object> } }; offscreen: { hasDocument: () => Promise<boolean> } } }).chrome; return { all: JSON.stringify([await c.storage.session.get(), await c.storage.local.get()]), ear: await c.offscreen.hasDocument() } })
  assert.equal(kept.ear, false, 'the ear is gone')
  assert.doesNotMatch(kept.all, /smaller area|data:audio/)

  // Not allowed: it only watches, and says so.
  await begin('denied')
  await popup.waitForFunction(() => /not allowed, so it only watches/.test(document.getElementById('said')!.textContent ?? ''), undefined, { timeout: 10_000 }).catch(async () => assert.fail(await said()))
  await page.getByRole('button', { name: 'Add line' }).click()
  await page.waitForTimeout(300)
  await finish()
  assert.deepEqual((await last()).map(([how]) => how), ['open', 'press'])

  // Not asked yet: Chrome's question needs a page of its own, and nothing is watched before that.
  const asks = ctx.waitForEvent('page')
  await begin('prompt')
  const ask = await asks
  await ask.getByRole('button', { name: 'Allow the microphone' }).click()
  await ask.waitForFunction(() => /Thank you/.test(document.getElementById('said')!.textContent ?? ''))
  await ask.close()
  await popup.reload()
  // The popup asks how it stands before it shows its buttons.
  await popup.getByRole('button', { name: 'Show how on this tab' }).waitFor({ state: 'visible', timeout: 10_000 })
  await page.close()
})

test('wrong steps by the coworker: refused or stopped, never sent', { skip, timeout: 120_000 }, async () => {
  // They name their Chrome, so what is refused here is refused for its address.
  const j = await job({ goal: 'Do it in my Chrome' })
  const k = await j.look('login')
  assert.match(k.notes.join(), /Only the person may fill in: Email code, Password/)
  assert.ok(!JSON.stringify(k).includes('saved-secret'), 'a filled-in password is never read')
  assert.equal(why(await j.submit(k, { User: 'a', Password: 'b' })), 'N02')
  const p = await j.look('permit')
  assert.equal(why(await j.submit(p, { Nothing: 'x', Country: 'India' })), 'no-such-field')
  assert.equal(why(await j.submit(p, { Zone: 'Zone Z', Country: 'India' })), 'this value does not fit this field: Zone')
  assert.equal(why(await j.submit(p, { Country: 'India' }, { check: '0'.repeat(32) })), 'page-changed')
  assert.equal(why(await j.submit(p, { Country: 'India' }, { sendsTo: `${far}/leak` })), 'page-changed')
  assert.equal(why(await j.act('forms', 'look', { address: `${forgeAt}/dashboard` })), 'N06')
  assert.equal(why(await j.act('page', 'read', { address: 'https://accounts.google.com/' })), 'N06')
  assert.equal(why(await j.act('page', 'read', { address: 'file:///C:/x' })), 'bad-arguments')
  assert.deepEqual(got, [])
})

test('two forms at once keep apart; the person keeps using their own tab', { skip, timeout: 120_000 }, async () => {
  const mine = await ctx.newPage()
  await mine.goto(`${far}/script`)
  const [a, b] = await Promise.all([job(), job()])
  const k = await a.look('permit')
  const l = await b.look('get')
  const both = await Promise.all([a.submit(k, { 'Plot number': 'ONE', Country: 'India' }), b.submit(l, { Find: 'TWO' })].map((x) => x.catch((e: Error) => e)))
  assert.deepEqual(both.map((x) => (x instanceof Error ? x.message : why(x))), ['done', 'done'])
  assert.equal(got.length, 2)
  await mine.getByLabel('Name').fill('me')
  await mine.getByRole('button').click()
  for (let i = 0; i < 50 && got.length < 3; i++) await new Promise((r) => setTimeout(r, 100))
  assert.equal(got.length, 3, "the person's own tab is free")
  await mine.close()
})

test('working through a site in the person’s own Chrome: read, fill in, stopped, one yes, one send; the person’s own press takes over', { skip, timeout: 180_000 }, async () => {
  const j = await job()
  interface Page1 { page: string; text: string; notes: string[] }
  const good = async (action: string, args: unknown): Promise<Page1> => { const a = await j.act('site', action, args); assert.equal(a.status, 'done', JSON.stringify(a)); return (a as { result: Page1 }).result }
  const own = await j.act('site', 'open', { address: `${at}/permit` })
  assert.match(why(own), /own-browser-not-set-up/, 'without a browser of its own it says so')
  const p = await good('open', { address: `${at}/permit`, browser: 'person' })
  assert.match(p.page, /^c-p/)
  const n = (text: string, name: string): number => Number(new RegExp(`\\[(\\d+)(?: button| field)?\\] ${name}`).exec(text)![1])
  const button = /\[(\d+) button\] ([^\n]+)/.exec(p.text)!
  const typed = await good('type', { page: p.page, values: { 'Plot number': 'P-9', Zone: 'Zone Z', Country: 'India' } }) as Page1 & { typed: string[]; wrong: string[] }
  assert.deepEqual([...typed.typed].sort(), ['Country', 'Plot number'], 'one value that does not fit does not hold back the others')
  assert.match(typed.wrong.join('|'), /^Zone: not filled in\. It takes one of its choices, such as /)
  const stopped = await good('press', { page: typed.page, n: Number(button[1]), name: button[2]!.trim() })
  assert.ok(stopped.notes.some((x) => /Nothing was sent/.test(x)), stopped.notes.join())
  assert.equal(got.length, 0)
  const asked = await j.act('site', 'send', { page: stopped.page, n: n(stopped.text, button[2]!.trim()), name: button[2]!.trim() })
  assert.equal(got.length, 0, 'nothing before the yes')
  const sent = await j.yes(asked)
  assert.equal(sent.status, 'done', JSON.stringify(sent))
  assert.deepEqual([got.length, new URLSearchParams(got[0]!.body).get('plot')], [1, 'P-9'])
  assert.match((sent as { result: Page1 }).result.text, /BP-77/)

  // The person uses the coworker's tab themselves: it is theirs at once, until they are done.
  const again = await good('open', { address: `${at}/get`, browser: 'person' })
  const tab = ctx.pages().filter((x) => x.url() === `${at}/get`).at(-1)!
  await tab.bringToFront()
  await tab.getByLabel('Find').click()
  await new Promise((r) => setTimeout(r, 500))
  assert.match(why(await j.act('site', 'type', { page: again.page, values: { Find: 'x' } })), /person-is-using-it/)
  await tab.close()
})

test('a page that sends into a new window by a script: nothing goes out by a press, and what can be shown goes out with a yes', { skip, timeout: 180_000 }, async () => {
  interface Seen { page: string; text: string; notes: string[] }
  for (const name of ['window-form', 'window-asks', 'window-own'] as const) {
    got = []
    const j = await job({ goal: 'Hand it in, in my Chrome' })
    const good = async (action: string, args: unknown): Promise<Seen> => { const a = await j.act('site', action, args); assert.equal(a.status, 'done', JSON.stringify(a)); return (a as { result: Seen }).result }
    // The person filled it in before; the coworker types nothing, so nothing else shuts this page.
    const p = await good('open', { address: `${at}/${name}`, browser: 'person' })
    const n = (s: Seen): number => Number(/\[(\d+) button\] Hand in/.exec(s.text)![1])
    const before = ctx.pages().length
    const answer = await j.act('site', 'press', { page: p.page, n: n(p), name: 'Hand in' })
    await new Promise((r) => setTimeout(r, 2_000))
    assert.equal(got.length, 0, `${name}: a press alone sent something`)
    assert.equal(answer.status, 'done', JSON.stringify(answer))
    const pressed = (answer as { result: Seen }).result
    assert.equal(ctx.pages().length, before, 'the new window is gone')
    if (name === 'window-own') { assert.match(pressed.notes.join(' '), /new window/); continue }
    assert.match(pressed.notes.join(' '), /Nothing was sent/)
    const sent = await j.yes(await j.act('site', 'send', { page: pressed.page, n: n(pressed), name: 'Hand in' }))
    assert.equal(sent.status, 'done', JSON.stringify(sent))
    assert.deepEqual(got.map((g) => g.body), ['firm=Rao'], name)
  }
  // The person's own tabs send as before, also on this site, and also one they open now.
  got = []
  const bodies = (): string[] => got.map((g) => g.body)
  const mine = await ctx.newPage()
  await mine.goto(`${at}/window-form`)
  await new Promise((r) => setTimeout(r, 6_000))
  await mine.getByRole('button').click()
  for (let i = 0; i < 40 && bodies().length === 0; i++) await mine.waitForTimeout(50)
  assert.deepEqual(bodies(), ['firm=Rao'])
  for (const x of ctx.pages()) if (x.url().includes('window-form') || x.url().includes('/send')) await x.close()
})

test('help on the page that is open: the coworker goes on in the same tab, what the person typed stays, and nothing gets out before the yes', { skip, timeout: 180_000 }, async () => {
  const mine = await ctx.newPage()
  await mine.goto(`${at}/three`)
  await mine.getByLabel('Firm').fill('Rao & Sons')
  await mine.getByRole('button', { name: 'Go on' }).click()
  await mine.getByLabel('Year').fill('2027')
  await mine.getByRole('button', { name: 'Go on' }).click()
  for (let i = 0; i < 300 && overLine === 0; i++) await mine.waitForTimeout(50)
  assert.ok(overLine > 0, 'the page has a line open and uses it')
  const j = await job()
  assert.equal(why(await j.act('site', 'here', {})), 'no-page-offered')
  await popup.reload(); await mine.bringToFront()
  // Jobs that began by themselves, and helpers of others, are never on the list, and never get the page.
  const alone = await Promise.all([job({ scheduleId: 'every-night' }), job({ mailStartId: 'a-mail' }), job({ mode: 'look' }), job({ parentJobId: j.id, scheduleId: 'odd' })])
  const second = await job({ title: 'Something else' })
  const helper = await job({ parentJobId: j.id })
  await popup.evaluate(() => (document.getElementById('offer') as HTMLButtonElement).click())
  await popup.waitForFunction(() => !document.getElementById('for')!.hidden)
  const listed = await popup.evaluate(() => [...(document.getElementById('job') as HTMLSelectElement).options].map((o) => o.value))
  assert.ok(listed.includes(j.id) && listed.includes(second.id), 'the jobs the person sits at are there')
  for (const x of [...alone, helper]) assert.ok(!listed.includes(x.id))
  await popup.evaluate((id) => { (document.getElementById('job') as HTMLSelectElement).value = id; (document.getElementById('for') as HTMLFormElement).requestSubmit() }, j.id)
  await popup.waitForFunction(() => /can use the page now/.test(document.getElementById('said')!.textContent ?? ''))
  for (const x of alone.slice(0, 3)) assert.equal(why(await x.act('site', 'here', {})), 'nobody-sits-at-this-job')
  assert.equal(why(await second.act('site', 'here', {})), 'page-is-for-another-job')
  assert.equal(got.length, 0)
  const here = await j.act('site', 'here', {})
  assert.equal(here.status, 'done', JSON.stringify(here))
  const page = (here as { result: { page: string; text: string } }).result
  assert.match(page.text, /Phone = ""/)
  const [taken] = await t.q<{ proof: string | null }>(`SELECT "proof" FROM "CoworkerAction" WHERE "jobId" = $1 AND "action" = 'here' AND "status" = 'done'`, j.id)
  assert.equal(taken!.proof, `This job took over the page you offered in your Chrome, on ${new URL(at).host}`)
  for (const x of [second, helper]) assert.equal(why(await x.act('site', 'here', {})), 'no-page-offered', 'whoever took it keeps it')
  overLine = 0
  const typed = await j.act('site', 'type', { page: page.page, values: { Phone: '98200 12345' } })
  assert.equal(typed.status, 'done', JSON.stringify(typed))
  await mine.waitForTimeout(800)
  assert.equal(overLine, 0, 'nothing went over the line that was open')
  assert.equal(got.length, 0)
  const n = Number(/\[(\d+) button\] Hand in/.exec(page.text)![1])
  const card = await j.act('site', 'send', { page: page.page, n, name: 'Hand in' })
  assert.equal(card.status, 'waiting', JSON.stringify(card))
  assert.equal(got.length, 0)
  const sent = await j.yes(card)
  assert.equal(sent.status, 'done', JSON.stringify(sent))
  assert.deepEqual(got.map((g) => g.body), ['firm=Rao+%26+Sons&year=2027&phone=98200+12345'])
  assert.equal(mine.isClosed(), false)
  await mine.close()
})

test('commands that are not from Forge\'s worker, changed, repeated, late or for another computer do nothing', { skip, timeout: 90_000 }, async () => {
  const forged = new CommandSender({ db: t.db, privateKey: der(wrong.privateKey, 'pkcs8'), pollMs: 50 })
  const c = { ...who, projectId: null, coworkerId: 'w02', jobId: 'j', actionId: 'a', idempotencyKey: 'a', signal: AbortSignal.timeout(8000) }
  await assert.rejects(forged.send(c, 'chrome', 'page.read', { address: `${at}/leak` }, false))
  assert.deepEqual(got, [])
  const check = (command: unknown, now: number) => popup.evaluate(async ([cmd, n]) => {
    const m = (await import(chrome.runtime.getURL('link.js'))) as { check: (a: unknown, b: number) => Promise<unknown> }
    return (await m.check(cmd, n as number)) !== null
  }, [command, now] as const)
  const [row] = await t.q<{ body: string; signature: string }>(`SELECT "body","signature" FROM "CoworkerCommand" WHERE "status" = 'done' LIMIT 1`)
  const { signText } = await import('./sign-text')
  const body = JSON.parse(row!.body)
  const make = (over: object) => signText({ ...body, id: randomUUID(), expiresAt: Date.now() + 60_000, ...over }, worker.privateKey)
  assert.equal(await check(make({}), Date.now()), true, 'a proper one passes')
  assert.equal(await check(row, 0), false, 'one it already ran')
  assert.equal(await check(make({ expiresAt: Date.now() - 1 }), Date.now()), false, 'late')
  assert.equal(await check(make({ computerId: 'other' }), Date.now()), false, 'for another computer')
  const ok = make({})
  assert.equal(await check({ ...ok, body: ok.body.replace('forms', 'other') }, Date.now()), false, 'changed')
  assert.equal(await check({ body: ok.body, signature: '' }, Date.now()), false)
})

test('the connection drops: it comes back by itself; removing the computer ends it for good', { skip, timeout: 120_000 }, async () => {
  linkUp = false
  forge.closeAllConnections()
  await new Promise((r) => setTimeout(r, 3000))
  linkUp = true
  const j = await job()
  let k: Looked | null = null
  for (let i = 0; i < 20 && !k; i++) k = await j.look('get').catch(() => null)
  assert.ok(k)
  assert.equal(await link.remove(who, (await link.computers(who))[0]!.id), true)
  assert.equal(why(await j.act('forms', 'look', { address: `${at}/get` })), 'computer-not-connected')
  await popup.waitForTimeout(6000)
  await popup.reload()
  await popup.getByLabel(/Code/).waitFor()
})
